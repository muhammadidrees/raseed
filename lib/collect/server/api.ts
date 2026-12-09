/**
 * The Collect REST API (docs/collect/API.md), independent of Next.js and of
 * the database: give it a store, who is calling, and the request. Used by
 * app/api/collect/v1/orgs/[slug]/[...path]/route.ts and by the tests.
 */

import type { UnitDetail } from "../backend";
import type { StatementSnapshot } from "../documents";
import { CollectError, bringUpToDate, migrateOrgData, statementSnapshot } from "../ledger";
import { OPS, type OpName, type Operation } from "../operations";
import { isTemplateId, startingOrg } from "../templates";
import type { Member, OrgData } from "../types";
import { stripDocs, type CollectStore } from "./store";

export type OrgRef = { id: string; slug: string; name: string };
/** Who is calling: decided by caller.ts from the sign-in, never from the request body. */
export type Caller = { org: OrgRef; member: Member };
export type ApiResponse = { status: number; body: string; contentType: string };

/** Make sure the signed-in person is on the member list (names on receipts, handovers). */
function joinMember(org: OrgData, member: Member) {
  const m = org.members.find((x) => x.id === member.id);
  if (!m) org.members.push({ ...member });
  else if (m.name !== member.name || m.role !== member.role) Object.assign(m, member);
}

const MAX_ATTEMPTS = 5;

/**
 * Load the org, bring it up to date, run the operation, save. If someone else
 * saved in between (two collectors tapping at once), run it again on the fresh
 * data — nothing is saved twice, and receipt numbers never clash.
 */
export async function execute<I, O>(
  store: CollectStore,
  caller: Caller,
  op: Operation<I, O>,
  input: I,
): Promise<{ result: O; demo: boolean }> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const loaded = await store.load(caller.org.id);
    if (!loaded) throw new CollectError("not_found", "Collect isn't set up for this organization yet");
    const now = new Date();
    const org = migrateOrgData({ ...loaded.state, documents: [] }, now);
    if (!org) throw new Error("Stored Collect data can't be read");
    org.id = caller.org.id;
    org.slug = caller.org.slug;
    const before = JSON.stringify(stripDocs(org));

    joinMember(org, caller.member);
    bringUpToDate(org, now);
    const query = op.docs?.(org, caller.member, input) ?? null;
    org.documents = query ? await store.docs(caller.org.id, query) : [];
    const had = new Set(org.documents.map((d) => d.id));

    const result = op.run(org, caller.member, input, now);

    const issued = org.documents.filter((d) => !had.has(d.id));
    const state = stripDocs(org);
    if (issued.length > 0 || JSON.stringify(state) !== before) {
      if (!(await store.commit(caller.org.id, loaded.version, state, issued))) continue;
    }
    return { result, demo: loaded.demo };
  }
  throw new CollectError("too_late", "Too many changes at the same moment — please try again");
}

type Body = Record<string, unknown>;
type Route = { method: string; path: string; name: OpName; input?: (params: string[], body: Body) => unknown };

const ROUTES: Route[] = [
  { method: "GET", path: "/session", name: "session" },
  { method: "GET", path: "/board", name: "board" },
  { method: "GET", path: "/units/:id", name: "unit", input: ([id]) => ({ unitId: id }) },
  { method: "POST", path: "/payments", name: "recordPayment", input: (_, b) => b },
  { method: "POST", path: "/receipts/:id/undo", name: "undoReceipt", input: ([id]) => ({ docId: id }) },
  { method: "GET", path: "/cash", name: "cashSummary" },
  { method: "GET", path: "/dashboard", name: "dashboard" },
  { method: "GET", path: "/defaulters", name: "defaulters" },
  { method: "GET", path: "/receipts", name: "receipts" },
  { method: "POST", path: "/receipts/:id/cancel", name: "cancelReceipt", input: ([id], b) => ({ docId: id, reason: b.reason }) },
  { method: "POST", path: "/payments/:id/confirm", name: "confirmPayment", input: ([id]) => ({ paymentId: id }) },
  { method: "POST", path: "/payments/:id/reject", name: "rejectPayment", input: ([id], b) => ({ paymentId: id, reason: b.reason }) },
  { method: "POST", path: "/late-fees/decisions", name: "decideLateFees", input: (_, b) => b },
  { method: "POST", path: "/charges/:id/waive", name: "waiveCharge", input: ([id], b) => ({ chargeId: id, reason: b.reason }) },
  { method: "POST", path: "/handovers", name: "confirmHandover", input: (_, b) => b },
  { method: "POST", path: "/collections", name: "createCollection", input: (_, b) => b },
  { method: "POST", path: "/collections/:id/close", name: "closeCollection", input: ([id], b) => ({ id, reason: b.reason }) },
  { method: "GET", path: "/settings", name: "settings" },
  { method: "PUT", path: "/settings", name: "saveSettings", input: (_, b) => b },
  { method: "PUT", path: "/units", name: "saveUnits", input: (_, b) => b },
  { method: "GET", path: "/export/receipts.csv", name: "exportCsv" },
  { method: "GET", path: "/ledger/verify", name: "verifyLedger" },
];

function match(route: Route, method: string, path: string): string[] | null {
  if (route.method !== method) return null;
  const want = route.path.split("/");
  const got = path.split("/");
  if (want.length !== got.length) return null;
  const params: string[] = [];
  for (let i = 0; i < want.length; i++) {
    if (want[i].startsWith(":")) params.push(decodeURIComponent(got[i]));
    else if (want[i] !== got[i]) return null;
  }
  return params;
}

const json = (status: number, data: unknown): ApiResponse => ({
  status,
  body: JSON.stringify(data),
  contentType: "application/json",
});

const STATUS: Record<CollectError["code"], number> = { forbidden: 403, not_found: 404, invalid: 400, too_late: 409 };

export function errorResponse(e: unknown): ApiResponse {
  if (e instanceof CollectError) return json(STATUS[e.code], { code: e.code, message: e.message });
  console.error("[collect api]", e);
  return json(500, { code: "invalid", message: "Something went wrong on the server — please try again" });
}

/**
 * Public statement page (/s/{token}): what the unit owes right now, worked out
 * fresh on every visit and never saved. A reminder opened after paying shows
 * "Nothing due". Null for an unknown code or a unit that no longer exists.
 */
export async function statementByToken(
  store: CollectStore,
  token: string,
  now = new Date(),
): Promise<StatementSnapshot | null> {
  const link = await store.statementLink(token);
  if (!link) return null;
  const loaded = await store.load(link.orgId);
  if (!loaded) return null;
  const org = migrateOrgData({ ...loaded.state, documents: [] }, now);
  if (!org || !org.units.some((u) => u.id === link.unitId)) return null;
  bringUpToDate(org, now);
  org.documents = await store.docs(link.orgId, { unitId: link.unitId });
  return statementSnapshot(org, link.unitId, now);
}

/** Owner only: start Collect from a template, with or without example data. */
async function setUp(store: CollectStore, caller: Caller, body: Body) {
  if (caller.member.role !== "owner") throw new CollectError("forbidden", "Only the owner can start Collect");
  if (!isTemplateId(body.template)) throw new CollectError("invalid", "Pick what you collect for");
  const sample = Boolean(body.sample);
  const org = startingOrg(body.template, caller.org, { sample });
  joinMember(org, caller.member);
  if (!(await store.create(caller.org.id, stripDocs(org), org.documents, sample)))
    throw new CollectError("invalid", "Collect is already set up here");
}

/** Owner only: wipe example data to start for real. Real receipts can never be wiped. */
async function startOver(store: CollectStore, caller: Caller) {
  if (caller.member.role !== "owner") throw new CollectError("forbidden", "Only the owner can start over");
  if (!(await store.resetDemo(caller.org.id)))
    throw new CollectError("invalid", "Only example data can be wiped — issued receipts are kept for good");
}

export async function handleRequest(
  store: CollectStore,
  caller: Caller,
  method: string,
  path: string,
  body: unknown,
): Promise<ApiResponse> {
  const b = (body && typeof body === "object" ? body : {}) as Body;
  try {
    if (method === "POST" && path === "/setup") {
      await setUp(store, caller, b);
      return json(201, { ok: true });
    }
    if (method === "POST" && path === "/reset") {
      await startOver(store, caller);
      return json(200, { ok: true });
    }
    for (const route of ROUTES) {
      const params = match(route, method, path);
      if (!params) continue;
      const op = OPS[route.name] as Operation<unknown, unknown>;
      const { result, demo } = await execute(store, caller, op, route.input ? route.input(params, b) : undefined);
      if (route.name === "session") {
        const s = result as { org: object };
        return json(200, { ...s, org: { ...s.org, demo } });
      }
      if (route.name === "unit") {
        // The short link for this flat's reminders (/s/{token}).
        const d = result as UnitDetail;
        d.statementToken = await store.statementToken(caller.org.id, d.status.unit.id);
      }
      if (route.name === "exportCsv") return { status: 200, body: result as string, contentType: "text/csv; charset=utf-8" };
      return result === undefined ? { status: 204, body: "", contentType: "text/plain" } : json(200, result);
    }
    return json(404, { code: "not_found", message: `No such endpoint: ${method} ${path}` });
  } catch (e) {
    return errorResponse(e);
  }
}
