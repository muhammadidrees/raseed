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
import { bringUpToDate, migrateOrgData, type Dashboard, type ReceiptRecord, type UnitStatus } from "./ledger";
import { OPS, type Operation } from "./operations";
import type { CollectConfig, Member, Month, OneTimeCollection, OrgData, Unit } from "./types";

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

  /** Run one shared operation (operations.ts); save only if it changes data and succeeds. */
  private exec<I, O>(op: Operation<I, O>, input: I): O {
    const org = this.read();
    const result = op.run(org, this.actor(org), input, new Date());
    if (op.write) this.write(org);
    return clone(result);
  }

  // --- Everyone ------------------------------------------------------------

  async session(): Promise<Session> {
    return this.exec(OPS.session, undefined);
  }
  async board(): Promise<Board> {
    return this.exec(OPS.board, undefined);
  }
  async unit(unitId: string): Promise<UnitDetail> {
    return this.exec(OPS.unit, { unitId });
  }
  async recordPayment(input: RecordPaymentInput): Promise<RecordResult> {
    return this.exec(OPS.recordPayment, input);
  }
  async undoReceipt(docId: string): Promise<ReceiptRecord> {
    return this.exec(OPS.undoReceipt, { docId });
  }
  async cashSummary(): Promise<CashSummary> {
    return this.exec(OPS.cashSummary, undefined);
  }

  // --- Admins --------------------------------------------------------------

  async dashboard(): Promise<Dashboard> {
    return this.exec(OPS.dashboard, undefined);
  }
  async defaulters(): Promise<UnitStatus[]> {
    return this.exec(OPS.defaulters, undefined);
  }
  async receipts(): Promise<ReceiptRecord[]> {
    return this.exec(OPS.receipts, undefined);
  }
  async cancelReceipt(docId: string, reason: string): Promise<ReceiptRecord> {
    return this.exec(OPS.cancelReceipt, { docId, reason });
  }
  async confirmPayment(paymentId: string): Promise<RecordResult> {
    return this.exec(OPS.confirmPayment, { paymentId });
  }
  async rejectPayment(paymentId: string, reason: string): Promise<void> {
    return this.exec(OPS.rejectPayment, { paymentId, reason });
  }
  async decideLateFees(decisions: { unitId: string; month: Month; apply: boolean }[]): Promise<void> {
    return this.exec(OPS.decideLateFees, { decisions });
  }
  async waiveCharge(chargeId: string, reason: string): Promise<void> {
    return this.exec(OPS.waiveCharge, { chargeId, reason });
  }
  async confirmHandover(collectorId: string, amount: number): Promise<void> {
    return this.exec(OPS.confirmHandover, { collectorId, amount });
  }
  async createCollection(input: CreateCollectionInput): Promise<OneTimeCollection> {
    return this.exec(OPS.createCollection, input);
  }
  async closeCollection(id: string, reason: string): Promise<{ waived: number; reduced: number }> {
    return this.exec(OPS.closeCollection, { id, reason });
  }
  async settings(): Promise<SettingsView> {
    return this.exec(OPS.settings, undefined);
  }
  async saveSettings(input: { name: string; config: CollectConfig; applyToCurrentMonth: boolean }): Promise<void> {
    return this.exec(OPS.saveSettings, input);
  }
  async saveUnits(units: Unit[]): Promise<void> {
    return this.exec(OPS.saveUnits, { units });
  }
  async exportCsv(): Promise<string> {
    return this.exec(OPS.exportCsv, undefined);
  }
  async verifyLedger(): Promise<LedgerCheck> {
    return this.exec(OPS.verifyLedger, undefined);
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
