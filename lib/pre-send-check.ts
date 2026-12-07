/**
 * Pre-send check — catches the mistakes that get a contractor invoice bounced
 * back by the client's accounts-payable team (and the payment delayed).
 *
 * Pure function over the same saved data the PDF is rendered from, so what we
 * check is exactly what ends up in the file. Runs entirely in the browser;
 * nothing is sent anywhere (consistent with the localStorage privacy model).
 */
import type {
  BankInfo,
  CompanyInfo,
  InvoiceData,
  PersonalInfo,
} from "@/app/types";
import type {
  InvoiceTemplateConfig,
  TemplateFieldDefinition,
} from "@/lib/invoice-template";

export type CheckLevel = "error" | "warning" | "ok";

export type CheckResult = {
  id: string;
  level: CheckLevel;
  title: string;
  detail?: string;
};

export type PreSendReport = {
  results: CheckResult[];
  errors: number;
  warnings: number;
};

// ---------------------------------------------------------------------------
// Format validators (exported for unit tests / a future standalone checker)
// ---------------------------------------------------------------------------

/** Official IBAN lengths by country (SWIFT IBAN registry). */
const IBAN_LENGTHS: Record<string, number> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22,
  BI: 27, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DJ: 27,
  DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FK: 18, FO: 18, FR: 27,
  GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28, HR: 21, HU: 28, IE: 22,
  IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32,
  LI: 21, LT: 20, LU: 20, LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19,
  MN: 20, MR: 27, MT: 31, MU: 30, NI: 28, NL: 18, NO: 15, OM: 23, PK: 24,
  PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24, SC: 31,
  SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25, SV: 28, TL: 23,
  TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20, YE: 30,
};

export type IbanValidation =
  | { valid: true; country: string; formatted: string }
  | { valid: false; reason: string };

export function validateIban(raw: string): IbanValidation {
  const iban = raw.replace(/[\s-]/g, "").toUpperCase();
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]+$/.test(iban)) {
    return {
      valid: false,
      reason:
        "An IBAN starts with a 2-letter country code and 2 check digits, e.g. DE89 3704 …",
    };
  }
  const country = iban.slice(0, 2);
  const expected = IBAN_LENGTHS[country];
  if (expected === undefined) {
    return { valid: false, reason: `"${country}" isn't a country that uses IBANs.` };
  }
  if (iban.length !== expected) {
    return {
      valid: false,
      reason: `${country} IBANs are ${expected} characters; this one has ${iban.length}. A character is probably missing or extra.`,
    };
  }
  // ISO 13616 mod-97: move first 4 chars to end, letters -> 10..35.
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const v = ch >= "A" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) remainder = (remainder * 10 + Number(d)) % 97;
  }
  if (remainder !== 1) {
    return {
      valid: false,
      reason:
        "The check digits don't match — there's a typo somewhere. Copy it again from your bank app.",
    };
  }
  return {
    valid: true,
    country,
    formatted: iban.replace(/(.{4})/g, "$1 ").trim(),
  };
}

/** SWIFT/BIC: 4 bank letters, 2 country letters, 2 location chars, optional 3 branch chars. */
export function isValidBic(raw: string): boolean {
  const bic = raw.replace(/\s/g, "").toUpperCase();
  return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic);
}

/** US ABA routing number: 9 digits with a 3-7-1 weighted checksum. */
export function isValidAbaRouting(raw: string): boolean {
  const n = raw.replace(/[\s-]/g, "");
  if (!/^\d{9}$/.test(n)) return false;
  const d = n.split("").map(Number);
  const sum =
    3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8]);
  return sum % 10 === 0;
}

export function isValidEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw.trim());
}

// ---------------------------------------------------------------------------
// Field kind detection — bank/contractor fields are admin-defined, so we
// recognise them by id or label rather than a fixed schema.
// ---------------------------------------------------------------------------

type FieldKind = "iban" | "bic" | "routing" | "email" | null;

function fieldKind(f: TemplateFieldDefinition): FieldKind {
  const s = `${f.id} ${f.label}`.toLowerCase();
  if (/\biban\b/.test(s)) return "iban";
  if (/\b(bic|swift)\b/.test(s)) return "bic";
  if (/\b(routing|aba)\b/.test(s)) return "routing";
  if (/\be-?mail\b/.test(s)) return "email";
  return null;
}

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

export function runPreSendCheck(input: {
  personal: PersonalInfo;
  bank: BankInfo;
  company: CompanyInfo;
  invoice: InvoiceData;
  config: InvoiceTemplateConfig;
  /** Section names with unsaved edits (they won't be in the PDF). */
  unsavedSections?: string[];
}): PreSendReport {
  const { personal, bank, company, invoice, config } = input;
  const results: CheckResult[] = [];
  const add = (r: CheckResult) => results.push(r);
  const val = (rec: Record<string, string>, id: string) =>
    (rec[id] ?? "").trim();

  // 1. Unsaved edits — the #1 "but I fixed that!" mistake.
  const unsaved = input.unsavedSections ?? [];
  if (unsaved.length > 0) {
    add({
      id: "unsaved",
      level: "error",
      title: `Unsaved changes in ${unsaved.join(", ")}`,
      detail: "Press Save in that section first, or the PDF will have the old values.",
    });
  }

  // 2. Required fields.
  const missing = (fields: TemplateFieldDefinition[], rec: Record<string, string>) =>
    fields.filter((f) => f.required && !val(rec, f.id)).map((f) => f.label || f.id);

  if (config.contractorFields.length > 0) {
    const m = missing(config.contractorFields, personal);
    add(
      m.length
        ? {
            id: "personal-required",
            level: "error",
            title: "Your details are incomplete",
            detail: `Missing: ${m.join(", ")}.`,
          }
        : { id: "personal-required", level: "ok", title: "Your details are complete" },
    );
  }

  if (config.bankFields.length > 0) {
    const m = missing(config.bankFields, bank);
    add(
      m.length
        ? {
            id: "bank-required",
            level: "error",
            title: "Payment details are incomplete",
            detail: `Missing: ${m.join(", ")}. Without these you can't be paid.`,
          }
        : { id: "bank-required", level: "ok", title: "Payment details are complete" },
    );
  }

  if (!company.name.trim()) {
    add({
      id: "billed-to",
      level: "error",
      title: "No client in “Billed To”",
      detail: "Add the company you're invoicing.",
    });
  } else {
    add({ id: "billed-to", level: "ok", title: `Billed to ${company.name.trim()}` });
  }

  // 3. Format checks on recognised fields (only when filled — emptiness is covered above).
  const formatFields: Array<[TemplateFieldDefinition, Record<string, string>]> = [
    ...config.bankFields.map((f) => [f, bank] as [TemplateFieldDefinition, BankInfo]),
    ...config.contractorFields.map(
      (f) => [f, personal] as [TemplateFieldDefinition, PersonalInfo],
    ),
  ];
  for (const [f, rec] of formatFields) {
    const v = val(rec, f.id);
    if (!v) continue;
    const label = f.label || f.id;
    switch (fieldKind(f)) {
      case "iban": {
        const r = validateIban(v);
        add(
          r.valid
            ? { id: `fmt-${f.id}`, level: "ok", title: `${label} is valid (${r.country})` }
            : { id: `fmt-${f.id}`, level: "error", title: `${label} looks wrong`, detail: r.reason },
        );
        break;
      }
      case "bic":
        add(
          isValidBic(v)
            ? { id: `fmt-${f.id}`, level: "ok", title: `${label} format is valid` }
            : {
                id: `fmt-${f.id}`,
                level: "warning",
                title: `${label} doesn't look like a SWIFT/BIC code`,
                detail: "These are 8 or 11 characters, e.g. DEUTDEFF or DEUTDEFF500.",
              },
        );
        break;
      case "routing":
        add(
          isValidAbaRouting(v)
            ? { id: `fmt-${f.id}`, level: "ok", title: `${label} is valid` }
            : {
                id: `fmt-${f.id}`,
                level: "warning",
                title: `${label} fails the US routing-number check`,
                detail: "US routing numbers are 9 digits with a built-in checksum. Double-check it (ignore this if it isn't a US account).",
              },
        );
        break;
      case "email":
        if (!isValidEmail(v)) {
          add({
            id: `fmt-${f.id}`,
            level: "warning",
            title: `${label} doesn't look like an email address`,
          });
        }
        break;
    }
  }

  // 4. Line items.
  const items = invoice.items;
  const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0);
  const blankDesc = items.filter((i) => !i.isBonusPayout && !i.description.trim());
  const zeroLines = items.filter((i) => i.price * i.quantity === 0);
  const negative = items.filter((i) => i.price < 0 || i.quantity < 0);

  if (items.length === 0 || subtotal <= 0) {
    add({
      id: "total",
      level: "error",
      title: "The invoice total is zero",
      detail: "Add at least one line item with a rate and quantity.",
    });
  } else {
    add({ id: "total", level: "ok", title: "Invoice has a total" });
  }
  if (blankDesc.length > 0) {
    add({
      id: "item-desc",
      level: "error",
      title: `${blankDesc.length} line item${blankDesc.length > 1 ? "s have" : " has"} no description`,
      detail: "Clients reject lines they can't match to work, e.g. “Software development — March”.",
    });
  }
  if (negative.length > 0) {
    add({
      id: "item-negative",
      level: "warning",
      title: "A line item has a negative rate or quantity",
      detail: "If it's a discount or credit, say so in the description.",
    });
  }
  if (zeroLines.length > 0 && subtotal > 0) {
    add({
      id: "item-zero",
      level: "warning",
      title: `${zeroLines.length} line item${zeroLines.length > 1 ? "s total" : " totals"} 0`,
      detail: "Remove empty rows so the invoice looks clean.",
    });
  }
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const i of items) {
    const key = `${i.description.trim().toLowerCase()}|${i.price}|${i.quantity}`;
    if (!i.description.trim()) continue;
    if (seen.has(key)) dupes.add(i.description.trim());
    seen.add(key);
  }
  if (dupes.size > 0) {
    add({
      id: "item-dupe",
      level: "warning",
      title: "Possible duplicate line",
      detail: `“${[...dupes].join("”, “")}” appears more than once with the same amount.`,
    });
  }

  // 5. Dates & terms.
  if (invoice.dueTerms === "custom" && !invoice.customDueDays) {
    add({
      id: "terms",
      level: "warning",
      title: "Custom payment terms have no number of days",
      detail: "The invoice will show a due date equal to the issue date.",
    });
  }
  const { periodStart, periodEnd } = invoice;
  if ((periodStart && !periodEnd) || (!periodStart && periodEnd)) {
    add({
      id: "period",
      level: "warning",
      title: "Billing period is only half filled in",
      detail: "It won't be printed unless both start and end dates are set.",
    });
  } else if (periodStart && periodEnd && periodEnd < periodStart) {
    add({
      id: "period",
      level: "error",
      title: "Billing period ends before it starts",
    });
  } else if (periodStart && periodEnd) {
    add({ id: "period", level: "ok", title: "Billing period is set" });
  }

  const errors = results.filter((r) => r.level === "error").length;
  const warnings = results.filter((r) => r.level === "warning").length;
  // Problems first, then warnings, then passes.
  const order: Record<CheckLevel, number> = { error: 0, warning: 1, ok: 2 };
  results.sort((a, b) => order[a.level] - order[b.level]);
  return { results, errors, warnings };
}
