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
 * - Payments settle the oldest charges first. Overpayment becomes advance.
 * - Every issued payment gets a locked, hashed, chained receipt document.
 *   Nothing is deleted: cancelling adds an event, waiving marks a charge.
 */

import {
  GENESIS_HASH,
  chainHash,
  contentHash,
  receiptNoLabel,
  receiptSnapshotText,
  type StatementSnapshot,
} from "./documents";
import {
  LATE_FEE_RULE_ID,
  OPENING_RULE_ID,
  isAdminRole,
  type Charge,
  type ChargeKind,
  type ChargeRule,
  type CollectConfig,
  type ISODate,
  type LockedDocument,
  type Member,
  type Month,
  type OrgData,
  type Payment,
  type PaymentMode,
  type ReceiptSnapshot,
  type Unit,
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

export function defaultCollectConfig(today = new Date()): CollectConfig {
  return {
    unitWord: "Flat",
    groupWord: "Floor",
    currency: "Rs",
    startMonth: monthOf(today),
    categories: [],
    charges: [],
    lateFee: { enabled: false, mode: "automatic", amount: 0, afterDay: 10, name: "Late fee", icon: "⏰" },
    bankPayments: "admins",
  };
}

const str = (v: unknown, d: string) => (typeof v === "string" && v.trim() ? v : d);
const num = (v: unknown, d: number) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : d;
};

/** Safely parse config from storage/JSON into a fully-defaulted config. */
export function parseCollectConfig(raw: unknown, today = new Date()): CollectConfig {
  const d = defaultCollectConfig(today);
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  const categories = Array.isArray(o.categories)
    ? o.categories.flatMap((c) => {
        const x = c as Record<string, unknown>;
        return typeof x?.id === "string" ? [{ id: x.id, name: str(x.name, x.id) }] : [];
      })
    : [];
  const charges: ChargeRule[] = Array.isArray(o.charges)
    ? o.charges.flatMap((c): ChargeRule[] => {
        const x = c as Record<string, unknown>;
        if (typeof x?.id !== "string" || x.id === LATE_FEE_RULE_ID || x.id === OPENING_RULE_ID) return [];
        const base = { id: x.id, name: str(x.name, "Charge"), icon: str(x.icon, "💰") };
        if (x.kind === "fixed") return [{ ...base, kind: "fixed", amount: num(x.amount, 0) }];
        if (x.kind === "per_count")
          return [{ ...base, kind: "per_count", amount: num(x.amount, 0), countLabel: str(x.countLabel, "Count") }];
        if (x.kind === "by_category") {
          const amounts: Record<string, number> = {};
          for (const [k, v] of Object.entries((x.amounts ?? {}) as Record<string, unknown>)) amounts[k] = num(v, 0);
          return [{ ...base, kind: "by_category", amounts }];
        }
        return [];
      })
    : [];
  const lf = (o.lateFee ?? {}) as Record<string, unknown>;
  const bank = o.bankPayments;
  return {
    unitWord: str(o.unitWord, d.unitWord),
    groupWord: str(o.groupWord, d.groupWord),
    currency: str(o.currency, d.currency),
    startMonth: typeof o.startMonth === "string" && /^\d{4}-\d{2}$/.test(o.startMonth) ? o.startMonth : d.startMonth,
    categories,
    charges,
    lateFee: {
      enabled: Boolean(lf.enabled),
      mode: lf.mode === "approval" ? "approval" : "automatic",
      amount: num(lf.amount, 0),
      afterDay: Math.min(28, Math.max(1, Math.round(num(lf.afterDay, 10)))),
      name: str(lf.name, d.lateFee.name),
      icon: str(lf.icon, d.lateFee.icon),
    },
    bankPayments: bank === "collectors" || bank === "collectors_checked" ? bank : "admins",
  };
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

export function ruleAmount(rule: ChargeRule, unit: Unit): number {
  switch (rule.kind) {
    case "fixed":
      return rule.amount;
    case "by_category":
      return unit.categoryId ? (rule.amounts[unit.categoryId] ?? 0) : 0;
    case "per_count":
      return rule.amount * (unit.counts[rule.id] ?? 0);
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

const KIND_RANK: Record<ChargeKind, number> = { opening: 0, monthly: 1, late: 2 };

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
 * With `apply`, posts them (automatic mode).
 */
function scanLateFees(org: OrgData, now: Date, apply: boolean): LateFeeCandidate[] {
  const lf = org.config.lateFee;
  if (!lf.enabled || lf.amount <= 0) return [];
  const out: LateFeeCandidate[] = [];
  const decided = new Set(org.lateFeeDecisions.map((d) => `${d.unitId}|${d.month}`));
  for (const unit of org.units) {
    const charges = activeCharges(org, unit.id);
    const pays = issuedPayments(org, unit.id);
    const months = [...new Set(charges.filter((c) => c.kind === "monthly").map((c) => c.month))].sort();
    let appliedNow = 0;
    for (const m of months) {
      const deadline = dueDeadline(m, lf.afterDay);
      if (deadline >= now || decided.has(`${unit.id}|${m}`)) continue;
      const owed = sum(charges.filter((c) => c.month <= m)) + appliedNow;
      const paid = sum(pays.filter((p) => new Date(p.at) <= deadline));
      if (paid >= owed) continue;
      out.push({ unitId: unit.id, month: m, amount: lf.amount, owedAtDeadline: owed - paid });
      if (apply) {
        pushCharge(org, unit.id, m, "late", { ruleId: LATE_FEE_RULE_ID, name: lf.name, icon: lf.icon, amount: lf.amount }, now);
        org.lateFeeDecisions.push({ unitId: unit.id, month: m, decision: "applied", by: SYSTEM, at: now.toISOString() });
        appliedNow += lf.amount;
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
  const charges = activeCharges(org, unitId);
  const lines: DueLine[] = charges.map((c) => ({
    chargeId: c.id,
    month: c.month,
    kind: c.kind,
    ruleId: c.ruleId,
    name: c.name,
    icon: c.icon,
    amount: c.amount,
  }));
  const paid = sum(issuedPayments(org, unitId, excludePaymentId));
  const { remaining, leftover } = allocate(lines, paid);
  const cur = monthOf(now);
  const curCharged = sum(lines.filter((l) => l.month === cur));
  const curDue = sum(remaining.filter((l) => l.month === cur));

  const remainingMonths = new Set(remaining.map((l) => l.month));
  let paidUpTo: Month | null = null;
  if (!remaining.some((l) => l.kind === "opening")) {
    for (const m of [...new Set(lines.filter((l) => l.kind !== "opening").map((l) => l.month))].sort()) {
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

export type RecordInput = { unitId: string; amount: number; mode: PaymentMode; requestId?: string };

export function recordPayment(org: OrgData, actor: Member, input: RecordInput, now: Date): Payment {
  if (input.requestId) {
    const dup = org.payments.find((p) => p.requestId === input.requestId);
    if (dup) return dup; // retried request — never two receipts
  }
  getUnit(org, input.unitId);
  const amount = Math.round(input.amount);
  if (!(amount > 0)) fail("invalid", "Amount must be more than zero");
  const isCollector = actor.role === "collector";
  if (input.mode === "bank" && isCollector && org.config.bankPayments === "admins")
    fail("forbidden", "Only admins can record bank payments");

  const payment: Payment = {
    id: nextId(org, "p"),
    unitId: input.unitId,
    amount,
    mode: input.mode,
    at: now.toISOString(),
    by: actor.id,
    status: "pending",
    requestId: input.requestId,
  };
  org.payments.push(payment);
  const needsCheck = input.mode === "bank" && isCollector && org.config.bankPayments === "collectors_checked";
  if (!needsCheck) issueReceipt(org, payment, actor.id, now);
  return payment;
}

function issueReceipt(org: OrgData, payment: Payment, issuedBy: string, now: Date): LockedDocument {
  const unit = getUnit(org, payment.unitId);
  const before = unitStatus(org, unit.id, now, payment.id);
  const { covered, leftover } = allocate(before.due, payment.amount);
  payment.status = "issued";
  const after = unitStatus(org, unit.id, now);

  org.receiptCounter += 1;
  const no = org.receiptCounter;
  const snapshot: ReceiptSnapshot = {
    v: 1,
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
  collectedCash: number;
  collectedBank: number;
  outstanding: number;
  unitsClear: number;
  unitsTotal: number;
  collectors: { member: Member; cashInHand: number; lastHandover: string | null }[];
  pending: { payment: Payment; unitLabel: string; recordedBy: string }[];
  lateFees: (LateFeeCandidate & { unitLabel: string })[];
  chainHead: string;
};

export function dashboard(org: OrgData, now: Date): Dashboard {
  const month = monthOf(now);
  const statuses = allStatuses(org, now);
  const paidThisMonth = org.payments.filter((p) => p.status === "issued" && monthOf(new Date(p.at)) === month);
  const label = (id: string) => org.units.find((u) => u.id === id)?.label ?? "?";
  return {
    month,
    expected: sum(org.charges.filter((c) => c.month === month && c.kind === "monthly" && !c.waived)),
    collected: sum(paidThisMonth),
    collectedCash: sum(paidThisMonth.filter((p) => p.mode === "cash")),
    collectedBank: sum(paidThisMonth.filter((p) => p.mode === "bank")),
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
    recent: recent.map((r) => ({ no: r.snapshot.no, at: r.snapshot.issuedAt, amount: r.snapshot.amount, mode: r.snapshot.mode })),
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
    s.mode === "cash" ? "Cash" : "Bank",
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
 * Units for a floor-numbered building: floor 1 → 101, 102…; `categoryAt[i]`
 * is the category of position i+1 on every floor. Existing units with the
 * same label keep their id and details, so regenerating never breaks history.
 */
export function generateUnits(opts: { floors: number; perFloor: number; categoryAt: string[]; existing?: Unit[] }): Unit[] {
  const { floors, perFloor, categoryAt, existing = [] } = opts;
  const out: Unit[] = [];
  for (let f = 1; f <= floors; f++) {
    for (let p = 1; p <= perFloor; p++) {
      const label = `${f}${String(p).padStart(2, "0")}`;
      const prev = existing.find((u) => u.label === label);
      out.push({
        ...(prev ?? { counts: {} }),
        id: prev?.id ?? `u${label}`,
        label,
        group: String(f),
        categoryId: categoryAt[p - 1] ?? categoryAt[0],
        counts: prev?.counts ?? {},
      });
    }
  }
  return out;
}

export function emptyOrg(opts: { id: string; slug: string; name: string; config: CollectConfig; members: Member[] }): OrgData {
  return {
    schema: 1,
    ...opts,
    units: [],
    charges: [],
    payments: [],
    documents: [],
    events: [],
    lateFeeDecisions: [],
    handovers: [],
    postedThrough: {},
    receiptCounter: 0,
    chainHead: GENESIS_HASH,
    seq: 0,
  };
}

export type { ISODate };
