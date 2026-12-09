/**
 * Starting templates: the same engine set up for different kinds of
 * organization (DESIGN.md §6.1 step 1, §15.3). A template only pre-fills
 * words, details, charges and payment methods — the admin changes any of it
 * in Settings. The demo's Reset menu builds each one with a little history.
 */

import { exampleOrg, DEMO_MEMBERS } from "./example";
import { addMonths, bringUpToDate, cashInHand, confirmHandover, defaultMethods, emptyOrg, monthOf, recordPayment, unitStatus } from "./ledger";
import type { CollectConfig, Month, OrgData, PaymentMode, Unit } from "./types";

export type TemplateId = "building" | "committee" | "academy";

export const TEMPLATES: { id: TemplateId; icon: string; name: string; description: string }[] = [
  { id: "building", icon: "🏢", name: "Apartment building", description: "Maintenance by flat size, extra parking slot, late fee" },
  { id: "committee", icon: "🤝", name: "Committee (BC)", description: "Same monthly share for every member, JazzCash allowed" },
  { id: "academy", icon: "🎓", name: "Academy / tuition", description: "Fee by level, optional van, parents choose what they pay" },
];

const NAMES = ["Ayesha", "Bilal", "Hira", "Usman", "Sana", "Hamza", "Mehwish", "Ali", "Zainab", "Fahad", "Maryam", "Saad",
  "Iqra", "Omer", "Rabia", "Talha", "Nida", "Asad"];

function committeeConfig(today: Date): CollectConfig {
  return {
    unitWord: "Member",
    groupWord: "Group",
    currency: "Rs",
    startMonth: addMonths(monthOf(today), -1),
    fields: [],
    charges: [{ id: "share", name: "Committee share", icon: "🤝", kind: "fixed", amount: 10000 }],
    lateFee: { enabled: false, mode: "automatic", amount: 0, afterDay: 10, name: "Late fee", icon: "⏰" },
    methods: defaultMethods().map((m) => (m.id === "jazzcash" ? { ...m, enabled: true, collectors: "yes" as const } : m)),
    chooseLines: false,
  };
}

function academyConfig(today: Date): CollectConfig {
  return {
    unitWord: "Student",
    groupWord: "Class",
    currency: "Rs",
    startMonth: addMonths(monthOf(today), -1),
    fields: [
      {
        id: "level",
        name: "Level",
        icon: "🎓",
        type: "choice",
        options: [
          { id: "junior", name: "Junior (1–5)" },
          { id: "senior", name: "Senior (6–10)" },
        ],
      },
      { id: "van", name: "Van service", icon: "🚐", type: "yesno" },
    ],
    charges: [
      { id: "tuition", name: "Tuition", icon: "🎓", kind: "by_choice", fieldId: "level", amounts: { junior: 4000, senior: 6000 } },
      { id: "van", name: "Van", icon: "🚐", kind: "per_count", fieldId: "van", amount: 3000, free: 0 },
    ],
    lateFee: { enabled: true, mode: "approval", amount: 300, afterDay: 10, name: "Late fee", icon: "⏰" },
    methods: defaultMethods().map((m) => (m.id === "easypaisa" ? { ...m, enabled: true } : m)),
    chooseLines: true,
  };
}

/** Last month fully paid and handed over, some of this month paid — enough to make the screens look alive. */
function seedSimple(org: OrgData, now: Date, paidNow: (u: Unit, i: number) => PaymentMode | null) {
  const [admin, collector] = org.members;
  const cur = monthOf(now);
  const day = (m: Month, d: number) => {
    const [y, mo] = m.split("-").map(Number);
    return new Date(y, mo - 1, d, 11);
  };
  const last = addMonths(cur, -1);
  bringUpToDate(org, day(last, 1));
  for (const u of org.units) {
    const amt = unitStatus(org, u.id, day(last, 5)).totalDue;
    if (amt > 0) recordPayment(org, collector, { unitId: u.id, amount: amt, mode: "cash" }, day(last, 5));
  }
  // Last month's cash was handed over, so "cash in hand" starts with this month only.
  const held = cashInHand(org, collector.id);
  if (held > 0) confirmHandover(org, admin, collector.id, held, day(last, 25));
  if (now.getDate() >= 2) {
    bringUpToDate(org, day(cur, 1));
    org.units.forEach((u, i) => {
      const mode = paidNow(u, i);
      const amt = unitStatus(org, u.id, day(cur, 1)).totalDue;
      // Non-cash payments are recorded by the treasurer, so every method's policy allows them.
      if (mode && amt > 0) recordPayment(org, mode === "cash" ? collector : admin, { unitId: u.id, amount: amt, mode }, day(cur, 1));
    });
  }
  bringUpToDate(org, now);
}

/** A template with a little history (sample people, payments and receipts), named `name` if given. */
export function templateOrg(id: TemplateId, now = new Date(), name?: string): OrgData {
  if (id === "building") return exampleOrg(now, name);
  const members = DEMO_MEMBERS.map((m) => ({ ...m }));

  if (id === "committee") {
    const org = emptyOrg({ id: "org-demo", slug: "demo", name: name ?? "Friends Committee", config: committeeConfig(now), members });
    org.units = NAMES.slice(0, 12).map((name, i) => ({
      id: `m${i + 1}`,
      label: String(i + 1),
      residentName: name,
      values: {},
    }));
    seedSimple(org, now, (_, i) => (i < 5 ? "cash" : i < 8 ? "jazzcash" : null));
    return org;
  }

  const org = emptyOrg({ id: "org-demo", slug: "demo", name: name ?? "Al-Noor Academy", config: academyConfig(now), members });
  const classes = ["4", "5", "6", "7"];
  org.units = classes.flatMap((cls, c) =>
    Array.from({ length: 5 }, (_, i): Unit => ({
      id: `s${cls}-${i + 1}`,
      label: `${cls}-${String(i + 1).padStart(2, "0")}`,
      group: cls,
      residentName: NAMES[(c * 5 + i) % NAMES.length],
      values: { level: Number(cls) <= 5 ? "junior" : "senior", van: (c + i) % 3 === 0 },
    })),
  );
  seedSimple(org, now, (_, i) => (i % 3 === 0 ? "cash" : i % 4 === 1 ? "bank" : null));
  return org;
}

export const isTemplateId = (x: unknown): x is TemplateId => TEMPLATES.some((t) => t.id === x);

/**
 * First start of Collect for a real organization (server setup screen).
 * `sample`: the template with its example history, to try things out (can be
 * wiped later). Otherwise only the template's settings, starting this month,
 * with no units — the owner adds them on the Units tab.
 */
export function startingOrg(
  template: TemplateId,
  org: { id: string; slug: string; name: string },
  opts: { sample: boolean },
  now = new Date(),
): OrgData {
  const base = templateOrg(template, now, org.name);
  if (opts.sample) return { ...base, id: org.id, slug: org.slug, name: org.name };
  return emptyOrg({ ...org, config: { ...base.config, startMonth: monthOf(now) }, members: [] });
}
