/**
 * Where the server keeps each organization's Collect data. The API depends
 * only on this interface:
 *   - SupabaseStore (supabase-store.ts): Postgres tables collect_orgs + collect_receipts.
 *   - FileStore (dev-store.ts): a JSON file, for running locally without Supabase keys.
 *   - MemoryStore (below): tests.
 * Moving to AWS = one more implementation over plain `pg`.
 */

import { newToken } from "../documents";
import { CollectError } from "../ledger";
import type { DocQuery } from "../operations";
import type { LockedDocument, OrgData } from "../types";

/** An organization's data without its issued receipts (those are stored one row each). */
export type OrgState = Omit<OrgData, "documents">;

export type LoadedOrg = { state: OrgState; version: number; demo: boolean };

/** What the public receipt page needs. */
export type PublicReceipt = {
  doc: LockedDocument;
  cancelled: { at: string; reason: string } | null;
};

export interface CollectStore {
  exists(orgId: string): Promise<boolean>;
  load(orgId: string): Promise<LoadedOrg | null>;
  docs(orgId: string, query: DocQuery): Promise<LockedDocument[]>;
  /**
   * Save new state and the receipts it issued, in one transaction, only if
   * nobody saved since `version`. Returns false on a clash (caller retries).
   */
  commit(orgId: string, version: number, state: OrgState, newDocs: LockedDocument[]): Promise<boolean>;
  /** First start. Returns false if Collect already exists for this org. */
  create(orgId: string, state: OrgState, docs: LockedDocument[], demo: boolean): Promise<boolean>;
  /** Wipe an org that still runs on example data. Returns false for real data. */
  resetDemo(orgId: string): Promise<boolean>;
  receiptByToken(token: string): Promise<PublicReceipt | null>;
  /** Permanent short code for a unit's statement link (/s/{token}); made the first time it's asked for. */
  statementToken(orgId: string, unitId: string): Promise<string>;
  /** Which organization and unit a statement code belongs to. */
  statementLink(token: string): Promise<{ orgId: string; unitId: string } | null>;
}

export function stripDocs(org: OrgData): OrgState {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { documents, ...state } = org;
  return state;
}

export function cancellationOf(events: OrgData["events"] | undefined, docId: string) {
  const ev = (events ?? []).find((e) => e.docId === docId && e.type === "cancelled");
  return ev ? { at: ev.at, reason: ev.reason } : null;
}

export function matchDocs(docs: LockedDocument[], q: DocQuery): LockedDocument[] {
  if ("all" in q) return docs;
  if ("unitId" in q) return docs.filter((d) => d.unitId === q.unitId);
  const ids = new Set(q.ids);
  return docs.filter((d) => ids.has(d.id));
}

type Row = {
  state: OrgState;
  version: number;
  demo: boolean;
  docs: LockedDocument[];
  /** unitId → statement link token. */
  links?: Record<string, string>;
};

/** In-memory store with the same rules as the database (tests, and the dev file store). */
export class MemoryStore implements CollectStore {
  constructor(protected rows: Record<string, Row> = {}) {}

  private copy = <T>(x: T): T => structuredClone(x);

  async exists(orgId: string) {
    return orgId in this.rows;
  }

  async load(orgId: string): Promise<LoadedOrg | null> {
    const r = this.rows[orgId];
    return r ? this.copy({ state: r.state, version: r.version, demo: r.demo }) : null;
  }

  async docs(orgId: string, q: DocQuery) {
    return this.copy(matchDocs(this.rows[orgId]?.docs ?? [], q)).sort((a, b) => a.no - b.no);
  }

  private append(row: Row, docs: LockedDocument[]) {
    for (const d of [...docs].sort((a, b) => a.no - b.no)) {
      const prev = row.docs.find((x) => x.no === d.no - 1);
      if (row.docs.some((x) => x.no === d.no || x.id === d.id)) throw new CollectError("invalid", `Receipt ${d.no} exists`);
      if (d.no !== 1 && !prev) throw new CollectError("invalid", `Receipt ${d.no - 1} is missing`);
      if (d.prevChainHash !== (prev?.chainHash ?? "0".repeat(64))) throw new CollectError("invalid", `Receipt ${d.no} breaks the chain`);
      row.docs.push(this.copy(d));
    }
  }

  async commit(orgId: string, version: number, state: OrgState, newDocs: LockedDocument[]) {
    const row = this.rows[orgId];
    if (!row || row.version !== version) return false;
    const next = this.copy(row);
    this.append(next, newDocs);
    this.rows[orgId] = { ...next, state: this.copy(state), version: version + 1 };
    return true;
  }

  async create(orgId: string, state: OrgState, docs: LockedDocument[], demo: boolean) {
    if (this.rows[orgId]) return false;
    const row: Row = { state: this.copy(state), version: 1, demo, docs: [] };
    this.append(row, docs);
    this.rows[orgId] = row;
    return true;
  }

  async resetDemo(orgId: string) {
    if (!this.rows[orgId]?.demo) return false;
    delete this.rows[orgId];
    return true;
  }

  async receiptByToken(token: string): Promise<PublicReceipt | null> {
    for (const row of Object.values(this.rows)) {
      const doc = row.docs.find((d) => d.token === token);
      if (doc) return this.copy({ doc, cancelled: cancellationOf(row.state.events, doc.id) });
    }
    return null;
  }

  async statementToken(orgId: string, unitId: string) {
    const row = this.rows[orgId];
    if (!row) throw new CollectError("not_found", "Collect isn't set up for this organization yet");
    row.links ??= {};
    return (row.links[unitId] ??= newToken());
  }

  async statementLink(token: string) {
    for (const [orgId, row] of Object.entries(this.rows)) {
      const unitId = Object.keys(row.links ?? {}).find((u) => row.links![u] === token);
      if (unitId) return { orgId, unitId };
    }
    return null;
  }
}
