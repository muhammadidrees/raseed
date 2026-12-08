/**
 * Raseed Collect — digital receipt book for recurring dues (apartment
 * maintenance first; same model fits committees, tuition, etc.).
 *
 * Design rule: ALL rules live in setup (done once by a literate admin);
 * the collector's screen only ever confirms an amount the app computed.
 *
 * Pure functions only — no storage, no React — so the same logic can move
 * to a server/Supabase later unchanged.
 */

export type Month = string; // "YYYY-MM"

export type UnitType = { id: string; name: string; amount: number };

export type Unit = {
  id: string;
  /** What the collector sees on the big button, e.g. "B-12". */
  label: string;
  /** Floor / block the unit belongs to — the collector picks this first. */
  group?: string;
  typeId: string;
  /** Number of cars / parking slots billed monthly. */
  parking: number;
  /** Resident's WhatsApp number, digits with country code, e.g. 923001234567. */
  phone?: string;
  residentName?: string;
};

export type CollectSettings = {
  name: string;
  /** Word used for a unit, e.g. "Flat". */
  unitWord: string;
  currency: string;
  /** First month dues are charged. */
  startMonth: Month;
  unitTypes: UnitType[];
  parkingPerCar: number;
  /** Day of month after which the late fee applies (paid on/before = on time). */
  dueDay: number;
  /** Flat late fee per month that wasn't fully paid by the due day. 0 = off. */
  lateFee: number;
};

export type ChargeKind = "maintenance" | "parking" | "late";

export type ChargeLine = { month: Month; kind: ChargeKind; amount: number };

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
  settings: CollectSettings;
  units: Unit[];
  payments: Payment[];
  /** "unitId|YYYY-MM" keys whose late fee an admin waived. */
  waivedLateFees: string[];
};

// ---------------------------------------------------------------------------
// Month helpers
// ---------------------------------------------------------------------------

export function monthOf(d: Date): Month {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function addMonths(m: Month, n: number): Month {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(y, mo - 1 + n, 1);
  return monthOf(d);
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
function dueDeadline(m: Month, dueDay: number): Date {
  const [y, mo] = m.split("-").map(Number);
  const lastDay = new Date(y, mo, 0).getDate();
  return new Date(y, mo - 1, Math.min(dueDay, lastDay), 23, 59, 59, 999);
}

export function formatMoney(n: number, currency = "Rs"): string {
  return `${currency} ${Math.round(n).toLocaleString("en-PK")}`;
}

// ---------------------------------------------------------------------------
// Charges
// ---------------------------------------------------------------------------

/** Fixed monthly charges for a unit (excluding late fees). */
export function baseCharges(unit: Unit, s: CollectSettings, m: Month): ChargeLine[] {
  const type = s.unitTypes.find((t) => t.id === unit.typeId);
  const out: ChargeLine[] = [];
  if (type && type.amount > 0) out.push({ month: m, kind: "maintenance", amount: type.amount });
  if (unit.parking > 0 && s.parkingPerCar > 0)
    out.push({ month: m, kind: "parking", amount: unit.parking * s.parkingPerCar });
  return out;
}

const KIND_ORDER: Record<ChargeKind, number> = { maintenance: 0, parking: 1, late: 2 };

/**
 * All charges for a unit from startMonth through `asOf`'s month, including
 * late fees. A month gets a late fee when, at its due deadline, the payments
 * received so far didn't cover everything owed up to and including that
 * month. Payments always settle the oldest dues first.
 */
export function chargesFor(
  unit: Unit,
  state: CollectState,
  asOf: Date,
): ChargeLine[] {
  const s = state.settings;
  const payments = activePayments(state, unit.id);
  const months = monthsBetween(s.startMonth, monthOf(asOf));
  const charges: ChargeLine[] = [];
  let cumulativeCharged = 0;

  for (const m of months) {
    const base = baseCharges(unit, s, m);
    charges.push(...base);
    cumulativeCharged += base.reduce((a, c) => a + c.amount, 0);

    const deadline = dueDeadline(m, s.dueDay);
    if (s.lateFee > 0 && deadline < asOf && !state.waivedLateFees.includes(`${unit.id}|${m}`)) {
      const paidByDeadline = payments
        .filter((p) => new Date(p.at) <= deadline)
        .reduce((a, p) => a + p.amount, 0);
      if (paidByDeadline < cumulativeCharged) {
        charges.push({ month: m, kind: "late", amount: s.lateFee });
        cumulativeCharged += s.lateFee;
      }
    }
  }
  return charges.sort(
    (a, b) => a.month.localeCompare(b.month) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind],
  );
}

function activePayments(state: CollectState, unitId: string): Payment[] {
  return state.payments
    .filter((p) => p.unitId === unitId && !p.voided)
    .sort((a, b) => a.at.localeCompare(b.at));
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

/** Record a payment and return the new state plus the stored payment (the receipt). */
export function recordPayment(
  state: CollectState,
  unitId: string,
  amount: number,
  mode: "cash" | "bank",
  at: Date,
): { state: CollectState; payment: Payment } {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit) throw new Error("Unknown unit");
  if (!(amount > 0)) throw new Error("Amount must be positive");
  const before = unitStatus(unit, state, at);
  const { covered } = allocate(before.due, amount);
  const receiptNo = state.payments.reduce((a, p) => Math.max(a, p.receiptNo), 0) + 1;
  const payment: Payment = {
    id: `p${receiptNo}-${Math.random().toString(36).slice(2, 8)}`,
    receiptNo,
    unitId,
    at: at.toISOString(),
    amount,
    mode,
    covered,
    balanceAfter: before.totalDue - before.advance - amount,
  };
  return { state: { ...state, payments: [...state.payments, payment] }, payment };
}

// ---------------------------------------------------------------------------
// Receipts & export
// ---------------------------------------------------------------------------

export const KIND_LABEL: Record<ChargeKind, { en: string; ur: string; icon: string }> = {
  maintenance: { en: "Maintenance", ur: "مینٹیننس", icon: "🏠" },
  parking: { en: "Parking", ur: "پارکنگ", icon: "🚗" },
  late: { en: "Late fee", ur: "لیٹ فیس", icon: "⏰" },
};

export function receiptNoLabel(n: number): string {
  return `R-${String(n).padStart(4, "0")}`;
}

/** Self-contained receipt data, encoded into the shareable link. */
export type ReceiptData = {
  b: string; // building
  n: number; // receipt no
  u: string; // unit label
  w: string; // unit word
  r?: string; // resident name
  t: string; // ISO time
  a: number; // amount
  m: "cash" | "bank";
  c: [Month, ChargeKind, number][]; // covered
  bal: number; // balance after
  cur: string;
};

export function toReceiptData(state: CollectState, p: Payment): ReceiptData {
  const unit = state.units.find((u) => u.id === p.unitId);
  return {
    b: state.settings.name,
    n: p.receiptNo,
    u: unit?.label ?? "?",
    w: state.settings.unitWord,
    r: unit?.residentName || undefined,
    t: p.at,
    a: p.amount,
    m: p.mode,
    c: p.covered.map((c) => [c.month, c.kind, c.amount]),
    bal: p.balanceAfter,
    cur: state.settings.currency,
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

/** Roman-Urdu/English WhatsApp message — short, readable on any phone. */
export function whatsappText(d: ReceiptData, link: string): string {
  const months = [...new Set(d.c.map((c) => monthLabel(c[0])))].join(", ");
  const lines = [
    `✅ *${d.b}* — Payment received`,
    `${d.w} ${d.u} · ${months}`,
    `Amount: *${formatMoney(d.a, d.cur)}* (${d.m === "cash" ? "Cash" : "Bank"})`,
    d.bal > 0
      ? `Remaining: ${formatMoney(d.bal, d.cur)}`
      : d.bal < 0
        ? `Advance: ${formatMoney(-d.bal, d.cur)}`
        : `Nothing remaining 👍`,
    `Receipt ${receiptNoLabel(d.n)}: ${link}`,
  ];
  return lines.join("\n");
}

export function whatsappHref(phone: string | undefined, text: string): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** One row per receipt, with the charge breakdown in columns — opens directly in Excel. */
export function paymentsCsv(state: CollectState): string {
  const header = [
    "Receipt No",
    "Date",
    state.settings.unitWord,
    "Resident",
    "Months",
    "Maintenance",
    "Parking",
    "Late Fee",
    "Advance",
    "Total",
    "Mode",
    "Status",
  ];
  const rows = [...state.payments]
    .sort((a, b) => a.receiptNo - b.receiptNo)
    .map((p) => {
      const u = state.units.find((x) => x.id === p.unitId);
      const sum = (k: ChargeKind) =>
        p.covered.filter((c) => c.kind === k).reduce((a, c) => a + c.amount, 0);
      const coveredTotal = p.covered.reduce((a, c) => a + c.amount, 0);
      return [
        receiptNoLabel(p.receiptNo),
        p.at.slice(0, 10),
        u?.label ?? "",
        u?.residentName ?? "",
        [...new Set(p.covered.map((c) => monthLabel(c.month)))].join(" + "),
        sum("maintenance"),
        sum("parking"),
        sum("late"),
        p.amount - coveredTotal,
        p.amount,
        p.mode === "cash" ? "Cash" : "Bank",
        p.voided ? "Cancelled" : "OK",
      ];
    });
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
}

// ---------------------------------------------------------------------------
// Building layout generator
// ---------------------------------------------------------------------------

/**
 * Generate units for a floor-numbered building: floor 1 → 101, 102, …;
 * floor 2 → 201, … `typeAt[i]` is the type of position i+1 on every floor.
 * Existing units with the same label keep their id, cars, phone and name, so
 * regenerating never breaks the link to past receipts.
 */
export function generateUnits(opts: {
  floors: number;
  perFloor: number;
  typeAt: string[];
  existing?: Unit[];
}): Unit[] {
  const { floors, perFloor, typeAt, existing = [] } = opts;
  const out: Unit[] = [];
  for (let f = 1; f <= floors; f++) {
    for (let p = 1; p <= perFloor; p++) {
      const label = `${f}${String(p).padStart(2, "0")}`;
      const prev = existing.find((u) => u.label === label);
      out.push({
        id: prev?.id ?? `u${label}`,
        label,
        group: String(f),
        typeId: typeAt[p - 1] ?? typeAt[0],
        parking: prev?.parking ?? 0,
        phone: prev?.phone,
        residentName: prev?.residentName,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Example building (placeholder numbers until real ones arrive)
// ---------------------------------------------------------------------------

export function exampleState(today = new Date()): CollectState {
  const cur = monthOf(today);
  const settings: CollectSettings = {
    name: "Our Building",
    unitWord: "Flat",
    currency: "Rs",
    startMonth: addMonths(cur, -2),
    unitTypes: [
      { id: "small", name: "Small flat", amount: 3000 },
      { id: "big", name: "Big flat", amount: 5000 },
    ],
    parkingPerCar: 1000,
    dueDay: 10,
    lateFee: 500,
  };
  // Real layout: 9 floors × 8 flats (101–908); positions 4 and 5 are small.
  // Car counts are PLACEHOLDERS — set the real ones per flat in setup.
  const typeAt = ["big", "big", "big", "small", "small", "big", "big", "big"];
  const units = generateUnits({ floors: 9, perFloor: 8, typeAt }).map((u, i) => ({
    ...u,
    parking: u.typeId === "small" ? (i % 4 === 0 ? 1 : 0) : i % 5 === 0 ? 2 : i % 3 === 0 ? 0 : 1,
  }));
  let state: CollectState = { settings, units, payments: [], waivedLateFees: [] };

  // Some history: most flats paid the two previous months on time; a few didn't.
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
  // This month: a handful already paid.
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
  for (const m of monthsBetween(state.settings.startMonth, monthOf(asOf))) {
    out[m] = {
      charged: charges.filter((c) => c.month === m).reduce((a, c) => a + c.amount, 0),
      due: remaining.filter((c) => c.month === m).reduce((a, c) => a + c.amount, 0),
      lateDue: remaining.some((c) => c.month === m && c.kind === "late"),
    };
  }
  return out;
}
