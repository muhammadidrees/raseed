/**
 * THE CONTRACT between the Collect UI and whatever stores the data.
 *
 * The UI imports only this interface (through `useCollect()`), never a
 * concrete backend. Two implementations:
 *   - LocalBackend  (local-backend.ts) — the public demo at /collect, data in this browser.
 *   - HttpBackend   (http-backend.ts)  — a real organization at /c/{slug}: the
 *     server API (app/api/collect, Postgres on Supabase today, AWS later).
 * Both run the same operations (operations.ts). Every method maps 1:1 to an
 * HTTP endpoint — see docs/collect/API.md.
 *
 * Permissions are enforced BEHIND this interface (in the backend), never only
 * in the UI.
 */

import type { StatementSnapshot } from "./documents";
import type { CollectionInput, Dashboard, ReceiptRecord, UnitStatus } from "./ledger";
import type { CollectConfig, Member, Month, OneTimeCollection, Payment, PaymentMode, Unit } from "./types";

export type Session = {
  member: Member;
  /** `demo`: a server organization still running on example data (the owner may wipe it). */
  org: { id: string; slug: string; name: string; demo?: boolean };
};

export type Board = {
  orgName: string;
  config: CollectConfig;
  me: Member;
  now: string;
  units: UnitStatus[];
  /** Cash this collector holds (collected − handed over). */
  cashInHand: number;
  collectedToday: number;
  receiptsToday: number;
};

export type UnitDetail = {
  status: UnitStatus;
  /** Latest receipts first (max 5). */
  receipts: ReceiptRecord[];
  pending: Payment[];
  statement: StatementSnapshot;
  /** Server organizations: code for the short reminder link /s/{token}. */
  statementToken?: string;
};

export type RecordResult = {
  payment: Payment;
  /** null when the payment waits for an admin to check the bank. */
  receipt: ReceiptRecord | null;
};

export type CashSummary = {
  inHand: number;
  lastHandover: { at: string; amount: number } | null;
  /** Cash receipts by me since the last handover, newest first. */
  receipts: ReceiptRecord[];
};

export type SettingsView = {
  name: string;
  config: CollectConfig;
  units: Unit[];
  members: Member[];
  /** Units that have payments and therefore can't be removed. */
  lockedUnitIds: string[];
};

export type LedgerCheck = { ok: boolean; problem: string | null; chainHead: string; receipts: number };

export type RecordPaymentInput = {
  unitId: string;
  amount: number;
  mode: PaymentMode;
  chargeIds?: string[];
  requestId: string;
};

/** A one-time collection to post now (`requestId` makes a retry harmless). */
export type CreateCollectionInput = CollectionInput & { requestId: string };

export interface CollectBackend {
  readonly kind: "local" | "http";

  // --- Everyone ------------------------------------------------------------
  session(): Promise<Session>;
  board(): Promise<Board>;
  unit(unitId: string): Promise<UnitDetail>;
  /**
   * `mode` is a payment method id from `config.methods`. `chargeIds` earmarks
   * the payment to the ticked due lines (omit = oldest first). `requestId` is
   * generated once per tap so retries never double-record.
   */
  recordPayment(input: RecordPaymentInput): Promise<RecordResult>;
  /** Collector's own receipt, within the undo window. */
  undoReceipt(docId: string): Promise<ReceiptRecord>;
  cashSummary(): Promise<CashSummary>;

  // --- Admins --------------------------------------------------------------
  dashboard(): Promise<Dashboard>;
  defaulters(): Promise<UnitStatus[]>;
  receipts(): Promise<ReceiptRecord[]>;
  cancelReceipt(docId: string, reason: string): Promise<ReceiptRecord>;
  confirmPayment(paymentId: string): Promise<RecordResult>;
  rejectPayment(paymentId: string, reason: string): Promise<void>;
  decideLateFees(decisions: { unitId: string; month: Month; apply: boolean }[]): Promise<void>;
  waiveCharge(chargeId: string, reason: string): Promise<void>;
  confirmHandover(collectorId: string, amount: number): Promise<void>;
  /** Post a one-time charge (emergency repair, generator petrol) to the chosen units now. */
  createCollection(input: CreateCollectionInput): Promise<OneTimeCollection>;
  /** Stop a one-time collection: unpaid lines are waived, part-paid ones reduced to what was paid. */
  closeCollection(id: string, reason: string): Promise<{ waived: number; reduced: number }>;
  settings(): Promise<SettingsView>;
  saveSettings(input: { name: string; config: CollectConfig; applyToCurrentMonth: boolean }): Promise<void>;
  saveUnits(units: Unit[]): Promise<void>;
  exportCsv(): Promise<string>;
  verifyLedger(): Promise<LedgerCheck>;

  // --- Links (synchronous; depend on how the backend serves documents) -----
  receiptUrl(record: ReceiptRecord): string;
  /** Link for a WhatsApp reminder: short /s/{token} on the server, self-contained in the demo. */
  statementUrl(detail: UnitDetail): string;
}

export function newRequestId(): string {
  const r = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : null;
  return r ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
