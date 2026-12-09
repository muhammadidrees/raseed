/**
 * Collect data in Supabase Postgres (migration 20261209000000_collect_server.sql).
 * Uses the secret (service-role) key, so it must only ever run on the server.
 * All writes go through SQL functions that save the state and insert receipts
 * in one transaction; the database itself refuses to change an issued receipt.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { newToken } from "../documents";
import type { DocQuery } from "../operations";
import type { LockedDocument } from "../types";
import { cancellationOf, type CollectStore, type LoadedOrg, type OrgState, type PublicReceipt } from "./store";

const RECEIPT_COLUMNS =
  "id, token, no, unit_id, payment_id, issued_at, issued_by, snapshot_text, content_hash, prev_chain_hash, chain_hash";

type ReceiptRow = {
  id: string;
  token: string;
  no: number;
  unit_id: string;
  payment_id: string;
  issued_at: string;
  issued_by: string;
  snapshot_text: string;
  content_hash: string;
  prev_chain_hash: string;
  chain_hash: string;
};

const toDoc = (r: ReceiptRow): LockedDocument => ({
  id: r.id,
  token: r.token,
  no: r.no,
  kind: "receipt",
  unitId: r.unit_id,
  paymentId: r.payment_id,
  issuedAt: new Date(r.issued_at).toISOString(),
  issuedBy: r.issued_by,
  snapshotText: r.snapshot_text,
  contentHash: r.content_hash,
  prevChainHash: r.prev_chain_hash,
  chainHash: r.chain_hash,
});

/** PostgREST returns at most 1000 rows per request. */
const PAGE = 1000;

function check<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

export class SupabaseStore implements CollectStore {
  constructor(private db: SupabaseClient) {}

  async exists(orgId: string) {
    const data = check(
      await this.db.from("collect_orgs").select("organization_id").eq("organization_id", orgId).maybeSingle(),
      "Check Collect",
    );
    return data !== null;
  }

  async load(orgId: string): Promise<LoadedOrg | null> {
    const data = check(
      await this.db.from("collect_orgs").select("state, version, demo").eq("organization_id", orgId).maybeSingle(),
      "Load Collect",
    );
    return data ? { state: data.state as OrgState, version: data.version as number, demo: data.demo as boolean } : null;
  }

  async docs(orgId: string, q: DocQuery): Promise<LockedDocument[]> {
    if ("ids" in q && q.ids.length === 0) return [];
    const out: LockedDocument[] = [];
    for (let from = 0; ; from += PAGE) {
      let query = this.db.from("collect_receipts").select(RECEIPT_COLUMNS).eq("organization_id", orgId);
      if ("unitId" in q) query = query.eq("unit_id", q.unitId);
      if ("ids" in q) query = query.in("id", q.ids);
      const rows = check(await query.order("no").range(from, from + PAGE - 1), "Load receipts") as ReceiptRow[];
      out.push(...rows.map(toDoc));
      if (rows.length < PAGE) return out;
    }
  }

  async commit(orgId: string, version: number, state: OrgState, newDocs: LockedDocument[]) {
    const v = check(
      await this.db.rpc("collect_commit", { p_org: orgId, p_version: version, p_state: state, p_receipts: newDocs }),
      "Save",
    );
    return v !== null;
  }

  async create(orgId: string, state: OrgState, docs: LockedDocument[], demo: boolean) {
    return Boolean(
      check(
        await this.db.rpc("collect_create", { p_org: orgId, p_state: state, p_receipts: docs, p_demo: demo }),
        "Start Collect",
      ),
    );
  }

  async resetDemo(orgId: string) {
    return Boolean(check(await this.db.rpc("collect_reset_demo", { p_org: orgId }), "Start over"));
  }

  async receiptByToken(token: string): Promise<PublicReceipt | null> {
    const row = check(
      await this.db
        .from("collect_receipts")
        .select(`organization_id, ${RECEIPT_COLUMNS}`)
        .eq("token", token)
        .maybeSingle(),
      "Load receipt",
    ) as (ReceiptRow & { organization_id: string }) | null;
    if (!row) return null;
    // Only the cancellation events, not the whole organization.
    const org = check(
      await this.db.from("collect_orgs").select("events:state->events").eq("organization_id", row.organization_id).maybeSingle(),
      "Load receipt status",
    ) as { events: OrgState["events"] | null } | null;
    return { doc: toDoc(row), cancelled: cancellationOf(org?.events ?? [], row.id) };
  }

  async statementToken(orgId: string, unitId: string): Promise<string> {
    const find = async () =>
      check(
        await this.db
          .from("collect_links")
          .select("token")
          .eq("organization_id", orgId)
          .eq("kind", "statement")
          .eq("unit_id", unitId)
          .maybeSingle(),
        "Load statement link",
      ) as { token: string } | null;
    const found = await find();
    if (found) return found.token;
    // Two phones opening the same flat at once: the second insert is ignored
    // and both read back the one token that won.
    check(
      await this.db
        .from("collect_links")
        .upsert(
          { token: newToken(), organization_id: orgId, kind: "statement", unit_id: unitId },
          { onConflict: "organization_id,kind,unit_id", ignoreDuplicates: true },
        ),
      "Save statement link",
    );
    const made = await find();
    if (!made) throw new Error("Statement link was not saved");
    return made.token;
  }

  async statementLink(token: string) {
    const row = check(
      await this.db
        .from("collect_links")
        .select("organization_id, unit_id")
        .eq("token", token)
        .eq("kind", "statement")
        .maybeSingle(),
      "Load statement link",
    ) as { organization_id: string; unit_id: string } | null;
    return row ? { orgId: row.organization_id, unitId: row.unit_id } : null;
  }
}
