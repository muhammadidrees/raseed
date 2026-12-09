/**
 * Every Collect operation, written once as a plain function over one
 * organization's data. Two places run them:
 *
 *   - LocalBackend (local-backend.ts): the demo, whole org in this browser.
 *   - The server API (server/api.ts): the org from Postgres, saved back in
 *     one transaction.
 *
 * So the demo and the real thing can't drift apart, and moving the server to
 * AWS later only changes where the data is loaded from.
 *
 * Issued receipts live in their own table on the server, and most screens
 * don't need them. Each operation says which ones it reads (`docs`); the
 * server loads only those into `org.documents`. LocalBackend always has all.
 */

import type {
  Board,
  CashSummary,
  CreateCollectionInput,
  LedgerCheck,
  RecordPaymentInput,
  RecordResult,
  Session,
  SettingsView,
  UnitDetail,
} from "./backend";
import {
  CollectError,
  addMonths,
  allStatuses,
  bringUpToDate,
  cancelReceipt,
  cashInHand,
  closeCollection,
  confirmHandover,
  confirmPendingPayment,
  createCollection,
  dashboard,
  decideLateFee,
  defaulters,
  monthOf,
  parseCollectConfig,
  postMonthlyCharges,
  receiptRecord,
  receiptsCsv,
  recordPayment,
  rejectPendingPayment,
  repriceMonth,
  setOpeningBalance,
  statementSnapshot,
  unitStatus,
  verifyChain,
  waiveCharge,
  type Dashboard,
  type ReceiptRecord,
  type UnitStatus,
} from "./ledger";
import {
  CASH_METHOD_ID,
  isAdminRole,
  type CollectConfig,
  type FieldValue,
  type LockedDocument,
  type Member,
  type Month,
  type OneTimeCollection,
  type OrgData,
  type Unit,
} from "./types";

/** Which issued receipts an operation reads. */
export type DocQuery = { all: true } | { unitId: string } | { ids: string[] };

export type Operation<I, O> = {
  /** Changes data: the result must be saved. */
  write?: boolean;
  /** Receipts it reads (default none). Decided from the data before it runs. */
  docs?: (org: OrgData, actor: Member, input: I) => DocQuery | null;
  run: (org: OrgData, actor: Member, input: I, now: Date) => O;
};

const op = <I, O>(o: Operation<I, O>) => o;

function requireAdmin(actor: Member) {
  if (!isAdminRole(actor.role)) throw new CollectError("forbidden", "Only admins can do this");
}

/** Untrusted text from a request (the server can't assume types). */
const text = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

function findDoc(org: OrgData, id: string): LockedDocument {
  const d = org.documents.find((x) => x.id === id);
  if (!d) throw new CollectError("not_found", "Unknown receipt");
  return d;
}

const byNewest = (a: ReceiptRecord, b: ReceiptRecord) => b.doc.no - a.doc.no;

/** Cash receipts by this member since their last handover. */
function myCashSinceHandover(org: OrgData, memberId: string) {
  const last = org.handovers.filter((h) => h.collectorId === memberId).sort((a, b) => b.at.localeCompare(a.at))[0];
  const payments = org.payments.filter(
    (p) => p.by === memberId && p.mode === CASH_METHOD_ID && p.status === "issued" && (!last || p.at > last.at),
  );
  return { last, payments };
}

/** Units from a request: keep only fields we know, with the right types. */
export function cleanUnits(raw: unknown): Unit[] {
  if (!Array.isArray(raw)) throw new CollectError("invalid", "Expected a list of units");
  return raw.map((x): Unit => {
    const u = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const id = text(u.id).trim();
    if (!id) throw new CollectError("invalid", "Every unit needs an id");
    const values: Record<string, FieldValue> = {};
    const rawValues = u.values && typeof u.values === "object" ? (u.values as Record<string, unknown>) : {};
    for (const [k, v] of Object.entries(rawValues)) {
      if (typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) values[k] = v;
    }
    const opening = Number(u.openingBalance);
    return {
      id,
      label: text(u.label),
      ...(u.group != null && text(u.group).trim() ? { group: text(u.group).trim() } : {}),
      values,
      ...(u.phone != null && text(u.phone).trim() ? { phone: text(u.phone).trim() } : {}),
      ...(u.residentName != null && text(u.residentName).trim() ? { residentName: text(u.residentName) } : {}),
      ...(Number.isFinite(opening) && opening > 0 ? { openingBalance: opening } : {}),
    };
  });
}

export const OPS = {
  // --- Everyone ------------------------------------------------------------

  session: op<void, Session>({
    run: (org, actor) => ({ member: actor, org: { id: org.id, slug: org.slug, name: org.name } }),
  }),

  board: op<void, Board>({
    run: (org, me, _i, now) => {
      const today = now.toDateString();
      const mineToday = org.payments.filter(
        (p) => p.by === me.id && p.status === "issued" && new Date(p.at).toDateString() === today,
      );
      return {
        orgName: org.name,
        config: org.config,
        me,
        now: now.toISOString(),
        units: allStatuses(org, now),
        cashInHand: cashInHand(org, me.id),
        collectedToday: mineToday.reduce((a, p) => a + p.amount, 0),
        receiptsToday: mineToday.length,
      };
    },
  }),

  unit: op<{ unitId: string }, UnitDetail>({
    docs: (_o, _a, i) => ({ unitId: text(i.unitId) }),
    run: (org, _a, i, now) => {
      const unitId = text(i.unitId);
      return {
        status: unitStatus(org, unitId, now),
        receipts: org.documents
          .filter((d) => d.unitId === unitId)
          .map((d) => receiptRecord(org, d))
          .sort(byNewest)
          .slice(0, 5),
        pending: org.payments.filter((p) => p.unitId === unitId && p.status === "pending"),
        statement: statementSnapshot(org, unitId, now),
      };
    },
  }),

  recordPayment: op<RecordPaymentInput, RecordResult>({
    write: true,
    // A retried request returns the receipt it already issued.
    docs: (org, _a, i) => {
      const dup = i.requestId ? org.payments.find((p) => p.requestId === i.requestId) : undefined;
      return dup?.docId ? { ids: [dup.docId] } : null;
    },
    run: (org, actor, i, now) => {
      const payment = recordPayment(
        org,
        actor,
        {
          unitId: text(i.unitId),
          amount: Number(i.amount),
          mode: text(i.mode),
          chargeIds: Array.isArray(i.chargeIds) ? i.chargeIds.map(text) : undefined,
          requestId: i.requestId ? text(i.requestId) : undefined,
        },
        now,
      );
      const doc = payment.docId ? org.documents.find((d) => d.id === payment.docId) : undefined;
      return { payment, receipt: doc ? receiptRecord(org, doc) : null };
    },
  }),

  undoReceipt: op<{ docId: string }, ReceiptRecord>({
    write: true,
    docs: (_o, _a, i) => ({ ids: [text(i.docId)] }),
    run: (org, actor, i, now) => {
      const doc = findDoc(org, text(i.docId));
      cancelReceipt(org, actor, doc.id, { undo: true }, now);
      return receiptRecord(org, doc);
    },
  }),

  cashSummary: op<void, CashSummary>({
    docs: (org, me) => ({ ids: myCashSinceHandover(org, me.id).payments.flatMap((p) => (p.docId ? [p.docId] : [])) }),
    run: (org, me) => {
      const { last, payments } = myCashSinceHandover(org, me.id);
      return {
        inHand: cashInHand(org, me.id),
        lastHandover: last ? { at: last.at, amount: last.amount } : null,
        receipts: payments.flatMap((p) => {
          const d = org.documents.find((x) => x.id === p.docId);
          return d ? [receiptRecord(org, d)] : [];
        }).sort(byNewest),
      };
    },
  }),

  // --- Admins --------------------------------------------------------------

  dashboard: op<void, Dashboard>({
    run: (org, actor, _i, now) => {
      requireAdmin(actor);
      return dashboard(org, now);
    },
  }),

  defaulters: op<void, UnitStatus[]>({
    run: (org, actor, _i, now) => {
      requireAdmin(actor);
      return defaulters(org, now);
    },
  }),

  receipts: op<void, ReceiptRecord[]>({
    docs: () => ({ all: true }),
    run: (org, actor) => {
      requireAdmin(actor);
      return org.documents.map((d) => receiptRecord(org, d)).sort(byNewest);
    },
  }),

  cancelReceipt: op<{ docId: string; reason: string }, ReceiptRecord>({
    write: true,
    docs: (_o, _a, i) => ({ ids: [text(i.docId)] }),
    run: (org, actor, i, now) => {
      const doc = findDoc(org, text(i.docId));
      cancelReceipt(org, actor, doc.id, { reason: text(i.reason) }, now);
      return receiptRecord(org, doc);
    },
  }),

  confirmPayment: op<{ paymentId: string }, RecordResult>({
    write: true,
    run: (org, actor, i, now) => {
      const id = text(i.paymentId);
      confirmPendingPayment(org, actor, id, now);
      const payment = org.payments.find((p) => p.id === id)!;
      return { payment, receipt: receiptRecord(org, findDoc(org, payment.docId ?? "")) };
    },
  }),

  rejectPayment: op<{ paymentId: string; reason: string }, void>({
    write: true,
    run: (org, actor, i, now) => rejectPendingPayment(org, actor, text(i.paymentId), text(i.reason), now),
  }),

  decideLateFees: op<{ decisions: { unitId: string; month: Month; apply: boolean }[] }, void>({
    write: true,
    run: (org, actor, i, now) => {
      if (!Array.isArray(i.decisions)) throw new CollectError("invalid", "Expected a list of decisions");
      for (const d of i.decisions) decideLateFee(org, actor, text(d.unitId), text(d.month), Boolean(d.apply), now);
    },
  }),

  waiveCharge: op<{ chargeId: string; reason: string }, void>({
    write: true,
    run: (org, actor, i, now) => waiveCharge(org, actor, text(i.chargeId), text(i.reason), now),
  }),

  confirmHandover: op<{ collectorId: string; amount: number }, void>({
    write: true,
    run: (org, actor, i, now) => confirmHandover(org, actor, text(i.collectorId), Number(i.amount), now),
  }),

  createCollection: op<CreateCollectionInput, OneTimeCollection>({
    write: true,
    run: (org, actor, i, now) => createCollection(org, actor, i, now),
  }),

  closeCollection: op<{ id: string; reason: string }, { waived: number; reduced: number }>({
    write: true,
    run: (org, actor, i, now) => closeCollection(org, actor, text(i.id), text(i.reason), now),
  }),

  settings: op<void, SettingsView>({
    run: (org, actor) => {
      requireAdmin(actor);
      return {
        name: org.name,
        config: org.config,
        units: org.units,
        members: org.members,
        lockedUnitIds: [...new Set(org.payments.map((p) => p.unitId))],
      };
    },
  }),

  saveSettings: op<{ name: string; config: CollectConfig; applyToCurrentMonth: boolean }, void>({
    write: true,
    run: (org, actor, i, now) => {
      requireAdmin(actor);
      const name = text(i.name).trim();
      if (!name) throw new CollectError("invalid", "Name is required");
      org.name = name;
      org.config = parseCollectConfig(i.config, now);
      if (i.applyToCurrentMonth) repriceMonth(org, monthOf(now), now);
      bringUpToDate(org, now);
    },
  }),

  saveUnits: op<{ units: Unit[] }, void>({
    write: true,
    run: (org, actor, i, now) => {
      requireAdmin(actor);
      const units = cleanUnits(i.units);
      const labels = units.map((u) => u.label.trim());
      if (labels.some((l) => !l)) throw new CollectError("invalid", "Every unit needs a number/name");
      const dup = labels.find((l, n) => labels.indexOf(l) !== n);
      if (dup) throw new CollectError("invalid", `"${dup}" is listed twice`);
      const keep = new Set(units.map((u) => u.id));
      const removed = org.units.filter((u) => !keep.has(u.id));
      const locked = removed.filter((u) => org.payments.some((p) => p.unitId === u.id));
      if (locked.length)
        throw new CollectError("invalid", `Can't remove ${locked.map((u) => u.label).join(", ")} — they have payments`);
      for (const u of removed) {
        org.charges = org.charges.filter((c) => c.unitId !== u.id);
        delete org.postedThrough[u.id];
      }
      const cur = monthOf(now);
      const hasHistory = org.receiptCounter > 0;
      const known = new Set(org.units.map((u) => u.id));
      org.units = units.map((u) => ({ ...u, label: u.label.trim() }));
      for (const u of org.units) {
        // A unit added after collection started is charged from this month, not from the start.
        if (!known.has(u.id) && hasHistory) org.postedThrough[u.id] = addMonths(cur, -1);
        setOpeningBalance(org, u.id, Math.max(0, Math.round(u.openingBalance ?? 0)), actor.id, now);
      }
      postMonthlyCharges(org, now);
      repriceMonth(org, cur, now); // detail fixes apply to this month if nothing is paid yet
      bringUpToDate(org, now);
    },
  }),

  exportCsv: op<void, string>({
    docs: () => ({ all: true }),
    run: (org, actor) => {
      requireAdmin(actor);
      return receiptsCsv(org);
    },
  }),

  verifyLedger: op<void, LedgerCheck>({
    docs: () => ({ all: true }),
    run: (org) => {
      const problem = verifyChain(org);
      return { ok: problem === null, problem, chainHead: org.chainHead, receipts: org.documents.length };
    },
  }),
};

export type OpName = keyof typeof OPS;
