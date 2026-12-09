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

/**
 * A detail the org records about every unit (DESIGN.md §15.2). Each becomes a
 * column on the Flats screen and can drive a charge's price.
 */
export type ChoiceOption = { id: string; name: string };
export type UnitField =
  /** Size: Big / Small · Block: A / B · Class: 1–10 */
  | { id: string; name: string; icon: string; type: "choice"; options: ChoiceOption[] }
  /** Parking slots · Cars · Area (sq ft) */
  | { id: string; name: string; icon: string; type: "number" }
  /** Generator connection · Van service */
  | { id: string; name: string; icon: string; type: "yesno" };
export type FieldType = UnitField["type"];
export type FieldValue = string | number | boolean;

/** How a charge is priced per unit — shared by monthly charges and one-time collections. */
export type Pricing =
  /** Same amount for every unit. */
  | { kind: "fixed"; amount: number }
  /** Amount set per option of a choice detail (0 = that option doesn't pay). */
  | { kind: "by_choice"; fieldId: string; amounts: Record<string, number> }
  /** amount × max(0, value − free) of a number detail; a yes/no detail counts as 1 or 0. */
  | { kind: "per_count"; fieldId: string; amount: number; free: number };

export type ChargeRule = { id: string; name: string; icon: string } & Pricing;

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
 * Who may record a non-cash method:
 * - admins: only admins
 * - check: collectors too, but the receipt is issued only after an admin checks the account
 * - yes: collectors too, receipt issued immediately
 */
export type MethodPolicy = "admins" | "check" | "yes";

/** The built-in cash method. Always on; the only method that adds to a collector's cash in hand. */
export const CASH_METHOD_ID = "cash";

export type PaymentMethod = {
  /** Stable id stored on payments ("cash", "bank", "jazzcash", or generated). */
  id: string;
  name: string;
  icon: string;
  enabled: boolean;
  /** Ignored for cash (collectors always take cash). */
  collectors: MethodPolicy;
};

export type CollectConfig = {
  /** Word for a unit, e.g. "Flat", "Member", "Student". */
  unitWord: string;
  /** Word for a group of units, e.g. "Floor", "Round", "Class". */
  groupWord: string;
  currency: string;
  /** First month dues are charged. Older arrears come in as opening balances. */
  startMonth: Month;
  /** Details recorded per unit (§15.2). */
  fields: UnitField[];
  charges: ChargeRule[];
  lateFee: LateFeeRule;
  /** Cash first, then the other methods in the order shown to collectors. */
  methods: PaymentMethod[];
  /** Collectors may untick due lines; the payment then settles only the ticked ones (§15.4). */
  chooseLines: boolean;
};

export type Unit = {
  id: string;
  /** What the collector sees on the big button, e.g. "702". */
  label: string;
  /** Floor / round / class — the collector picks this first when there are several. */
  group?: string;
  /** Detail values keyed by field id: option id (choice), number, or boolean (yes/no). */
  values: Record<string, FieldValue>;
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

/** one_time = a one-time collection (DESIGN.md §15.6), posted once when the admin creates it. */
export type ChargeKind = "monthly" | "late" | "opening" | "one_time";

export type Charge = {
  id: string;
  unitId: string;
  month: Month;
  kind: ChargeKind;
  /** Rule id, "late", "opening" or the one-time collection's id — used for CSV columns. */
  ruleId: string;
  /** Snapshot of the rule's name/icon/amount when posted: later rule changes never touch it. */
  name: string;
  icon: string;
  amount: number;
  postedAt: ISODate;
  waived?: { by: string; at: ISODate; reason: string };
  /**
   * Lowered after posting, keeping the same id so earmarks still match: a
   * one-time collection stopped after part was paid keeps what was paid as the
   * unit's share. `amount` stays the original.
   */
  reduced?: { to: number; by: string; at: ISODate; reason: string };
};

/** A payment method id ("cash", "bank", "jazzcash", …). */
export type PaymentMode = string;
/** pending = collector's non-cash payment waiting for an admin to check the account. */
export type PaymentStatus = "pending" | "issued" | "cancelled" | "rejected";

export type Payment = {
  id: string;
  unitId: string;
  amount: number;
  /** Payment method id. */
  mode: PaymentMode;
  at: ISODate;
  /** Member id who recorded it. */
  by: string;
  status: PaymentStatus;
  /** Earmarked charges (§15.4): settled first; any extra goes oldest-first. Absent = oldest-first. */
  chargeIds?: string[];
  docId?: string;
  /** Client-generated id so a retried request (bad signal) never creates two receipts. */
  requestId?: string;
  rejected?: { by: string; at: ISODate; reason: string };
};

/**
 * A one-time collection (DESIGN.md §15.6): emergency repair, generator petrol,
 * a gift fund. Posted ONCE, under the month it was created, to the units
 * charged at that moment; it never repeats and never triggers a late fee.
 * Can't be edited after posting — stop it instead (unpaid lines are waived).
 */
export type OneTimeCollection = {
  id: string;
  name: string;
  icon: string;
  /** Why the money is needed — shown to admins and in the WhatsApp announcement. */
  note?: string;
  month: Month;
  pricing: Pricing;
  /** Units charged. Absent = every unit at the time it was created. */
  unitIds?: string[];
  createdBy: string;
  createdAt: ISODate;
  /** Client-generated id so a retried request never charges everyone twice. */
  requestId?: string;
  closed?: { by: string; at: ISODate; reason: string };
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

/**
 * Everything printed on a receipt, frozen at issue. Key order is fixed (see documents.ts).
 * v1: `mode` is "cash" | "bank". v2 adds `method`, the method's name as it was at issue.
 */
export type ReceiptSnapshot = {
  v: 1 | 2;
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
  method?: string;
  lines: { m: Month; r: string; icon: string; name: string; amount: number }[];
  advance: number;
  balanceAfter: number;
  paidUpTo: Month | null;
  collectedBy: string;
};

export type LockedDocument = {
  id: string;
  /** Unguessable id for the short public link /r/{token}. Absent on receipts issued before links existed. */
  token?: string;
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
/** Name printed for a payment method on a receipt — frozen in v2, derived for v1. */
export function receiptMethodName(s: Pick<ReceiptSnapshot, "mode" | "method">): string {
  if (s.method) return s.method;
  return s.mode === CASH_METHOD_ID ? "Cash" : s.mode === "bank" ? "Bank transfer" : s.mode;
}

export const ORG_SCHEMA = 2;

export type OrgData = {
  /** 1 = categories/counts/bankPayments (converted on read by migrateOrgData); 2 = fields/methods. */
  schema: 2;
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
  /** One-time collections, oldest first (absent in data saved before they existed). */
  collections: OneTimeCollection[];
  /** Last month whose monthly charges were posted, per unit. */
  postedThrough: Record<string, Month>;
  receiptCounter: number;
  chainHead: string;
  seq: number;
};
