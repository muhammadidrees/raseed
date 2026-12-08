/**
 * Raseed Collect — domain types shared by the UI, the local (browser) backend
 * and the future AWS backend. Nothing here is building-specific: "Flat" and
 * "Floor" are just words an organization picks (unitWord / groupWord).
 *
 * See docs/collect/DESIGN.md (§3 model, §14 locked receipts) and
 * docs/collect/API.md (the backend contract).
 */

export type Month = string; // "YYYY-MM"
export type ISODate = string;

// ---------------------------------------------------------------------------
// Configuration (set by admins in setup)
// ---------------------------------------------------------------------------

export type Category = { id: string; name: string };

export type ChargeRule =
  /** Same amount for every unit. */
  | { id: string; name: string; icon: string; kind: "fixed"; amount: number }
  /** Amount depends on the unit's category. */
  | { id: string; name: string; icon: string; kind: "by_category"; amounts: Record<string, number> }
  /** Amount × a count set per unit (cars, children…). */
  | { id: string; name: string; icon: string; kind: "per_count"; amount: number; countLabel: string };

/** automatic: added after the due day (admin can waive). approval: admin reviews a list each month. */
export type LateFeeMode = "automatic" | "approval";

export type LateFeeRule = {
  enabled: boolean;
  mode: LateFeeMode;
  amount: number;
  /** Paid in full on or before this day of the month = on time. */
  afterDay: number;
  name: string;
  icon: string;
};

/**
 * Who may record bank transfers:
 * - admins: only admins
 * - collectors_checked: collectors too, but the receipt is issued only after an admin checks the bank
 * - collectors: collectors too, receipt issued immediately
 */
export type BankPolicy = "admins" | "collectors_checked" | "collectors";

export type CollectConfig = {
  /** Word for a unit, e.g. "Flat", "Member", "Student". */
  unitWord: string;
  /** Word for a group of units, e.g. "Floor", "Round", "Class". */
  groupWord: string;
  currency: string;
  /** First month dues are charged. Older arrears come in as opening balances. */
  startMonth: Month;
  categories: Category[];
  charges: ChargeRule[];
  lateFee: LateFeeRule;
  bankPayments: BankPolicy;
};

export type Unit = {
  id: string;
  /** What the collector sees on the big button, e.g. "702". */
  label: string;
  /** Floor / round / class — the collector picks this first when there are several. */
  group?: string;
  categoryId?: string;
  /** Per-unit counts for `per_count` rules, keyed by rule id (e.g. cars). */
  counts: Record<string, number>;
  /** Payer's WhatsApp number, digits with country code, e.g. 923001234567. */
  phone?: string;
  residentName?: string;
  /** Arrears from before startMonth (the old notebook/Excel). */
  openingBalance?: number;
};

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export type Role = "owner" | "admin" | "collector";
export type Member = { id: string; name: string; role: Role };
export const isAdminRole = (r: Role) => r === "owner" || r === "admin";

// ---------------------------------------------------------------------------
// Ledger (append-only; corrections are new records)
// ---------------------------------------------------------------------------

export type ChargeKind = "monthly" | "late" | "opening";

export type Charge = {
  id: string;
  unitId: string;
  month: Month;
  kind: ChargeKind;
  /** Rule id, "late" or "opening" — used for CSV columns. */
  ruleId: string;
  /** Snapshot of the rule's name/icon/amount when posted: later rule changes never touch it. */
  name: string;
  icon: string;
  amount: number;
  postedAt: ISODate;
  waived?: { by: string; at: ISODate; reason: string };
};

export type PaymentMode = "cash" | "bank";
/** pending = collector bank transfer waiting for an admin to check the bank. */
export type PaymentStatus = "pending" | "issued" | "cancelled" | "rejected";

export type Payment = {
  id: string;
  unitId: string;
  amount: number;
  mode: PaymentMode;
  at: ISODate;
  /** Member id who recorded it. */
  by: string;
  status: PaymentStatus;
  docId?: string;
  /** Client-generated id so a retried request (bad signal) never creates two receipts. */
  requestId?: string;
  rejected?: { by: string; at: ISODate; reason: string };
};

export const LATE_FEE_RULE_ID = "late";
export const OPENING_RULE_ID = "opening";

export type LateFeeDecision = {
  unitId: string;
  month: Month;
  decision: "applied" | "skipped";
  by: string;
  at: ISODate;
};

export type Handover = {
  id: string;
  collectorId: string;
  amount: number;
  at: ISODate;
  confirmedBy: string;
};

// ---------------------------------------------------------------------------
// Locked documents (DESIGN.md §14)
// ---------------------------------------------------------------------------

/** Everything printed on a receipt, frozen at issue. Key order is fixed (see documents.ts). */
export type ReceiptSnapshot = {
  v: 1;
  kind: "receipt";
  template: "receipt-v1";
  org: string;
  no: string;
  issuedAt: ISODate;
  unitWord: string;
  unit: string;
  resident: string | null;
  amount: number;
  currency: string;
  mode: PaymentMode;
  lines: { m: Month; r: string; icon: string; name: string; amount: number }[];
  advance: number;
  balanceAfter: number;
  paidUpTo: Month | null;
  collectedBy: string;
};

export type LockedDocument = {
  id: string;
  no: number;
  kind: "receipt";
  unitId: string;
  paymentId: string;
  issuedAt: ISODate;
  issuedBy: string;
  /** Exact bytes that were hashed. Never changes. */
  snapshotText: string;
  contentHash: string;
  prevChainHash: string;
  chainHash: string;
};

export type DocumentEvent = {
  id: string;
  docId: string;
  type: "cancelled";
  at: ISODate;
  by: string;
  reason: string;
  /** Collector undo within the grace period, as opposed to an admin cancellation. */
  undo: boolean;
};

/** Whole organization as the local backend stores it. The AWS backend keeps the same data in tables. */
export type OrgData = {
  schema: 1;
  id: string;
  slug: string;
  name: string;
  config: CollectConfig;
  members: Member[];
  units: Unit[];
  charges: Charge[];
  payments: Payment[];
  documents: LockedDocument[];
  events: DocumentEvent[];
  lateFeeDecisions: LateFeeDecision[];
  handovers: Handover[];
  /** Last month whose monthly charges were posted, per unit. */
  postedThrough: Record<string, Month>;
  receiptCounter: number;
  chainHead: string;
  seq: number;
};
