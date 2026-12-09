/**
 * Proof-of-concept backend: the whole organization lives in this browser's
 * localStorage and the ledger engine runs here. Same contract as the AWS
 * backend, so the screens don't change when we switch.
 *
 * NOT for real money: clearing the browser loses the data. Demo-only extras
 * (switch role, reset) live on `LocalBackend.demo`, outside the contract.
 */

import type {
  Board,
  CashSummary,
  CollectBackend,
  CreateCollectionInput,
  LedgerCheck,
  RecordPaymentInput,
  RecordResult,
  Session,
  SettingsView,
  UnitDetail,
} from "./backend";
import { encodeShared, type StatementSnapshot } from "./documents";
import { TEMPLATES, templateOrg, type TemplateId } from "./templates";
import {
  CollectError,
  migrateOrgData,
  addMonths,
  allStatuses,
  bringUpToDate,
  cancelReceipt,
  cashInHand,
  closeCollection,
  confirmHandover,
  createCollection,
  confirmPendingPayment,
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
import { CASH_METHOD_ID, isAdminRole, type CollectConfig, type Member, type Month, type OrgData, type Unit } from "./types";

const KEY = "raseed.collect.poc.v1";
const ACTOR_KEY = "raseed.collect.poc.actor";
/** Which starting template the demo builds after a reset. */
const TEMPLATE_KEY = "raseed.collect.poc.template";

const clone = <T>(x: T): T => structuredClone(x);
const origin = () => (typeof window !== "undefined" ? window.location.origin : "");

export class LocalBackend implements CollectBackend {
  readonly kind = "local" as const;

  private read(): OrgData {
    const now = new Date();
    let org: OrgData | null = null;
    try {
      const raw = localStorage.getItem(KEY);
      // Older saved data (schema 1) is converted, not thrown away.
      if (raw) org = migrateOrgData(JSON.parse(raw), now);
    } catch {
      org = null;
    }
    if (!org) org = templateOrg(this.template(), now);
    bringUpToDate(org, now);
    this.write(org);
    return org;
  }

  private write(org: OrgData) {
    localStorage.setItem(KEY, JSON.stringify(org));
  }

  private template(): TemplateId {
    const t = localStorage.getItem(TEMPLATE_KEY);
    return TEMPLATES.some((x) => x.id === t) ? (t as TemplateId) : "building";
  }

  private actor(org: OrgData): Member {
    const id = localStorage.getItem(ACTOR_KEY);
    return org.members.find((m) => m.id === id) ?? org.members.find((m) => m.role === "collector") ?? org.members[0];
  }

  private admin(org: OrgData): Member {
    const a = this.actor(org);
    if (!isAdminRole(a.role)) throw new CollectError("forbidden", "Only admins can do this");
    return a;
  }

  /** Run a change against a private copy and save it only if it succeeds. */
  private change<T>(fn: (org: OrgData, actor: Member, now: Date) => T): T {
    const org = this.read();
    const result = fn(org, this.actor(org), new Date());
    this.write(org);
    return clone(result);
  }

  // --- Everyone ------------------------------------------------------------

  async session(): Promise<Session> {
    const org = this.read();
    return { member: clone(this.actor(org)), org: { id: org.id, slug: org.slug, name: org.name } };
  }

  async board(): Promise<Board> {
    const org = this.read();
    const now = new Date();
    const me = this.actor(org);
    const today = now.toDateString();
    const mineToday = org.payments.filter(
      (p) => p.by === me.id && p.status === "issued" && new Date(p.at).toDateString() === today,
    );
    return clone({
      orgName: org.name,
      config: org.config,
      me,
      now: now.toISOString(),
      units: allStatuses(org, now),
      cashInHand: cashInHand(org, me.id),
      collectedToday: mineToday.reduce((a, p) => a + p.amount, 0),
      receiptsToday: mineToday.length,
    });
  }

  async unit(unitId: string): Promise<UnitDetail> {
    const org = this.read();
    const now = new Date();
    return clone({
      status: unitStatus(org, unitId, now),
      receipts: org.documents
        .filter((d) => d.unitId === unitId)
        .sort((a, b) => b.no - a.no)
        .slice(0, 5)
        .map((d) => receiptRecord(org, d)),
      pending: org.payments.filter((p) => p.unitId === unitId && p.status === "pending"),
      statement: statementSnapshot(org, unitId, now),
    });
  }

  async recordPayment(input: RecordPaymentInput): Promise<RecordResult> {
    return this.change((org, actor, now) => {
      const payment = recordPayment(org, actor, input, now);
      const doc = payment.docId ? org.documents.find((d) => d.id === payment.docId) : undefined;
      return { payment, receipt: doc ? receiptRecord(org, doc) : null };
    });
  }

  async undoReceipt(docId: string): Promise<ReceiptRecord> {
    return this.change((org, actor, now) => {
      cancelReceipt(org, actor, docId, { undo: true }, now);
      return receiptRecord(org, org.documents.find((d) => d.id === docId)!);
    });
  }

  async cashSummary(): Promise<CashSummary> {
    const org = this.read();
    const me = this.actor(org);
    const last = org.handovers.filter((h) => h.collectorId === me.id).sort((a, b) => b.at.localeCompare(a.at))[0];
    const receipts = org.payments
      .filter((p) => p.by === me.id && p.mode === CASH_METHOD_ID && p.status === "issued" && (!last || p.at > last.at))
      .map((p) => receiptRecord(org, org.documents.find((d) => d.id === p.docId)!))
      .sort((a, b) => b.doc.no - a.doc.no);
    return clone({
      inHand: cashInHand(org, me.id),
      lastHandover: last ? { at: last.at, amount: last.amount } : null,
      receipts,
    });
  }

  // --- Admins --------------------------------------------------------------

  async dashboard(): Promise<Dashboard> {
    const org = this.read();
    this.admin(org);
    return clone(dashboard(org, new Date()));
  }

  async defaulters(): Promise<UnitStatus[]> {
    const org = this.read();
    this.admin(org);
    return clone(defaulters(org, new Date()));
  }

  async receipts(): Promise<ReceiptRecord[]> {
    const org = this.read();
    this.admin(org);
    return clone([...org.documents].sort((a, b) => b.no - a.no).map((d) => receiptRecord(org, d)));
  }

  async cancelReceipt(docId: string, reason: string): Promise<ReceiptRecord> {
    return this.change((org, actor, now) => {
      cancelReceipt(org, actor, docId, { reason }, now);
      return receiptRecord(org, org.documents.find((d) => d.id === docId)!);
    });
  }

  async confirmPayment(paymentId: string): Promise<RecordResult> {
    return this.change((org, actor, now) => {
      confirmPendingPayment(org, actor, paymentId, now);
      const payment = org.payments.find((p) => p.id === paymentId)!;
      return { payment, receipt: receiptRecord(org, org.documents.find((d) => d.id === payment.docId)!) };
    });
  }

  async rejectPayment(paymentId: string, reason: string): Promise<void> {
    this.change((org, actor, now) => rejectPendingPayment(org, actor, paymentId, reason, now));
  }

  async decideLateFees(decisions: { unitId: string; month: Month; apply: boolean }[]): Promise<void> {
    this.change((org, actor, now) => {
      for (const d of decisions) decideLateFee(org, actor, d.unitId, d.month, d.apply, now);
    });
  }

  async waiveCharge(chargeId: string, reason: string): Promise<void> {
    this.change((org, actor, now) => waiveCharge(org, actor, chargeId, reason, now));
  }

  async confirmHandover(collectorId: string, amount: number): Promise<void> {
    this.change((org, actor, now) => confirmHandover(org, actor, collectorId, amount, now));
  }

  async createCollection(input: CreateCollectionInput) {
    return this.change((org, actor, now) => createCollection(org, actor, input, now));
  }

  async closeCollection(id: string, reason: string) {
    return this.change((org, actor, now) => closeCollection(org, actor, id, reason, now));
  }

  async settings(): Promise<SettingsView> {
    const org = this.read();
    this.admin(org);
    return clone({
      name: org.name,
      config: org.config,
      units: org.units,
      members: org.members,
      lockedUnitIds: [...new Set(org.payments.map((p) => p.unitId))],
    });
  }

  async saveSettings(input: { name: string; config: CollectConfig; applyToCurrentMonth: boolean }): Promise<void> {
    this.change((org, actor, now) => {
      this.admin(org);
      if (!input.name.trim()) throw new CollectError("invalid", "Name is required");
      org.name = input.name.trim();
      org.config = parseCollectConfig(input.config, now);
      if (input.applyToCurrentMonth) repriceMonth(org, monthOf(now), now);
      bringUpToDate(org, now);
    });
  }

  async saveUnits(units: Unit[]): Promise<void> {
    this.change((org, actor, now) => {
      this.admin(org);
      const labels = units.map((u) => u.label.trim());
      if (labels.some((l) => !l)) throw new CollectError("invalid", "Every unit needs a number/name");
      const dup = labels.find((l, i) => labels.indexOf(l) !== i);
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
      const hasHistory = org.documents.length > 0;
      const known = new Set(org.units.map((u) => u.id));
      org.units = units.map((u) => ({ ...u, label: u.label.trim() }));
      for (const u of org.units) {
        // A unit added after collection started is charged from this month, not from the start.
        if (!known.has(u.id) && hasHistory) org.postedThrough[u.id] = addMonths(cur, -1);
        setOpeningBalance(org, u.id, Math.max(0, Math.round(u.openingBalance ?? 0)), actor.id, now);
      }
      postMonthlyCharges(org, now);
      repriceMonth(org, cur, now); // category / count fixes apply to this month if nothing paid yet
      bringUpToDate(org, now);
    });
  }

  async exportCsv(): Promise<string> {
    const org = this.read();
    this.admin(org);
    return receiptsCsv(org);
  }

  async verifyLedger(): Promise<LedgerCheck> {
    const org = this.read();
    const problem = verifyChain(org);
    return { ok: problem === null, problem, chainHead: org.chainHead, receipts: org.documents.length };
  }

  // --- Links ---------------------------------------------------------------

  receiptUrl(record: ReceiptRecord): string {
    const x = record.cancelled ? { at: record.cancelled.at, reason: record.cancelled.reason } : undefined;
    return `${origin()}/collect/r?d=${encodeShared({ s: record.doc.snapshotText, h: record.doc.contentHash, x })}`;
  }

  statementUrl(statement: StatementSnapshot): string {
    return `${origin()}/collect/s?d=${encodeShared(statement)}`;
  }

  // --- Demo only (not part of the contract) --------------------------------

  readonly demo = {
    members: (): Member[] => clone(this.read().members),
    actAs: (memberId: string) => localStorage.setItem(ACTOR_KEY, memberId),
    template: (): TemplateId => this.template(),
    /** Start again as a building, committee or academy (default: the current one). */
    reset: (template?: TemplateId) => {
      if (template) localStorage.setItem(TEMPLATE_KEY, template);
      localStorage.removeItem(KEY);
      localStorage.removeItem(ACTOR_KEY);
    },
  };
}
