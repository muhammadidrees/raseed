/**
 * Raseed Collect — a paperless receipt book for any recurring collection:
 * apartment maintenance, committees, tuition, van fees, mosque chanda…
 *
 * Nothing about a specific use is hard-coded. Each organization defines:
 *   - categories   (e.g. "Big flat" / "Small flat", "Class 9" / "Class 10")
 *   - charge rules (fixed, by category, or amount × a per-unit count)
 *   - a late fee   (optional)
 * Units (flats, members, students) pick a category and counts.
 *
 * Design rule: ALL rules live in setup (done once by a literate admin);
 * the collector's screen only ever confirms an amount the app computed.
 *
 * Pure functions only — no storage, no React — so the same code runs in the
 * browser and in server actions.
 */

export type Month = string; // "YYYY-MM"

export type Category = { id: string; name: string };

export type ChargeRule =
  /** Same amount for every unit. */
  | { id: string; name: string; icon: string; kind: "fixed"; amount: number }
  /** Amount depends on the unit's category. Units with no amount for their category pay nothing. */
  | {
      id: string;
      name: string;
      icon: string;
      kind: "by_category";
      amounts: Record<string, number>;
    }
  /** Amount × a count set per unit (cars, children…). `countLabel` names the count. */
  | {
      id: string;
      name: string;
      icon: string;
      kind: "per_count";
      amount: number;
      countLabel: string;
    };

export type LateFeeRule = {
  enabled: boolean;
  amount: number;
  /** Paid in full on or before this day of the month = on time. */
  afterDay: number;
  name: string;
  icon: string;
};

export type CollectConfig = {
  /** Word for a unit, e.g. "Flat", "Member", "Student". */
  unitWord: string;
  /** Word for a group of units, e.g. "Floor", "Block", "Class". */
  groupWord: string;
  currency: string;
  /** First month dues are charged. */
  startMonth: Month;
  categories: Category[];
  charges: ChargeRule[];
  lateFee: LateFeeRule;
};

export type Unit = {
  id: string;
  /** What the collector sees on the big button, e.g. "702". */
  label: string;
  /** Floor / block / class — the collector picks this first when there are several. */
  group?: string;
  categoryId?: string;
  /** Per-unit counts for `per_count` rules, keyed by rule id (e.g. cars). */
  counts: Record<string, number>;
  /** Payer's WhatsApp number, digits with country code, e.g. 923001234567. */
  phone?: string;
  residentName?: string;
};

export const LATE_FEE_ID = "late";

export type ChargeLine = {
  month: Month;
  /** Rule id, or LATE_FEE_ID. */
  ruleId: string;
  /** Snapshot of the rule's name/icon so old receipts never change. */
  name: string;
  icon: string;
  amount: number;
};

export type Payment = {
  id: string;
  receiptNo: number;
  unitId: string;
  /** ISO date-time the money was received. */
  at: string;
  amount: number;
  mode: "cash" | "bank";
  /** Snapshot of what this payment covered — receipts never change later. */
  covered: ChargeLine[];
  /** Balance still owed after this payment (negative = advance). */
  balanceAfter: number;
  /** Set when an admin cancels a receipt. Cancelled payments are ignored. */
  voided?: boolean;
};

export type CollectState = {
  /** Organization display name. */
  name: string;
  config: CollectConfig;
  units: Unit[];
  payments: Payment[];
  /** "unitId|YYYY-MM" keys whose late fee an admin waived. */
  waivedLateFees: string[];
};

// ---------------------------------------------------------------------------
// Config parsing (jsonb from the server → safe, fully-defaulted config)
// ---------------------------------------------------------------------------

export const DEFAULT_LATE_FEE: LateFeeRule = {
  enabled: false,
  amount: 0,
  afterDay: 10,
  name: "Late fee",
  icon: "⏰",
};

export function defaultCollectConfig(today = new Date()): CollectConfig {
  return {
    unitWord: "Flat",
    groupWord: "Floor",
    currency: "Rs",
    startMonth: monthOf(today),
    categories: [],
    charges: [],
    lateFee: { ...DEFAULT_LATE_FEE },
  };
}

const str = (v: unknown, d: string) => (typeof v === "string" && v.trim() ? v : d);
const num = (v: unknown, d: number) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : d;
};

export function parseCollectConfig(raw: unknown, today = new Date()): CollectConfig {
  const d = defaultCollectConfig(today);
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;

  const categories: Category[] = Array.isArray(o.categories)
    ? o.categories.flatMap((c) => {
        const x = c as Record<string, unknown>;
        return typeof x?.id === "string" ? [{ id: x.id, name: str(x.name, x.id) }] : [];
      })
    : [];

  const charges: ChargeRule[] = Array.isArray(o.charges)
    ? o.charges.flatMap((c): ChargeRule[] => {
        const x = c as Record<string, unknown>;
        if (typeof x?.id !== "string" || x.id === LATE_FEE_ID) return [];
        const base = { id: x.id, name: str(x.name, "Charge"), icon: str(x.icon, "💰") };
        if (x.kind === "fixed") return [{ ...base, kind: "fixed", amount: num(x.amount, 0) }];
        if (x.kind === "per_count")
          return [
            { ...base, kind: "per_count", amount: num(x.amount, 0), countLabel: str(x.countLabel, "Count") },
          ];
        if (x.kind === "by_category") {
          const amounts: Record<string, number> = {};
          const a = (x.amounts ?? {}) as Record<string, unknown>;
          for (const [k, v] of Object.entries(a)) amounts[k] = num(v, 0);
          return [{ ...base, kind: "by_category", amounts }];
        }
        return [];
      })
    : [];

  const lf = (o.lateFee ?? {}) as Record<string, unknown>;
  const startMonth =
    typeof o.startMonth === "string" && /^\d{4}-\d{2}$/.test(o.startMonth) ? o.startMonth : d.startMonth;

  return {
    unitWord: str(o.unitWord, d.unitWord),
    groupWord: str(o.groupWord, d.groupWord),
    currency: str(o.currency, d.currency),
    startMonth,
    categories,
    charges,
    lateFee: {
      enabled: Boolean(lf.enabled),
      amount: num(lf.amount, 0),
      afterDay: Math.min(28, Math.max(1, Math.round(num(lf.afterDay, 10)))),
      name: str(lf.name, DEFAULT_LATE_FEE.name),
      icon: str(lf.icon, DEFAULT_LATE_FEE.icon),
    },
  };
}

// ---------------------------------------------------------------------------
// Month helpers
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
function dueDeadline(m: Month, afterDay: number): Date {
  const [y, mo] = m.split("-").map(Number);
  const lastDay = new Date(y, mo, 0).getDate();
  return new Date(y, mo - 1, Math.min(afterDay, lastDay), 23, 59, 59, 999);
}

export function formatMoney(n: number, currency = "Rs"): string {
  return `${currency} ${Math.round(n).toLocaleString("en-PK")}`;
}

// ---------------------------------------------------------------------------
// Charges
// ---------------------------------------------------------------------------

/** Monthly amount a rule charges a unit (0 = not charged). */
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

/** Fixed monthly charges for a unit (excluding late fees), in rule order. */
export function baseCharges(unit: Unit, c: CollectConfig, m: Month): ChargeLine[] {
  return c.charges.flatMap((r) => {
    const amount = ruleAmount(r, unit);
    return amount > 0 ? [{ month: m, ruleId: r.id, name: r.name, icon: r.icon, amount }] : [];
  });
}

function activePayments(state: CollectState, unitId: string): Payment[] {
  return state.payments
    .filter((p) => p.unitId === unitId && !p.voided)
    .sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * All charges for a unit from startMonth through `asOf`'s month, including
 * late fees. A month gets a late fee when, at its deadline, the payments
 * received so far didn't cover everything owed up to and including that
 * month. Payments always settle the oldest dues first.
 */
export function chargesFor(unit: Unit, state: CollectState, asOf: Date): ChargeLine[] {
  const c = state.config;
  const lf = c.lateFee;
  const payments = activePayments(state, unit.id);
  const charges: ChargeLine[] = [];
  let cumulative = 0;

  for (const m of monthsBetween(c.startMonth, monthOf(asOf))) {
    const base = baseCharges(unit, c, m);
    charges.push(...base);
    cumulative += base.reduce((a, l) => a + l.amount, 0);

    const deadline = dueDeadline(m, lf.afterDay);
    if (
      lf.enabled &&
      lf.amount > 0 &&
      base.length > 0 &&
      deadline < asOf &&
      !state.waivedLateFees.includes(`${unit.id}|${m}`)
    ) {
      const paidByDeadline = payments
        .filter((p) => new Date(p.at) <= deadline)
        .reduce((a, p) => a + p.amount, 0);
      if (paidByDeadline < cumulative) {
        charges.push({ month: m, ruleId: LATE_FEE_ID, name: lf.name, icon: lf.icon, amount: lf.amount });
        cumulative += lf.amount;
      }
    }
  }
  return charges; // already ordered: month, then rule order, late fee last
}

/** Apply `amount` to charge lines oldest-first; returns what was covered and what remains. */
export function allocate(
  lines: ChargeLine[],
  amount: number,
): { covered: ChargeLine[]; remaining: ChargeLine[]; leftover: number } {
  const covered: ChargeLine[] = [];
  const remaining: ChargeLine[] = [];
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
  /** Unpaid charge lines, oldest first. */
  due: ChargeLine[];
  totalDue: number;
  /** Credit from overpayment (advance). */
  advance: number;
  /** Status of the current month specifically. */
  current: "paid" | "partial" | "unpaid";
  /** Number of earlier months with something still unpaid. */
  olderMonthsDue: number;
};

export function unitStatus(unit: Unit, state: CollectState, asOf: Date): UnitStatus {
  const charges = chargesFor(unit, state, asOf);
  const paid = activePayments(state, unit.id).reduce((a, p) => a + p.amount, 0);
  const { remaining, leftover } = allocate(charges, paid);
  const thisMonth = monthOf(asOf);
  const curCharged = charges.filter((c) => c.month === thisMonth).reduce((a, c) => a + c.amount, 0);
  const curDue = remaining.filter((c) => c.month === thisMonth).reduce((a, c) => a + c.amount, 0);
  return {
    unit,
    due: remaining,
    totalDue: remaining.reduce((a, c) => a + c.amount, 0),
    advance: leftover,
    current: curDue === 0 ? "paid" : curDue < curCharged ? "partial" : "unpaid",
    olderMonthsDue: new Set(remaining.filter((c) => c.month < thisMonth).map((c) => c.month)).size,
  };
}

/** Per-month view for the admin grid: what was charged and what's still owed. */
export function monthBreakdown(
  unit: Unit,
  state: CollectState,
  asOf: Date,
): Record<Month, { charged: number; due: number; lateDue: boolean }> {
  const charges = chargesFor(unit, state, asOf);
  const paid = activePayments(state, unit.id).reduce((a, p) => a + p.amount, 0);
  const { remaining } = allocate(charges, paid);
  const out: Record<Month, { charged: number; due: number; lateDue: boolean }> = {};
  for (const m of monthsBetween(state.config.startMonth, monthOf(asOf))) {
    out[m] = {
      charged: charges.filter((c) => c.month === m).reduce((a, c) => a + c.amount, 0),
      due: remaining.filter((c) => c.month === m).reduce((a, c) => a + c.amount, 0),
      lateDue: remaining.some((c) => c.month === m && c.ruleId === LATE_FEE_ID),
    };
  }
  return out;
}

/**
 * Work out a new payment (receipt) without storing it. Server code calls this
 * too, so the amount split is always computed from the same rules.
 */
export function preparePayment(
  state: CollectState,
  unitId: string,
  amount: number,
  mode: "cash" | "bank",
  at: Date,
  receiptNo: number,
): Payment {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit) throw new Error("Unknown unit");
  if (!(amount > 0)) throw new Error("Amount must be positive");
  const before = unitStatus(unit, state, at);
  const { covered } = allocate(before.due, amount);
  return {
    id: `p${receiptNo}-${Math.random().toString(36).slice(2, 8)}`,
    receiptNo,
    unitId,
    at: at.toISOString(),
    amount,
    mode,
    covered,
    balanceAfter: before.totalDue - before.advance - amount,
  };
}

/** Local (prototype) helper: prepare + append, with the next receipt number. */
export function recordPayment(
  state: CollectState,
  unitId: string,
  amount: number,
  mode: "cash" | "bank",
  at: Date,
): { state: CollectState; payment: Payment } {
  const receiptNo = state.payments.reduce((a, p) => Math.max(a, p.receiptNo), 0) + 1;
  const payment = preparePayment(state, unitId, amount, mode, at, receiptNo);
  return { state: { ...state, payments: [...state.payments, payment] }, payment };
}

// ---------------------------------------------------------------------------
// Receipts & export
// ---------------------------------------------------------------------------

export function receiptNoLabel(n: number): string {
  return `R-${String(n).padStart(4, "0")}`;
}

/** Self-contained receipt data (prototype links; the server version links by token). */
export type ReceiptData = {
  b: string; // organization
  n: number; // receipt no
  u: string; // unit label
  w: string; // unit word
  r?: string; // resident name
  t: string; // ISO time
  a: number; // amount
  m: "cash" | "bank";
  c: [Month, string, string, number][]; // covered: month, name, icon, amount
  bal: number; // balance after
  cur: string;
};

export function toReceiptData(state: CollectState, p: Payment): ReceiptData {
  const unit = state.units.find((u) => u.id === p.unitId);
  return {
    b: state.name,
    n: p.receiptNo,
    u: unit?.label ?? "?",
    w: state.config.unitWord,
    r: unit?.residentName || undefined,
    t: p.at,
    a: p.amount,
    m: p.mode,
    c: p.covered.map((c) => [c.month, c.name, c.icon, c.amount]),
    bal: p.balanceAfter,
    cur: state.config.currency,
  };
}

export function encodeReceipt(d: ReceiptData): string {
  const bytes = new TextEncoder().encode(JSON.stringify(d));
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeReceipt(s: string): ReceiptData | null {
  try {
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const d = JSON.parse(new TextDecoder().decode(bytes)) as ReceiptData;
    if (typeof d.n !== "number" || typeof d.a !== "number" || !Array.isArray(d.c)) return null;
    return d;
  } catch {
    return null;
  }
}

/** Short WhatsApp message — readable on any phone. */
export function whatsappText(d: ReceiptData, link: string): string {
  const months = [...new Set(d.c.map((c) => monthLabel(c[0])))].join(", ");
  return [
    `✅ *${d.b}* — Payment received`,
    `${d.w} ${d.u}${months ? ` · ${months}` : ""}`,
    `Amount: *${formatMoney(d.a, d.cur)}* (${d.m === "cash" ? "Cash" : "Bank"})`,
    d.bal > 0
      ? `Remaining: ${formatMoney(d.bal, d.cur)}`
      : d.bal < 0
        ? `Advance: ${formatMoney(-d.bal, d.cur)}`
        : `Nothing remaining 👍`,
    `Receipt ${receiptNoLabel(d.n)}: ${link}`,
  ].join("\n");
}

export function whatsappHref(phone: string | undefined, text: string): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** One row per receipt, one column per charge rule — opens directly in Excel. */
export function paymentsCsv(state: CollectState): string {
  const c = state.config;
  const ruleCols = [...c.charges.map((r) => ({ id: r.id, name: r.name }))];
  if (c.lateFee.enabled || state.payments.some((p) => p.covered.some((l) => l.ruleId === LATE_FEE_ID)))
    ruleCols.push({ id: LATE_FEE_ID, name: c.lateFee.name });
  const header = [
    "Receipt No",
    "Date",
    c.unitWord,
    "Name",
    "Months",
    ...ruleCols.map((r) => r.name),
    "Advance",
    "Total",
    "Mode",
    "Status",
  ];
  const rows = [...state.payments]
    .sort((a, b) => a.receiptNo - b.receiptNo)
    .map((p) => {
      const u = state.units.find((x) => x.id === p.unitId);
      const sum = (id: string) => p.covered.filter((l) => l.ruleId === id).reduce((a, l) => a + l.amount, 0);
      const coveredTotal = p.covered.reduce((a, l) => a + l.amount, 0);
      return [
        receiptNoLabel(p.receiptNo),
        p.at.slice(0, 10),
        u?.label ?? "",
        u?.residentName ?? "",
        [...new Set(p.covered.map((l) => monthLabel(l.month)))].join(" + "),
        ...ruleCols.map((r) => sum(r.id)),
        p.amount - coveredTotal,
        p.amount,
        p.mode === "cash" ? "Cash" : "Bank",
        p.voided ? "Cancelled" : "OK",
      ];
    });
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
}

// ---------------------------------------------------------------------------
// Layout generator
// ---------------------------------------------------------------------------

/**
 * Generate units for a floor-numbered building: floor 1 → 101, 102, …;
 * floor 2 → 201, … `categoryAt[i]` is the category of position i+1 on every
 * floor. Existing units with the same label keep their id, counts, phone and
 * name, so regenerating never breaks the link to past receipts.
 */
export function generateUnits(opts: {
  floors: number;
  perFloor: number;
  categoryAt: string[];
  existing?: Unit[];
}): Unit[] {
  const { floors, perFloor, categoryAt, existing = [] } = opts;
  const out: Unit[] = [];
  for (let f = 1; f <= floors; f++) {
    for (let p = 1; p <= perFloor; p++) {
      const label = `${f}${String(p).padStart(2, "0")}`;
      const prev = existing.find((u) => u.label === label);
      out.push({
        id: prev?.id ?? `u${label}`,
        label,
        group: String(f),
        categoryId: categoryAt[p - 1] ?? categoryAt[0],
        counts: prev?.counts ?? {},
        phone: prev?.phone,
        residentName: prev?.residentName,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Example organization (placeholder numbers until real ones arrive)
// ---------------------------------------------------------------------------

/** An apartment building expressed purely as configuration. */
export function exampleBuildingConfig(today = new Date()): CollectConfig {
  return {
    unitWord: "Flat",
    groupWord: "Floor",
    currency: "Rs",
    startMonth: addMonths(monthOf(today), -2),
    categories: [
      { id: "big", name: "Big flat" },
      { id: "small", name: "Small flat" },
    ],
    charges: [
      { id: "maintenance", name: "Maintenance", icon: "🏠", kind: "by_category", amounts: { big: 5000, small: 3000 } },
      { id: "parking", name: "Parking", icon: "🚗", kind: "per_count", amount: 1000, countLabel: "Cars" },
    ],
    lateFee: { enabled: true, amount: 500, afterDay: 10, name: "Late fee", icon: "⏰" },
  };
}

export function exampleState(today = new Date()): CollectState {
  const cur = monthOf(today);
  const config = exampleBuildingConfig(today);
  // 9 floors × 8 flats (101–908); positions 4 and 5 are small.
  // Car counts are PLACEHOLDERS — set the real ones per flat in setup.
  const categoryAt = ["big", "big", "big", "small", "small", "big", "big", "big"];
  const units = generateUnits({ floors: 9, perFloor: 8, categoryAt }).map((u, i) => ({
    ...u,
    counts: {
      parking: u.categoryId === "small" ? (i % 4 === 0 ? 1 : 0) : i % 5 === 0 ? 2 : i % 3 === 0 ? 0 : 1,
    },
  }));
  let state: CollectState = { name: "Our Building", config, units, payments: [], waivedLateFees: [] };

  const day = (m: Month, d: number) => {
    const [y, mo] = m.split("-").map(Number);
    return new Date(y, mo - 1, d, 11, 0, 0);
  };
  const behind = new Set(["u304", "u702", "u805"]); // still owe an older month
  for (const m of [addMonths(cur, -2), addMonths(cur, -1)]) {
    for (const u of units) {
      if (behind.has(u.id) && m === addMonths(cur, -1)) continue;
      const amt = unitStatus(u, state, day(m, 5)).totalDue;
      if (amt > 0) state = recordPayment(state, u.id, amt, "cash", day(m, 5)).state;
    }
  }
  if (today.getDate() >= 2) {
    const paidEarly = ["u101", "u102", "u103", "u105", "u106", "u107", "u108", "u201", "u204", "u206",
      "u302", "u401", "u402", "u403", "u404", "u405", "u406", "u407", "u408", "u503", "u608", "u901"];
    for (const id of paidEarly) {
      const u = units.find((x) => x.id === id)!;
      const at = day(cur, 1);
      const amt = unitStatus(u, state, at).totalDue;
      if (amt > 0) state = recordPayment(state, u.id, amt, id === "u206" ? "bank" : "cash", at).state;
    }
  }
  return state;
}
