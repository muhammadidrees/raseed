import { BonusMeta, InvoiceItem } from "../types";

/**
 * First payout month (0-11) of a quarter's bonus: the quarter's own first
 * month, counting quarters from `q1StartMonth` (0 = January).
 */
function firstPayoutMonth(quarter: number, q1StartMonth: number): number {
  return (q1StartMonth + (quarter - 1) * 3) % 12;
}

/** Quarter (1-4) that `date` falls in when Q1 starts in `q1StartMonth`. */
export function quarterOf(date: Date, q1StartMonth: number): number {
  return Math.floor(((date.getMonth() - q1StartMonth + 12) % 12) / 3) + 1;
}

/**
 * Short label for the months a quarter's bonus is paid out in, e.g.
 *   describePayoutWindow(4, 3) -> "Oct–Dec"
 * Shown next to the quarter in the UI so the payout window is visible when
 * picking a quarter.
 */
export function describePayoutWindow(
  quarter: number,
  months: number,
  q1StartMonth = 0,
): string {
  const first = firstPayoutMonth(quarter, q1StartMonth);
  const last = (first + Math.max(months || 1, 1) - 1) % 12;
  const short = (month: number) =>
    new Date(2000, month, 1).toLocaleString("default", { month: "short" });
  return first === last ? short(first) : `${short(first)}–${short(last)}`;
}

/**
 * Compute which installment (1..N) of a quarterly bonus falls on `invoiceDate`.
 * The quarter names the months the bonus is paid out in, counted from the
 * month Q1 starts in (companies differ, so it's a per-item setting):
 *   Q1 starts in January -> Q1 Jan-Mar, Q2 Apr-Jun, Q3 Jul-Sep, Q4 Oct-Dec
 *   Q1 starts in April   -> Q1 Apr-Jun, Q2 Jul-Sep, Q3 Oct-Dec, Q4 Jan-Mar
 * A spread longer than 3 months runs on past the quarter (Q4 over 6 months
 * with a January start ends in March of the next year).
 *
 * If the invoice month falls outside the payout window the installment is
 * clamped and `outsideWindow` is set to true so the UI can flag it.
 */
export function computeBonusInstallment(
  invoiceDate: Date,
  quarter: number,
  months: number,
  q1StartMonth = 0,
): { installment: number; outsideWindow: boolean } {
  let offset =
    invoiceDate.getMonth() - firstPayoutMonth(quarter, q1StartMonth);
  if (offset < 0) offset += 12;
  const raw = offset + 1;
  const safeMonths = Math.max(months, 1);
  const clamped = Math.min(Math.max(raw, 1), safeMonths);
  return { installment: clamped, outsideWindow: raw !== clamped };
}

/**
 * Build the display description for a bonus item using its stored metadata
 * and the current invoice date, e.g.
 *   "Q3 Team Bonus Payout Engineering 1/3 - July"
 */
export function describeBonus(
  meta: BonusMeta,
  invoiceDate: Date,
): { description: string; outsideWindow: boolean } {
  const { installment, outsideWindow } = computeBonusInstallment(
    invoiceDate,
    meta.quarter,
    meta.months,
    meta.q1StartMonth ?? 0,
  );
  const monthName = new Date(invoiceDate).toLocaleString("default", {
    month: "long",
  });
  const description = `Q${meta.quarter} Team Bonus Payout ${meta.team} ${installment}/${meta.months} - ${monthName}`;
  return { description, outsideWindow };
}

/**
 * Resolve the description to render for an invoice item.
 * - Modern bonus items (with bonusMeta) are computed dynamically from the
 *   invoice date so switching months auto-updates the installment & month,
 *   matching the "worry-free" invoicing ethos.
 * - Legacy bonus items (pre-metadata) fall back to their stored description.
 * - Everything else uses its stored description as-is.
 */
export function resolveItemDescription(
  item: InvoiceItem,
  invoiceDate: Date,
): { description: string; outsideWindow: boolean } {
  if (item.isBonusPayout && item.bonusMeta) {
    return describeBonus(item.bonusMeta, invoiceDate);
  }
  return { description: item.description, outsideWindow: false };
}

/**
 * Reverse the bonus description format string back into BonusMeta so items
 * saved before we introduced structured metadata can be auto-migrated on
 * load without any user action.
 *
 * Matches e.g. "Q3 Team Bonus Payout Engineering 1/3 - July".
 * The team is captured non-greedily so multi-word teams ("Data Platform")
 * still work. The month is discarded — it's re-derived from the invoice date.
 */
const BONUS_DESCRIPTION_REGEX =
  /^Q([1-4]) Team Bonus Payout (.+?) (\d+)\/(\d+) - .+$/;

export function tryParseBonusMeta(description: string): BonusMeta | null {
  const m = description.match(BONUS_DESCRIPTION_REGEX);
  if (!m) return null;
  const quarter = Number(m[1]);
  const team = m[2].trim();
  const months = Number(m[4]);
  if (!team || !Number.isFinite(months) || months < 1) return null;
  return { quarter, team, months };
}
