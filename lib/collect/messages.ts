/** WhatsApp texts. Sent with wa.me links (free, one tap) — no WhatsApp API needed. */

import { fingerprint, type StatementSnapshot } from "./documents";
import { formatMoney, monthLabel } from "./ledger";
import {
  OPENING_RULE_ID,
  receiptMethodName,
  type CollectConfig,
  type OneTimeCollection,
  type Pricing,
  type ReceiptSnapshot,
} from "./types";

/**
 * A pricing in one plain sentence, so the admin can check it reads right.
 * `per` is " a month" for monthly charges and "" for one-time collections.
 */
export function describePricing(p: Pricing, c: CollectConfig, per = " a month"): string {
  const m = (n: number) => formatMoney(n, c.currency);
  const w = c.unitWord.toLowerCase();
  if (p.kind === "fixed") return `Every ${w} pays ${m(p.amount)}${per}.`;
  const field = c.fields.find((f) => f.id === p.fieldId);
  if (!field) return "Pick which detail decides the amount.";
  if (p.kind === "by_choice") {
    if (field.type !== "choice") return "Pick a choice detail.";
    return `${field.name}: ${field.options.map((o) => `${o.name} ${m(p.amounts[o.id] ?? 0)}`).join(" · ")}.`;
  }
  if (field.type === "yesno") return `${m(p.amount)}${per} for each ${w} with ${field.name}: Yes.`;
  if (field.type !== "number") return "Pick a number or yes / no detail.";
  const what = field.name.toLowerCase();
  return p.free > 0
    ? `${m(p.amount)}${per} for each of ${what} after the first ${p.free} (included).`
    : `${m(p.amount)}${per} × ${what}.`;
}

/** Announcement for the building / committee WhatsApp group when a one-time collection starts. */
export function collectionMessage(orgName: string, col: OneTimeCollection, c: CollectConfig): string {
  return [
    `📢 *${orgName}* — one-time collection`,
    `${col.icon} *${col.name}*`,
    col.note ? `Why: ${col.note}` : null,
    describePricing(col.pricing, c, ""),
    `Please pay it with your ${monthLabel(col.month, "long")} dues. It is only this once.`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function receiptMessage(s: ReceiptSnapshot, hash: string, link: string): string {
  const months = [...new Set(s.lines.filter((l) => l.r !== OPENING_RULE_ID).map((l) => monthLabel(l.m)))].join(", ");
  const old = s.lines.some((l) => l.r === OPENING_RULE_ID);
  return [
    `✅ *${s.org}* — ${formatMoney(s.amount, s.currency)} received`,
    `${s.unitWord} ${s.unit}${months ? ` · ${months}` : ""}${old ? " · old dues" : ""} · ${receiptMethodName(s)}`,
    s.balanceAfter > 0
      ? `Remaining: ${formatMoney(s.balanceAfter, s.currency)}`
      : s.balanceAfter < 0
        ? `Advance: ${formatMoney(-s.balanceAfter, s.currency)}`
        : `Balance: Nil 👍`,
    `Receipt ${s.no} · ${fingerprint(hash)}`,
    link,
  ].join("\n");
}

export function reminderMessage(s: StatementSnapshot, link: string, lateFee?: { amount: number; afterDay: number }): string {
  const months = [...new Set(s.due.map((d) => (d.old ? "old dues" : monthLabel(d.m))))].join(", ");
  return [
    `Assalam o Alaikum${s.resident ? ` ${s.resident}` : ""},`,
    `${s.org} — ${s.unitWord} ${s.unit}: *${formatMoney(s.balance, s.currency)}* due${months ? ` (${months})` : ""}.`,
    lateFee && lateFee.amount > 0
      ? `A late fee of ${formatMoney(lateFee.amount, s.currency)} applies after the ${lateFee.afterDay}th.`
      : null,
    `Statement: ${link}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function whatsappHref(phone: string | undefined, text: string): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
