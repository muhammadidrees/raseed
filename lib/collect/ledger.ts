/**
 * Raseed Collect — ledger engine.
 *
 * Pure TypeScript over an `OrgData` value: no storage, no React, no network.
 * The local (browser) backend runs it today; the AWS backend implements the
 * same rules in SQL functions. Functions that change data MUTATE the `org`
 * they are given — callers pass a private copy and persist it afterwards.
 *
 * Model (DESIGN.md §3):
 * - Monthly charges are POSTED once per unit per month using the rules in
 *   force at that moment. Later rule changes never rewrite posted months.
 * - Late fees are posted (automatic mode) or proposed for review (approval
 *   mode) after the due day, if the unit hadn't paid everything owed by then.
 * - Payments settle the oldest charges first, except earmarked payments
 *   (the collector ticked specific lines), which settle those lines first
 *   (DESIGN.md §15.4). Overpayment becomes advance.
 * - What a unit is charged comes from data: the org's details (fields) and
 *   three pricing kinds (§15.2). Payment methods and who may use them are
 *   data too.
 * - One-time collections (emergency repair, generator petrol) are posted once,
 *   under the month they were created, priced like monthly charges; they never
 *   repeat and never trigger a late fee (§15.6).
 * - Every issued payment gets a locked, hashed, chained receipt document.
 *   Nothing is deleted: cancelling adds an event, waiving marks a charge.
 */

import {
  GENESIS_HASH,
  chainHash,
  contentHash,
  newToken,
  receiptNoLabel,
  receiptSnapshotText,
  type StatementSnapshot,
} from "./documents";
import {
  CASH_METHOD_ID,
  LATE_FEE_RULE_ID,
  OPENING_RULE_ID,
  ORG_SCHEMA,
  isAdminRole,
  receiptMethodName,
  type Charge,
  type ChargeKind,
  type ChargeRule,
  type ChoiceOption,
  type CollectConfig,
  type FieldValue,
  type ISODate,
  type LockedDocument,
  type Member,
  type MethodPolicy,
  type Month,
  type OneTimeCollection,
  type OrgData,
  type Payment,
  type PaymentMethod,
  type PaymentMode,
  type Pricing,
  type ReceiptSnapshot,
  type Unit,
  type UnitField,
} from "./types";

export const UNDO_MINUTES = 5;
export const SYSTEM = "system";

export type ErrorCode = "forbidden" | "not_found" | "invalid" | "too_late";
export class CollectError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CollectError";
  }
}
const fail = (code: ErrorCode, msg: string): never => {
  throw new CollectError(code, msg);
};

// ---------------------------------------------------------------------------
// Months & money
// ---------------------------------------------------------------------------

export function monthOf(d: Date): Month {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function addMonths(m: Month, n: number): Month {
  const [y, mo] = m.split("-").map(Number);
  return monthOf(new Date(y, mo - 1 + n, 1));
}

export function monthsBetween(from: Month, to: Month): Month[] {
  const out: Month[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

export function monthLabel(m: Month, style: "short" | "long" = "short"): string {
  const [y, mo] = m.split("-").map(Number);
  return new Date(y, mo - 1, 1).toLocaleString("en-GB", {
    month: style === "short" ? "short" : "long",
    year: "numeric",
  });
}

/** Last moment a month's dues count as on time. */
export function dueDeadline(m: Month, afterDay: number): Date {
  const [y, mo] = m.split("-").map(Number);
  const lastDay = new Date(y, mo, 0).getDate();
  return new Date(y, mo - 1, Math.min(afterDay, lastDay), 23, 59, 59, 999);
}

export function formatMoney(n: number, currency = "Rs"): string {
  const sign = n < 0 ? "−" : "";
  return `${sign}${currency} ${Math.round(Math.abs(n)).toLocaleString("en-PK")}`;
}

export const formatAmount = (n: number) => Math.round(n).toLocaleString("en-PK");

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

/** Cash plus the methods most Pakistani orgs see; admins switch them on/off and can add more. */
export function defaultMethods(): PaymentMethod[] {
  return [
    { id: CASH_METHOD_ID, name: "Cash", icon: "💵", enabled: true, collectors: "yes" },
    { id: "bank", name: "Bank transfer", icon: "🏦", enabled: true, collectors: "admins" },
    { id: "jazzcash", name: "JazzCash", icon: "📱", enabled: false, collectors: "check" },
    { id: "easypaisa", name: "Easypaisa", icon: "📲", enabled: false, collectors: "check" },
  ];
}

export function defaultCollectConfig(today = new Date()): CollectConfig {
  return {
    unitWord: "Flat",
    groupWord: "Floor",
    currency: "Rs",
    startMonth: monthOf(today),
    fields: [],
    charges: [],
    lateFee: { enabled: false, mode: "automatic", amount: 0, afterDay: 10, name: "Late fee", icon: "⏰" },
    methods: defaultMethods(),
    chooseLines: false,
  };
}

const str = (v: unknown, d: string) => (typeof v === "string" && v.trim() ? v : d);
const num = (v: unknown, d: number) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : d;
};
const rec = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const amountsOf = (v: unknown) => {
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(rec(v))) out[k] = num(x, 0);
  return out;
};

/** Field id used when converting the old single `categories` list (schema 1). */
export const LEGACY_CATEGORY_FIELD = "category";

function parseOptions(v: unknown): ChoiceOption[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  return v.flatMap((o) => {
    const x = rec(o);
    if (typeof x.id !== "string" || seen.has(x.id)) return [];
    seen.add(x.id);
    return [{ id: x.id, name: str(x.name, x.id) }];
  });
}

function parseFields(v: unknown): UnitField[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  return v.flatMap((f): UnitField[] => {
    const x = rec(f);
    if (typeof x.id !== "string" || !x.id || seen.has(x.id)) return [];
    seen.add(x.id);
    const base = { id: x.id, name: str(x.name, "Detail"), icon: str(x.icon, "📝") };
    if (x.type === "choice") return [{ ...base, type: "choice", options: parseOptions(x.options) }];
    if (x.type === "number") return [{ ...base, type: "number" }];
    if (x.type === "yesno") return [{ ...base, type: "yesno" }];
    return [];
  });
}

const POLICIES: MethodPolicy[] = ["admins", "check", "yes"];

function parseMethods(v: unknown, legacyBank: unknown): PaymentMethod[] {
  const defaults = defaultMethods();
  let list: PaymentMethod[];
  if (Array.isArray(v)) {
    const seen = new Set<string>();
    list = v.flatMap((m): PaymentMethod[] => {
      const x = rec(m);
      if (typeof x.id !== "string" || !x.id || seen.has(x.id)) return [];
      seen.add(x.id);
      const collectors = POLICIES.includes(x.collectors as MethodPolicy) ? (x.collectors as MethodPolicy) : "admins";
      return [{ id: x.id, name: str(x.name, x.id), icon: str(x.icon, "💳"), enabled: Boolean(x.enabled), collectors }];
    });
  } else {
    // Schema 1: one `bankPayments` policy for the only non-cash method.
    const bankPolicy: MethodPolicy =
      legacyBank === "collectors" ? "yes" : legacyBank === "collectors_checked" ? "check" : "admins";
    list = defaults.map((m) => (m.id === "bank" ? { ...m, collectors: bankPolicy } : m));
  }
  // Cash is always first, always on, always allowed for collectors.
  const cash = list.find((m) => m.id === CASH_METHOD_ID) ?? defaults[0];
  return [
    { ...cash, enabled: true, collectors: "yes" },
    ...list.filter((m) => m.id !== CASH_METHOD_ID),
  ];
}

/**
 * Safely parse config from storage/JSON into a fully-defaulted config.
 * Also converts the schema-1 shape (categories + by_category + per_count with
 * its own count + bankPayments) so stored orgs keep working (DESIGN.md §15.5).
 */
export function parseCollectConfig(raw: unknown, today = new Date()): CollectConfig {
  const d = defaultCollectConfig(today);
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  const legacy = !Array.isArray(o.fields);
  const fields = parseFields(o.fields);
  const legacyFields: UnitField[] = [];

  const charges: ChargeRule[] = Array.isArray(o.charges)
    ? o.charges.flatMap((c): ChargeRule[] => {
        const x = rec(c);
        if (typeof x.id !== "string" || x.id === LATE_FEE_RULE_ID || x.id === OPENING_RULE_ID) return [];
        const base = { id: x.id, name: str(x.name, "Charge"), icon: str(x.icon, "💰") };
        if (x.kind === "fixed") return [{ ...base, kind: "fixed", amount: num(x.amount, 0) }];
        if (x.kind === "by_choice")
          return [{ ...base, kind: "by_choice", fieldId: str(x.fieldId, ""), amounts: amountsOf(x.amounts) }];
        if (x.kind === "by_category")
          return [{ ...base, kind: "by_choice", fieldId: LEGACY_CATEGORY_FIELD, amounts: amountsOf(x.amounts) }];
        if (x.kind === "per_count") {
          let fieldId = typeof x.fieldId === "string" ? x.fieldId : "";
          if (!fieldId && legacy) {
            // Schema 1: the count lived on the rule itself → give it its own number detail.
            fieldId = x.id;
            legacyFields.push({ id: x.id, name: str(x.countLabel, "Count"), icon: base.icon, type: "number" });
          }
          return [{ ...base, kind: "per_count", fieldId, amount: num(x.amount, 0), free: Math.round(num(x.free, 0)) }];
        }
        return [];
      })
    : [];

  if (legacy) {
    const categories = parseOptions(o.categories);
    if (categories.length || charges.some((c) => c.kind === "by_choice" && c.fieldId === LEGACY_CATEGORY_FIELD))
      fields.push({ id: LEGACY_CATEGORY_FIELD, name: "Category", icon: "🏷️", type: "choice", options: categories });
    fields.push(...legacyFields);
  }

  const lf = rec(o.lateFee);
  return {
    unitWord: str(o.unitWord, d.unitWord),
    groupWord: str(o.groupWord, d.groupWord),
    currency: str(o.currency, d.currency),
    startMonth: typeof o.startMonth === "string" && /^\d{4}-\d{2}$/.test(o.startMonth) ? o.startMonth : d.startMonth,
    fields,
    charges,
    lateFee: {
      enabled: Boolean(lf.enabled),
      mode: lf.mode === "approval" ? "approval" : "automatic",
      amount: num(lf.amount, 0),
      afterDay: Math.min(28, Math.max(1, Math.round(num(lf.afterDay, 10)))),
      name: str(lf.name, d.lateFee.name),
      icon: str(lf.icon, d.lateFee.icon),
    },
    methods: parseMethods(o.methods, o.bankPayments),
    chooseLines: Boolean(o.chooseLines),
  };
}

/**
 * Bring stored org data to the current schema. Schema 1 units kept
 * `categoryId` and `counts` (keyed by rule id); both become detail values.
 * Payment modes "cash" / "bank" are already valid method ids. Returns null
 * for data this code doesn't understand.
 */
export function migrateOrgData(raw: unknown, now = new Date()): OrgData | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const collections = Array.isArray(o.collections) ? (o.collections as OneTimeCollection[]) : [];
  if (o.schema === ORG_SCHEMA) return { ...(raw as OrgData), collections };
  if (o.schema !== 1) return null;
  const units = (Array.isArray(o.units) ? o.units : []).map((u) => {
    const { categoryId, counts, ...rest } = rec(u);
    const values: Record<string, FieldValue> = {};
    if (typeof categoryId === "string" && categoryId) values[LEGACY_CATEGORY_FIELD] = categoryId;
    for (const [k, v] of Object.entries(rec(counts))) values[k] = num(v, 0);
    return { ...rest, values } as Unit;
  });
  return { ...(raw as OrgData), schema: ORG_SCHEMA, config: parseCollectConfig(o.config, now), units, collections };
}

/** A unit's value for a detail as a count: numbers as-is, yes = 1, anything else 0. */
export function countValue(v: FieldValue | undefined): number {
  if (typeof v === "boolean") return v ? 1 : 0;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
}

/** Methods a member may pick on the collector screen, cash first. */
export function methodsFor(config: CollectConfig, role: Member["role"]): PaymentMethod[] {
  return config.methods.filter(
    (m) => m.enabled && (m.id === CASH_METHOD_ID || isAdminRole(role) || m.collectors !== "admins"),
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function nextId(org: OrgData, prefix: string): string {
  org.seq += 1;
  return `${prefix}${org.seq.toString(36)}`;
}

function getUnit(org: OrgData, unitId: string): Unit {
  return org.units.find((u) => u.id === unitId) ?? fail("not_found", "Unknown unit");
}

export function memberName(org: OrgData, id: string): string {
  if (id === SYSTEM) return "Raseed";
  return org.members.find((m) => m.id === id)?.name ?? "—";
}

function requireAdmin(actor: Member) {
  if (!isAdminRole(actor.role)) fail("forbidden", "Only admins can do this");
}

/** What one charge (or one-time collection) costs a unit (DESIGN.md §15.2). */
export function ruleAmount(rule: Pricing, unit: Unit): number {
  const values = unit.values ?? {};
  switch (rule.kind) {
    case "fixed":
      return rule.amount;
    case "by_choice": {
      const v = values[rule.fieldId];
      return typeof v === "string" ? (rule.amounts[v] ?? 0) : 0;
    }
    case "per_count":
      return rule.amount * Math.max(0, countValue(values[rule.fieldId]) - rule.free);
  }
}

/** The monthly lines the current rules would charge a unit. */
export function monthlyLines(unit: Unit, c: CollectConfig) {
  return c.charges.flatMap((r) => {
    const amount = ruleAmount(r, unit);
    return amount > 0 ? [{ ruleId: r.id, name: r.name, icon: r.icon, amount }] : [];
  });
}

function pushCharge(
  org: OrgData,
  unitId: string,
  month: Month,
  kind: ChargeKind,
  line: { ruleId: string; name: string; icon: string; amount: number },
  at: Date,
) {
  org.charges.push({ id: nextId(org, "c"), unitId, month, kind, ...line, postedAt: at.toISOString() });
}

/** Order within a month for oldest-first settling: regular dues before one-time collections. */
const KIND_RANK: Record<ChargeKind, number> = { opening: 0, monthly: 1, late: 2, one_time: 3 };

/** Charges still in force for a unit (not waived), oldest first. */
export function activeCharges(org: OrgData, unitId: string): Charge[] {
  return org.charges
    .filter((c) => c.unitId === unitId && !c.waived)
    .sort((a, b) => a.month.localeCompare(b.month) || KIND_RANK[a.kind] - KIND_RANK[b.kind]);
}

function issuedPayments(org: OrgData, unitId: string, exclude?: string): Payment[] {
  return org.payments
    .filter((p) => p.unitId === unitId && p.status === "issued" && p.id !== exclude)
    .sort((a, b) => a.at.localeCompare(b.at));
}

const sum = (xs: { amount: number }[]) => xs.reduce((a, x) => a + x.amount, 0);

/** What a charge asks for now: its posted amount, or less if it was reduced. */
export const chargeAmount = (c: Charge) => c.reduced?.to ?? c.amount;

const toLines = (charges: Charge[]): DueLine[] =>
  charges.map((c) => ({ chargeId: c.id, month: c.month, kind: c.kind, ruleId: c.ruleId, name: c.name, icon: c.icon, amount: chargeAmount(c) }));

// ---------------------------------------------------------------------------
// Posting (lazy and idempotent — runs whenever the org is opened)
// ---------------------------------------------------------------------------

/** Post monthly charges for every month not yet posted, up to `now`'s month. */
export function postMonthlyCharges(org: OrgData, now: Date) {
  const cur = monthOf(now);
  for (const unit of org.units) {
    const last = org.postedThrough[unit.id];
    let from = last ? addMonths(last, 1) : org.config.startMonth;
    if (from < org.config.startMonth) from = org.config.startMonth;
    if (from > cur) continue;
    for (const m of monthsBetween(from, cur)) {
      for (const line of monthlyLines(unit, org.config)) pushCharge(org, unit.id, m, "monthly", line, now);
    }
    org.postedThrough[unit.id] = cur;
  }
}

/**
 * Re-price this month for units that haven't paid anything towards it yet.
 * Used when an admin changes amounts and chooses "apply from this month".
 */
export function repriceMonth(org: OrgData, month: Month, now: Date): number {
  let changed = 0;
  for (const unit of org.units) {
    if (!org.postedThrough[unit.id] || org.postedThrough[unit.id] < month) continue;
    const s = unitStatus(org, unit.id, now);
    const thisMonth = org.charges.filter((c) => c.unitId === unit.id && c.month === month && c.kind === "monthly" && !c.waived);
    const fresh = monthlyLines(unit, org.config);
    const key = (xs: { ruleId: string; amount: number }[]) => JSON.stringify(xs.map((x) => [x.ruleId, x.amount]));
    if (key(thisMonth) === key(fresh)) continue; // nothing changed for this unit
    const dueThisMonth = s.due.filter((d) => d.month === month && d.kind === "monthly");
    if (sum(dueThisMonth) !== sum(thisMonth)) continue; // something already paid towards it
    for (const c of thisMonth) c.waived = { by: SYSTEM, at: now.toISOString(), reason: "Rules changed" };
    for (const line of fresh) pushCharge(org, unit.id, month, "monthly", line, now);
    changed++;
  }
  return changed;
}

/** Old arrears from before the start month. Changing it replaces (never deletes) the old entry. */
export function setOpeningBalance(org: OrgData, unitId: string, amount: number, by: string, now: Date) {
  const existing = org.charges.find((c) => c.unitId === unitId && c.kind === "opening" && !c.waived);
  if ((existing?.amount ?? 0) === amount) return;
  if (existing) existing.waived = { by, at: now.toISOString(), reason: "Opening balance changed" };
  if (amount > 0)
    pushCharge(
      org,
      unitId,
      addMonths(org.config.startMonth, -1),
      "opening",
      { ruleId: OPENING_RULE_ID, name: "Old dues", icon: "📒", amount },
      now,
    );
}

// ---------------------------------------------------------------------------
// Late fees
// ---------------------------------------------------------------------------

export type LateFeeCandidate = { unitId: string; month: Month; amount: number; owedAtDeadline: number };

/**
 * Units that weren't fully paid by a month's due day and have no decision yet.
 * "Paid" means the regular dues of that month and earlier were settled by
 * payments made up to the due day (earmarks respected); one-time collections
 * never make a month late. With `apply`, posts them (automatic mode).
 */
function scanLateFees(org: OrgData, now: Date, apply: boolean): LateFeeCandidate[] {
  const lf = org.config.lateFee;
  if (!lf.enabled || lf.amount <= 0) return [];
  const out: LateFeeCandidate[] = [];
  const decided = new Set(org.lateFeeDecisions.map((d) => `${d.unitId}|${d.month}`));
  for (const unit of org.units) {
    const pays = issuedPayments(org, unit.id);
    const months = [...new Set(activeCharges(org, unit.id).filter((c) => c.kind === "monthly").map((c) => c.month))].sort();
    for (const m of months) {
      const deadline = dueDeadline(m, lf.afterDay);
      if (deadline >= now || decided.has(`${unit.id}|${m}`)) continue;
      // Re-read each time: a late fee just posted for an earlier month is owed too.
      const lines = toLines(activeCharges(org, unit.id).filter((c) => c.month <= m));
      const { remaining } = settle(
        lines,
        pays.filter((p) => new Date(p.at) <= deadline),
      );
      const owed = sum(remaining.filter((l) => l.kind !== "one_time"));
      if (owed <= 0) continue;
      out.push({ unitId: unit.id, month: m, amount: lf.amount, owedAtDeadline: owed });
      if (apply) {
        pushCharge(org, unit.id, m, "late", { ruleId: LATE_FEE_RULE_ID, name: lf.name, icon: lf.icon, amount: lf.amount }, now);
        org.lateFeeDecisions.push({ unitId: unit.id, month: m, decision: "applied", by: SYSTEM, at: now.toISOString() });
      }
    }
  }
  return out;
}

export const lateFeeCandidates = (org: OrgData, now: Date) =>
  org.config.lateFee.mode === "approval" ? scanLateFees(org, now, false) : [];

export function applyAutomaticLateFees(org: OrgData, now: Date) {
  if (org.config.lateFee.mode === "automatic") scanLateFees(org, now, true);
}

export function decideLateFee(org: OrgData, actor: Member, unitId: string, month: Month, apply: boolean, now: Date) {
  requireAdmin(actor);
  getUnit(org, unitId);
  if (org.lateFeeDecisions.some((d) => d.unitId === unitId && d.month === month)) return;
  const lf = org.config.lateFee;
  if (apply)
    pushCharge(org, unitId, month, "late", { ruleId: LATE_FEE_RULE_ID, name: lf.name, icon: lf.icon, amount: lf.amount }, now);
  org.lateFeeDecisions.push({ unitId, month, decision: apply ? "applied" : "skipped", by: actor.id, at: now.toISOString() });
}

/** Run on every open: post this month's charges and any automatic late fees. Idempotent. */
export function bringUpToDate(org: OrgData, now: Date) {
  postMonthlyCharges(org, now);
  applyAutomaticLateFees(org, now);
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export type DueLine = {
  chargeId: string;
  month: Month;
  kind: ChargeKind;
  ruleId: string;
  name: string;
  icon: string;
  amount: number;
};

export function allocate(lines: DueLine[], amount: number) {
  const covered: DueLine[] = [];
  const remaining: DueLine[] = [];
  let left = amount;
  for (const l of lines) {
    if (left <= 0) {
      remaining.push({ ...l });
      continue;
    }
    const take = Math.min(left, l.amount);
    covered.push({ ...l, amount: take });
    if (take < l.amount) remaining.push({ ...l, amount: l.amount - take });
    left -= take;
  }
  return { covered, remaining, leftover: left };
}

/**
 * Settle a unit's lines with its issued payments (DESIGN.md §15.4):
 * earmarked payments go to their own lines first; their excess and every
 * other payment then settle the oldest lines first. Computed, never stored,
 * so a waived earmarked line simply returns its money to the pool.
 */
function settle(lines: DueLine[], payments: Payment[]) {
  const open = lines.map((l) => ({ ...l }));
  let pool = 0;
  for (const p of payments) {
    if (!p.chargeIds?.length) {
      pool += p.amount;
      continue;
    }
    const ids = new Set(p.chargeIds);
    let left = p.amount;
    for (const l of open) {
      if (left <= 0) break;
      if (!ids.has(l.chargeId) || l.amount <= 0) continue;
      const take = Math.min(left, l.amount);
      l.amount -= take;
      left -= take;
    }
    pool += left;
  }
  return allocate(
    open.filter((l) => l.amount > 0),
    pool,
  );
}

/** What a new payment covers: its earmarked lines first, then oldest first, then advance. */
export function coverFor(due: DueLine[], amount: number, chargeIds?: string[]) {
  if (!chargeIds?.length) return allocate(due, amount);
  const ids = new Set(chargeIds);
  const first = allocate(
    due.filter((l) => ids.has(l.chargeId)),
    amount,
  );
  const rest = allocate(
    due.filter((l) => !ids.has(l.chargeId)),
    first.leftover,
  );
  return { covered: [...first.covered, ...rest.covered], remaining: rest.remaining, leftover: rest.leftover };
}

export type UnitStatus = {
  unit: Unit;
  /** Unpaid lines, oldest first. */
  due: DueLine[];
  totalDue: number;
  advance: number;
  /** State of the current month: none = nothing charged this month. */
  current: "paid" | "partial" | "unpaid" | "none";
  /** Earlier months (or old dues) with something still unpaid. */
  olderMonthsDue: number;
  paidUpTo: Month | null;
  /** Bank transfers waiting for an admin to check. */
  pendingAmount: number;
};

export function unitStatus(org: OrgData, unitId: string, now: Date, excludePaymentId?: string): UnitStatus {
  const unit = getUnit(org, unitId);
  const lines = toLines(activeCharges(org, unitId));
  const { remaining, leftover } = settle(lines, issuedPayments(org, unitId, excludePaymentId));
  const cur = monthOf(now);
  const curCharged = sum(lines.filter((l) => l.month === cur));
  const curDue = sum(remaining.filter((l) => l.month === cur));

  // "Paid up to" follows the regular dues; an unpaid one-time collection shows in the total instead.
  const regular = (l: DueLine) => l.kind !== "opening" && l.kind !== "one_time";
  const remainingMonths = new Set(remaining.filter(regular).map((l) => l.month));
  let paidUpTo: Month | null = null;
  if (!remaining.some((l) => l.kind === "opening")) {
    for (const m of [...new Set(lines.filter(regular).map((l) => l.month))].sort()) {
      if (remainingMonths.has(m)) break;
      paidUpTo = m;
    }
  }

  return {
    unit,
    due: remaining,
    totalDue: sum(remaining),
    advance: leftover,
    current: curCharged === 0 ? "none" : curDue === 0 ? "paid" : curDue < curCharged ? "partial" : "unpaid",
    olderMonthsDue: new Set(remaining.filter((l) => l.month < cur).map((l) => l.month)).size,
    paidUpTo,
    pendingAmount: sum(org.payments.filter((p) => p.unitId === unitId && p.status === "pending")),
  };
}

export const allStatuses = (org: OrgData, now: Date) => org.units.map((u) => unitStatus(org, u.id, now));

// ---------------------------------------------------------------------------
// Payments & receipts
// ---------------------------------------------------------------------------

export type RecordInput = {
  unitId: string;
  amount: number;
  /** Payment method id. */
  mode: PaymentMode;
  /** Earmark: only these due lines (ticked by the collector). Omit = oldest first. */
  chargeIds?: string[];
  requestId?: string;
};

export function recordPayment(org: OrgData, actor: Member, input: RecordInput, now: Date): Payment {
  if (input.requestId) {
    const dup = org.payments.find((p) => p.requestId === input.requestId);
    if (dup) return dup; // retried request — never two receipts
  }
  getUnit(org, input.unitId);
  const amount = Math.round(input.amount);
  if (!(amount > 0)) fail("invalid", "Amount must be more than zero");
  const isCollector = actor.role === "collector";

  const method = org.config.methods.find((m) => m.id === input.mode);
  if (!method || !method.enabled) fail("invalid", "This payment method isn't accepted");
  const isCash = method!.id === CASH_METHOD_ID;
  if (!isCash && isCollector && method!.collectors === "admins")
    fail("forbidden", `Only admins can record ${method!.name} payments`);

  let chargeIds: string[] | undefined;
  if (input.chargeIds?.length) {
    if (isCollector && !org.config.chooseLines) fail("forbidden", "Collectors can't choose what is paid here");
    const due = new Set(unitStatus(org, input.unitId, now).due.map((l) => l.chargeId));
    chargeIds = [...new Set(input.chargeIds)];
    if (chargeIds.some((id) => !due.has(id))) fail("invalid", "Some of those charges are already paid — refresh and try again");
  }

  const payment: Payment = {
    id: nextId(org, "p"),
    unitId: input.unitId,
    amount,
    mode: method!.id,
    at: now.toISOString(),
    by: actor.id,
    status: "pending",
    ...(chargeIds ? { chargeIds } : {}),
    requestId: input.requestId,
  };
  org.payments.push(payment);
  const needsCheck = !isCash && isCollector && method!.collectors === "check";
  if (!needsCheck) issueReceipt(org, payment, actor.id, now);
  return payment;
}

function issueReceipt(org: OrgData, payment: Payment, issuedBy: string, now: Date): LockedDocument {
  const unit = getUnit(org, payment.unitId);
  const before = unitStatus(org, unit.id, now, payment.id);
  const { covered, leftover } = coverFor(before.due, payment.amount, payment.chargeIds);
  payment.status = "issued";
  const after = unitStatus(org, unit.id, now);
  const method = org.config.methods.find((m) => m.id === payment.mode);

  org.receiptCounter += 1;
  const no = org.receiptCounter;
  const snapshot: ReceiptSnapshot = {
    v: 2,
    kind: "receipt",
    template: "receipt-v1",
    org: org.name,
    no: receiptNoLabel(no),
    issuedAt: payment.at,
    unitWord: org.config.unitWord,
    unit: unit.label,
    resident: unit.residentName?.trim() || null,
    amount: payment.amount,
    currency: org.config.currency,
    mode: payment.mode,
    method: method?.name ?? receiptMethodName({ mode: payment.mode }),
    lines: covered.map((l) => ({ m: l.month, r: l.ruleId, icon: l.icon, name: l.name, amount: l.amount })),
    advance: leftover,
    balanceAfter: before.totalDue - before.advance - payment.amount,
    paidUpTo: after.paidUpTo,
    collectedBy: memberName(org, payment.by),
  };
  const snapshotText = receiptSnapshotText(snapshot);
  const hash = contentHash(snapshotText);
  const prev = org.chainHead || GENESIS_HASH;
  const doc: LockedDocument = {
    id: nextId(org, "d"),
    token: newToken(),
    no,
    kind: "receipt",
    unitId: unit.id,
    paymentId: payment.id,
    issuedAt: now.toISOString(),
    issuedBy,
    snapshotText,
    contentHash: hash,
    prevChainHash: prev,
    chainHash: chainHash(prev, hash),
  };
  org.chainHead = doc.chainHash;
  org.documents.push(doc);
  payment.docId = doc.id;
  return doc;
}

export function cancelReceipt(
  org: OrgData,
  actor: Member,
  docId: string,
  opts: { reason?: string; undo?: boolean },
  now: Date,
) {
  const doc = org.documents.find((d) => d.id === docId) ?? fail("not_found", "Unknown receipt");
  if (org.events.some((e) => e.docId === docId && e.type === "cancelled")) fail("invalid", "Already cancelled");
  const payment = org.payments.find((p) => p.id === doc.paymentId)!;
  let reason = opts.reason?.trim() ?? "";
  if (opts.undo) {
    if (payment.by !== actor.id && !isAdminRole(actor.role)) fail("forbidden", "Not your receipt");
    if (now.getTime() - new Date(doc.issuedAt).getTime() > UNDO_MINUTES * 60_000)
      fail("too_late", `Undo is only possible for ${UNDO_MINUTES} minutes. Ask an admin to cancel it.`);
    reason ||= "Undone by collector (mistake)";
  } else {
    requireAdmin(actor);
    if (!reason) fail("invalid", "A reason is required to cancel a receipt");
  }
  org.events.push({ id: nextId(org, "e"), docId, type: "cancelled", at: now.toISOString(), by: actor.id, reason, undo: Boolean(opts.undo) });
  payment.status = "cancelled";
}

export function confirmPendingPayment(org: OrgData, actor: Member, paymentId: string, now: Date) {
  requireAdmin(actor);
  const p = org.payments.find((x) => x.id === paymentId) ?? fail("not_found", "Unknown payment");
  if (p.status !== "pending") fail("invalid", "Not waiting for a check");
  issueReceipt(org, p, actor.id, now);
}

export function rejectPendingPayment(org: OrgData, actor: Member, paymentId: string, reason: string, now: Date) {
  requireAdmin(actor);
  const p = org.payments.find((x) => x.id === paymentId) ?? fail("not_found", "Unknown payment");
  if (p.status !== "pending") fail("invalid", "Not waiting for a check");
  if (!reason.trim()) fail("invalid", "A reason is required");
  p.status = "rejected";
  p.rejected = { by: actor.id, at: now.toISOString(), reason: reason.trim() };
}

export function waiveCharge(org: OrgData, actor: Member, chargeId: string, reason: string, now: Date) {
  requireAdmin(actor);
  const c = org.charges.find((x) => x.id === chargeId) ?? fail("not_found", "Unknown charge");
  if (c.waived) return;
  if (!reason.trim()) fail("invalid", "A reason is required");
  c.waived = { by: actor.id, at: now.toISOString(), reason: reason.trim() };
}

export type ReceiptRecord = {
  doc: LockedDocument;
  snapshot: ReceiptSnapshot;
  cancelled: { at: string; reason: string; by: string; undo: boolean } | null;
  /** Member who recorded the payment. */
  recordedBy: string;
};

export function receiptRecord(org: OrgData, doc: LockedDocument): ReceiptRecord {
  const ev = org.events.find((e) => e.docId === doc.id && e.type === "cancelled");
  const payment = org.payments.find((p) => p.id === doc.paymentId);
  return {
    doc,
    snapshot: JSON.parse(doc.snapshotText) as ReceiptSnapshot,
    cancelled: ev ? { at: ev.at, reason: ev.reason, by: memberName(org, ev.by), undo: ev.undo } : null,
    recordedBy: payment?.by ?? "",
  };
}

/** Re-hash every document and walk the chain. Returns the first problem, or null. */
export function verifyChain(org: OrgData): string | null {
  let prev = GENESIS_HASH;
  for (const d of [...org.documents].sort((a, b) => a.no - b.no)) {
    if (contentHash(d.snapshotText) !== d.contentHash) return `${receiptNoLabel(d.no)}: content changed`;
    if (d.prevChainHash !== prev || chainHash(prev, d.contentHash) !== d.chainHash)
      return `${receiptNoLabel(d.no)}: chain broken`;
    prev = d.chainHash;
  }
  return prev === (org.chainHead || GENESIS_HASH) ? null : "Chain head mismatch";
}

// ---------------------------------------------------------------------------
// One-time collections (DESIGN.md §15.6)
// ---------------------------------------------------------------------------

export type CollectionInput = {
  name: string;
  icon: string;
  note?: string;
  pricing: Pricing;
  /** Omit = every unit. */
  unitIds?: string[];
  requestId?: string;
};

/** Clean a pricing against the org's details; fails if it points at a missing or wrong-type detail. */
function checkPricing(p: Pricing, c: CollectConfig): Pricing {
  const money = (v: unknown) => Math.max(0, Math.round(Number(v) || 0));
  if (p?.kind === "fixed") return { kind: "fixed", amount: money(p.amount) };
  const f = c.fields.find((x) => x.id === (p as { fieldId?: string } | undefined)?.fieldId);
  if (p?.kind === "by_choice" && f?.type === "choice")
    return { kind: "by_choice", fieldId: f.id, amounts: Object.fromEntries(f.options.map((o) => [o.id, money(p.amounts?.[o.id])])) };
  if (p?.kind === "per_count" && f && f.type !== "choice")
    return { kind: "per_count", fieldId: f.id, amount: money(p.amount), free: f.type === "number" ? money(p.free) : 0 };
  return fail("invalid", "Pick which detail decides the amount");
}

/**
 * Post a one-time charge to the chosen units now, under this month. Units
 * added later are not charged. Idempotent by `requestId`.
 */
export function createCollection(org: OrgData, actor: Member, input: CollectionInput, now: Date): OneTimeCollection {
  requireAdmin(actor);
  if (input.requestId) {
    const dup = org.collections.find((c) => c.requestId === input.requestId);
    if (dup) return dup;
  }
  const name = input.name?.trim() ?? "";
  if (!name) fail("invalid", "Give the collection a name, e.g. Generator petrol");
  const pricing = checkPricing(input.pricing, org.config);
  let units = org.units;
  if (input.unitIds) {
    const ids = new Set(input.unitIds);
    units = org.units.filter((u) => ids.has(u.id));
    if (units.length !== ids.size) fail("not_found", "Unknown unit");
  }
  const charged = units.map((unit) => ({ unit, amount: ruleAmount(pricing, unit) })).filter((x) => x.amount > 0);
  if (!charged.length) fail("invalid", `No ${org.config.unitWord.toLowerCase()} would pay anything — check the amount and who pays`);

  const note = input.note?.trim();
  const c: OneTimeCollection = {
    id: nextId(org, "otc"),
    name,
    icon: input.icon || "🧾",
    ...(note ? { note } : {}),
    month: monthOf(now),
    pricing,
    ...(input.unitIds ? { unitIds: units.map((u) => u.id) } : {}),
    createdBy: actor.id,
    createdAt: now.toISOString(),
    ...(input.requestId ? { requestId: input.requestId } : {}),
  };
  for (const { unit, amount } of charged)
    pushCharge(org, unit.id, c.month, "one_time", { ruleId: c.id, name, icon: c.icon, amount }, now);
  org.collections.push(c);
  return c;
}

/**
 * Stop collecting: nobody owes the unpaid part any more. Lines with nothing
 * paid are waived; part-paid lines are reduced to what was paid, so that money
 * stays this unit's share instead of moving to other dues. Fully paid lines
 * and issued receipts are untouched.
 */
export function closeCollection(org: OrgData, actor: Member, id: string, reason: string, now: Date) {
  requireAdmin(actor);
  const c = org.collections.find((x) => x.id === id) ?? fail("not_found", "Unknown collection");
  if (c.closed) fail("invalid", "Already stopped");
  const why = reason.trim();
  if (!why) fail("invalid", "A reason is required");
  let waived = 0;
  let reduced = 0;
  const stamp = { by: actor.id, at: now.toISOString(), reason: `${c.name} stopped: ${why}` };
  for (const ch of org.charges.filter((x) => x.ruleId === c.id && x.kind === "one_time" && !x.waived)) {
    const owed = chargeAmount(ch);
    const open = unitStatus(org, ch.unitId, now).due.find((l) => l.chargeId === ch.id)?.amount ?? 0;
    if (open === 0) continue;
    if (open === owed) {
      ch.waived = stamp;
      waived++;
    } else {
      ch.reduced = { ...stamp, to: owed - open };
      reduced++;
    }
  }
  c.closed = { by: actor.id, at: now.toISOString(), reason: why };
  return { waived, reduced };
}

export type CollectionProgress = {
  collection: OneTimeCollection;
  /** Units still charged (waived lines excluded). */
  units: number;
  paidUnits: number;
  charged: number;
  collected: number;
  /** Units whose line was waived (one by one, or when stopped). */
  waivedUnits: number;
};

/** How each one-time collection is going, newest first. */
export function collectionProgress(org: OrgData, statuses: UnitStatus[]): CollectionProgress[] {
  const open = new Map<string, number>();
  for (const s of statuses) for (const l of s.due) if (l.kind === "one_time") open.set(l.chargeId, l.amount);
  return [...org.collections].reverse().map((collection) => {
    const all = org.charges.filter((x) => x.ruleId === collection.id && x.kind === "one_time");
    const active = all.filter((x) => !x.waived);
    const due = active.reduce((a, x) => a + (open.get(x.id) ?? 0), 0);
    const charged = active.reduce((a, x) => a + chargeAmount(x), 0);
    return {
      collection,
      units: active.length,
      paidUnits: active.filter((x) => !open.has(x.id)).length,
      charged,
      collected: charged - due,
      waivedUnits: all.length - active.length,
    };
  });
}

// ---------------------------------------------------------------------------
// Cash handover
// ---------------------------------------------------------------------------

export function cashInHand(org: OrgData, memberId: string): number {
  const collected = sum(org.payments.filter((p) => p.by === memberId && p.mode === "cash" && p.status === "issued"));
  const handed = sum(org.handovers.filter((h) => h.collectorId === memberId));
  return collected - handed;
}

export function confirmHandover(org: OrgData, actor: Member, collectorId: string, amount: number, now: Date) {
  requireAdmin(actor);
  const held = cashInHand(org, collectorId);
  const amt = Math.round(amount);
  if (!(amt > 0) || amt > held) fail("invalid", "Amount must be between 1 and the cash the collector holds");
  org.handovers.push({ id: nextId(org, "h"), collectorId, amount: amt, at: now.toISOString(), confirmedBy: actor.id });
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

export type Dashboard = {
  month: Month;
  expected: number;
  collected: number;
  /** This month's collections per payment method (only methods with money). */
  byMethod: { id: string; name: string; icon: string; amount: number }[];
  outstanding: number;
  unitsClear: number;
  unitsTotal: number;
  collectors: { member: Member; cashInHand: number; lastHandover: string | null }[];
  pending: { payment: Payment; unitLabel: string; recordedBy: string }[];
  lateFees: (LateFeeCandidate & { unitLabel: string })[];
  /** One-time collections, newest first. */
  collections: CollectionProgress[];
  chainHead: string;
};

export function dashboard(org: OrgData, now: Date): Dashboard {
  const month = monthOf(now);
  const statuses = allStatuses(org, now);
  const paidThisMonth = org.payments.filter((p) => p.status === "issued" && monthOf(new Date(p.at)) === month);
  const label = (id: string) => org.units.find((u) => u.id === id)?.label ?? "?";
  return {
    month,
    expected: org.charges
      .filter((c) => c.month === month && (c.kind === "monthly" || c.kind === "one_time") && !c.waived)
      .reduce((a, c) => a + chargeAmount(c), 0),
    collected: sum(paidThisMonth),
    byMethod: [...new Set([...org.config.methods.map((m) => m.id), ...paidThisMonth.map((p) => p.mode)])]
      .map((id) => {
        const m = org.config.methods.find((x) => x.id === id);
        return {
          id,
          name: m?.name ?? receiptMethodName({ mode: id }),
          icon: m?.icon ?? "💳",
          amount: sum(paidThisMonth.filter((p) => p.mode === id)),
        };
      })
      .filter((x) => x.amount > 0),
    outstanding: statuses.reduce((a, s) => a + s.totalDue, 0),
    unitsClear: statuses.filter((s) => s.totalDue === 0).length,
    unitsTotal: statuses.length,
    collectors: org.members
      .filter((m) => m.role === "collector")
      .map((member) => ({
        member,
        cashInHand: cashInHand(org, member.id),
        lastHandover:
          org.handovers.filter((h) => h.collectorId === member.id).sort((a, b) => b.at.localeCompare(a.at))[0]?.at ?? null,
      })),
    pending: org.payments
      .filter((p) => p.status === "pending")
      .map((payment) => ({ payment, unitLabel: label(payment.unitId), recordedBy: memberName(org, payment.by) })),
    lateFees: lateFeeCandidates(org, now).map((c) => ({ ...c, unitLabel: label(c.unitId) })),
    collections: collectionProgress(org, statuses),
    chainHead: org.chainHead,
  };
}

export const defaulters = (org: OrgData, now: Date) =>
  allStatuses(org, now)
    .filter((s) => s.totalDue > 0)
    .sort((a, b) => b.olderMonthsDue - a.olderMonthsDue || b.totalDue - a.totalDue);

export function statementSnapshot(org: OrgData, unitId: string, now: Date): StatementSnapshot {
  const s = unitStatus(org, unitId, now);
  const recent = org.documents
    .filter((d) => d.unitId === unitId)
    .map((d) => receiptRecord(org, d))
    .filter((r) => !r.cancelled)
    .sort((a, b) => b.doc.no - a.doc.no)
    .slice(0, 6);
  return {
    v: 1,
    kind: "statement",
    org: org.name,
    unitWord: org.config.unitWord,
    unit: s.unit.label,
    resident: s.unit.residentName?.trim() || null,
    asOf: now.toISOString(),
    currency: org.config.currency,
    balance: s.totalDue - s.advance,
    paidUpTo: s.paidUpTo,
    due: s.due.map((d) => ({ m: d.month, icon: d.icon, name: d.name, amount: d.amount, old: d.kind === "opening" })),
    recent: recent.map((r) => ({
      no: r.snapshot.no,
      at: r.snapshot.issuedAt,
      amount: r.snapshot.amount,
      mode: receiptMethodName(r.snapshot),
    })),
  };
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** One row per receipt, one column per charge — opens directly in Excel. */
export function receiptsCsv(org: OrgData): string {
  const records = [...org.documents].sort((a, b) => a.no - b.no).map((d) => receiptRecord(org, d));
  const cols: { id: string; name: string }[] = [];
  const seen = new Set<string>();
  const add = (id: string, name: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      cols.push({ id, name });
    }
  };
  for (const r of org.config.charges) add(r.id, r.name);
  for (const x of org.collections) add(x.id, x.name);
  for (const rec of records) for (const l of rec.snapshot.lines) add(l.r, l.name);
  const c = org.config;
  const header = ["Receipt No", "Date", c.unitWord, "Name", "Months", ...cols.map((x) => x.name), "Advance", "Total", "Mode", "Collected by", "Status", "Fingerprint"];
  const rows = records.map(({ doc, snapshot: s, cancelled }) => [
    s.no,
    s.issuedAt.slice(0, 10),
    s.unit,
    s.resident ?? "",
    [...new Set(s.lines.filter((l) => l.r !== OPENING_RULE_ID).map((l) => monthLabel(l.m)))].join(" + "),
    ...cols.map((x) => sum(s.lines.filter((l) => l.r === x.id))),
    s.advance,
    s.amount,
    receiptMethodName(s),
    s.collectedBy,
    cancelled ? `Cancelled: ${cancelled.reason}` : "OK",
    doc.contentHash.slice(0, 16).toUpperCase(),
  ]);
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
}

// ---------------------------------------------------------------------------
// Layout generator
// ---------------------------------------------------------------------------

/**
 * Units for a floor-numbered building: floor 1 → 101, 102…. With a choice
 * detail, `optionAt[i]` is its option for position i+1 on every floor (e.g.
 * Size: Big, Big, Small…). `defaults` pre-fills other details for new units.
 * Existing units with the same label keep their id and details, so
 * regenerating never breaks history.
 */
export function generateUnits(opts: {
  floors: number;
  perFloor: number;
  choiceFieldId?: string;
  optionAt?: string[];
  defaults?: Record<string, FieldValue>;
  existing?: Unit[];
}): Unit[] {
  const { floors, perFloor, choiceFieldId, optionAt = [], defaults = {}, existing = [] } = opts;
  const out: Unit[] = [];
  for (let f = 1; f <= floors; f++) {
    for (let p = 1; p <= perFloor; p++) {
      const label = `${f}${String(p).padStart(2, "0")}`;
      const prev = existing.find((u) => u.label === label);
      const values: Record<string, FieldValue> = { ...defaults, ...(prev?.values ?? {}) };
      const option = optionAt[p - 1] ?? optionAt[0];
      if (choiceFieldId && option) values[choiceFieldId] = option;
      out.push({ ...(prev ?? {}), id: prev?.id ?? `u${label}`, label, group: String(f), values });
    }
  }
  return out;
}

/** How a charge falls on the current units: who pays it and the monthly total (Settings preview). */
export function chargePreview(rule: Pricing, units: Unit[]) {
  const amounts = units.map((u) => ruleAmount(rule, u)).filter((a) => a > 0);
  return { payers: amounts.length, total: amounts.reduce((a, x) => a + x, 0) };
}

export function emptyOrg(opts: { id: string; slug: string; name: string; config: CollectConfig; members: Member[] }): OrgData {
  return {
    schema: ORG_SCHEMA,
    ...opts,
    units: [],
    charges: [],
    payments: [],
    documents: [],
    events: [],
    lateFeeDecisions: [],
    handovers: [],
    collections: [],
    postedThrough: {},
    receiptCounter: 0,
    chainHead: GENESIS_HASH,
    seq: 0,
  };
}

export type { ISODate };
