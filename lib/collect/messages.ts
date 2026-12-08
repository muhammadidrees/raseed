/** WhatsApp texts. Sent with wa.me links (free, one tap) — no WhatsApp API needed. */

import { fingerprint, type StatementSnapshot } from "./documents";
import { formatMoney, monthLabel } from "./ledger";
import { OPENING_RULE_ID, type ReceiptSnapshot } from "./types";

export function receiptMessage(s: ReceiptSnapshot, hash: string, link: string): string {
  const months = [...new Set(s.lines.filter((l) => l.r !== OPENING_RULE_ID).map((l) => monthLabel(l.m)))].join(", ");
  const old = s.lines.some((l) => l.r === OPENING_RULE_ID);
  return [
    `✅ *${s.org}* — ${formatMoney(s.amount, s.currency)} received`,
    `${s.unitWord} ${s.unit}${months ? ` · ${months}` : ""}${old ? " · old dues" : ""} · ${s.mode === "cash" ? "Cash" : "Bank"}`,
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
