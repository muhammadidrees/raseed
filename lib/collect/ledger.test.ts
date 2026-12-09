import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { sha256Hex } from "./sha256";
import { contentHash, decodeSharedReceipt, encodeShared, fingerprint } from "./documents";
import {
  CollectError,
  allStatuses,
  bringUpToDate,
  cancelReceipt,
  cashInHand,
  closeCollection,
  collectionProgress,
  confirmHandover,
  createCollection,
  confirmPendingPayment,
  decideLateFee,
  defaultMethods,
  emptyOrg,
  lateFeeCandidates,
  methodsFor,
  migrateOrgData,
  monthlyLines,
  receiptRecord,
  receiptsCsv,
  recordPayment,
  repriceMonth,
  ruleAmount,
  setOpeningBalance,
  unitStatus,
  verifyChain,
  waiveCharge,
} from "./ledger";
import { exampleOrg } from "./example";
import { TEMPLATES, templateOrg } from "./templates";
import { receiptMethodName, type ChargeRule, type CollectConfig, type Member, type MethodPolicy, type OrgData, type Unit } from "./types";

const admin: Member = { id: "a", name: "Treasurer", role: "owner" };
const rafiq: Member = { id: "r", name: "Rafiq", role: "collector" };
const d = (s: string) => new Date(s);

function org(over: Partial<CollectConfig> = {}): OrgData {
  const config: CollectConfig = {
    unitWord: "Flat",
    groupWord: "Floor",
    currency: "Rs",
    startMonth: "2026-10",
    fields: [
      { id: "size", name: "Size", icon: "📐", type: "choice", options: [{ id: "big", name: "Big" }] },
      { id: "cars", name: "Cars", icon: "🚗", type: "number" },
    ],
    charges: [
      { id: "m", name: "Maintenance", icon: "🏠", kind: "by_choice", fieldId: "size", amounts: { big: 5000 } },
      { id: "p", name: "Parking", icon: "🚗", kind: "per_count", fieldId: "cars", amount: 1000, free: 0 },
    ],
    lateFee: { enabled: true, mode: "automatic", amount: 500, afterDay: 10, name: "Late fee", icon: "⏰" },
    methods: defaultMethods().map((m) => (m.id === "bank" ? { ...m, collectors: "check" as const } : m)),
    chooseLines: false,
    ...over,
  };
  const o = emptyOrg({ id: "o", slug: "o", name: "Test Building", config, members: [admin, rafiq] });
  o.units = [
    { id: "u1", label: "101", group: "1", values: { size: "big", cars: 1 } },
    { id: "u2", label: "102", group: "1", values: { size: "big" } },
  ];
  return o;
}

const NO_LATE_FEE = { enabled: false, mode: "automatic" as const, amount: 0, afterDay: 10, name: "Late fee", icon: "⏰" };

function setMethod(o: OrgData, id: string, patch: { enabled?: boolean; collectors?: MethodPolicy }) {
  o.config.methods = o.config.methods.map((m) => (m.id === id ? { ...m, ...patch } : m));
}

const unit = (values: Unit["values"]): Unit => ({ id: "x", label: "x", values });

describe("sha256", () => {
  it("matches node crypto", () => {
    for (const s of ["", "abc", "رسید ✓".repeat(30), "x".repeat(64)])
      expect(sha256Hex(s)).toBe(createHash("sha256").update(s).digest("hex"));
  });
});

describe("posting", () => {
  it("posts each month once with the rules in force then", () => {
    const o = org();
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    bringUpToDate(o, d("2026-10-03T10:00:00")); // idempotent
    expect(unitStatus(o, "u1", d("2026-10-03T10:00:00")).totalDue).toBe(6000);
    // Price rise in November must not touch October.
    (o.config.charges[0] as { amounts: Record<string, number> }).amounts.big = 6000;
    bringUpToDate(o, d("2026-11-02T10:00:00"));
    const s = unitStatus(o, "u1", d("2026-11-02T10:00:00"));
    expect(s.due.filter((l) => l.month === "2026-10").reduce((a, l) => a + l.amount, 0)).toBe(6000 + 500); // + late fee
    expect(s.due.filter((l) => l.month === "2026-11").reduce((a, l) => a + l.amount, 0)).toBe(7000);
  });

  it("reprices the current month only for units that paid nothing towards it", () => {
    const o = org();
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    recordPayment(o, rafiq, { unitId: "u1", amount: 1000, mode: "cash" }, d("2026-10-03T10:00:00"));
    (o.config.charges[0] as { amounts: Record<string, number> }).amounts.big = 4000;
    expect(repriceMonth(o, "2026-10", d("2026-10-04T10:00:00"))).toBe(1);
    expect(unitStatus(o, "u2", d("2026-10-04T10:00:00")).totalDue).toBe(4000);
    expect(unitStatus(o, "u1", d("2026-10-04T10:00:00")).totalDue).toBe(5000); // unchanged: 6000 − 1000
  });
});

describe("payments", () => {
  it("settles the oldest dues first and turns overpayment into advance", () => {
    const o = org();
    setOpeningBalance(o, "u2", 2000, admin.id, d("2026-10-01T09:00:00"));
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    const p = recordPayment(o, rafiq, { unitId: "u2", amount: 8000, mode: "cash" }, d("2026-10-02T11:00:00"));
    const r = receiptRecord(o, o.documents.find((x) => x.id === p.docId)!);
    expect(r.snapshot.lines.map((l) => [l.r, l.amount])).toEqual([
      ["opening", 2000],
      ["m", 5000],
    ]);
    expect(r.snapshot.advance).toBe(1000);
    expect(r.snapshot.balanceAfter).toBe(-1000);
    expect(r.snapshot.paidUpTo).toBe("2026-10");
  });

  it("never creates two receipts for a retried request", () => {
    const o = org();
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    const a = recordPayment(o, rafiq, { unitId: "u1", amount: 6000, mode: "cash", requestId: "x1" }, d("2026-10-02T11:00:00"));
    const b = recordPayment(o, rafiq, { unitId: "u1", amount: 6000, mode: "cash", requestId: "x1" }, d("2026-10-02T11:00:05"));
    expect(b.id).toBe(a.id);
    expect(o.documents).toHaveLength(1);
  });

  it("applies the bank policy", () => {
    const o = org();
    setMethod(o, "bank", { collectors: "admins" });
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    expect(() => recordPayment(o, rafiq, { unitId: "u1", amount: 100, mode: "bank" }, d("2026-10-02T11:00:00"))).toThrow(CollectError);
    setMethod(o, "bank", { collectors: "check" });
    const p = recordPayment(o, rafiq, { unitId: "u1", amount: 6000, mode: "bank" }, d("2026-10-02T11:00:00"));
    expect(p.status).toBe("pending");
    expect(o.documents).toHaveLength(0);
    expect(unitStatus(o, "u1", d("2026-10-02T12:00:00")).pendingAmount).toBe(6000);
    confirmPendingPayment(o, admin, p.id, d("2026-10-02T12:00:00"));
    expect(o.documents).toHaveLength(1);
    expect(receiptRecord(o, o.documents[0]).snapshot.collectedBy).toBe("Rafiq");
    expect(unitStatus(o, "u1", d("2026-10-02T12:00:00")).totalDue).toBe(0);
  });
});

describe("locked receipts", () => {
  it("hashes, chains and detects tampering", () => {
    const o = org();
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    recordPayment(o, rafiq, { unitId: "u1", amount: 6000, mode: "cash" }, d("2026-10-02T11:00:00"));
    recordPayment(o, rafiq, { unitId: "u2", amount: 5000, mode: "cash" }, d("2026-10-02T11:05:00"));
    expect(verifyChain(o)).toBeNull();
    expect(o.documents.map((x) => x.no)).toEqual([1, 2]);
    expect(fingerprint(o.documents[0].contentHash)).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
    o.documents[0].snapshotText = o.documents[0].snapshotText.replace("6000", "600");
    expect(verifyChain(o)).toMatch(/R-0001: content changed/);
  });

  it("price changes never change an issued receipt", () => {
    const o = org();
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    recordPayment(o, rafiq, { unitId: "u1", amount: 6000, mode: "cash" }, d("2026-10-02T11:00:00"));
    const before = o.documents[0].snapshotText;
    o.config.charges[0].name = "Renamed";
    (o.config.charges[0] as { amounts: Record<string, number> }).amounts.big = 9000;
    o.name = "New name";
    bringUpToDate(o, d("2026-11-02T10:00:00"));
    expect(o.documents[0].snapshotText).toBe(before);
    expect(contentHash(before)).toBe(o.documents[0].contentHash);
  });

  it("share links verify and expose edits", () => {
    const o = org();
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    recordPayment(o, rafiq, { unitId: "u1", amount: 6000, mode: "cash" }, d("2026-10-02T11:00:00"));
    const doc = o.documents[0];
    expect(decodeSharedReceipt(encodeShared({ s: doc.snapshotText, h: doc.contentHash }))!.verified).toBe(true);
    const forged = encodeShared({ s: doc.snapshotText.replace("6000", "9000"), h: doc.contentHash });
    expect(decodeSharedReceipt(forged)!.verified).toBe(false);
  });

  it("collector can undo for 5 minutes; after that only an admin with a reason", () => {
    const o = org();
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    const p1 = recordPayment(o, rafiq, { unitId: "u1", amount: 6000, mode: "cash" }, d("2026-10-02T11:00:00"));
    cancelReceipt(o, rafiq, p1.docId!, { undo: true }, d("2026-10-02T11:04:00"));
    expect(unitStatus(o, "u1", d("2026-10-02T11:04:00")).totalDue).toBe(6000);
    expect(o.documents).toHaveLength(1); // kept, marked cancelled
    const p2 = recordPayment(o, rafiq, { unitId: "u1", amount: 6000, mode: "cash" }, d("2026-10-02T11:10:00"));
    expect(() => cancelReceipt(o, rafiq, p2.docId!, { undo: true }, d("2026-10-02T11:16:00"))).toThrow(/5 minutes/);
    expect(() => cancelReceipt(o, admin, p2.docId!, {}, d("2026-10-02T12:00:00"))).toThrow(/reason/);
    cancelReceipt(o, admin, p2.docId!, { reason: "Wrong flat" }, d("2026-10-02T12:00:00"));
    expect(receiptRecord(o, o.documents[1]).cancelled?.reason).toBe("Wrong flat");
    expect(o.documents[1].no).toBe(2); // numbers never reused
  });
});

describe("late fees", () => {
  it("automatic mode adds the fee after the due day only if not fully paid", () => {
    const o = org();
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    recordPayment(o, rafiq, { unitId: "u1", amount: 6000, mode: "cash" }, d("2026-10-09T10:00:00"));
    bringUpToDate(o, d("2026-10-11T10:00:00"));
    expect(unitStatus(o, "u1", d("2026-10-11T10:00:00")).totalDue).toBe(0);
    expect(unitStatus(o, "u2", d("2026-10-11T10:00:00")).totalDue).toBe(5500);
    bringUpToDate(o, d("2026-10-12T10:00:00"));
    expect(unitStatus(o, "u2", d("2026-10-12T10:00:00")).totalDue).toBe(5500); // only once
  });

  it("approval mode waits for the admin, and waiving keeps the record", () => {
    const o = org({ lateFee: { enabled: true, mode: "approval", amount: 500, afterDay: 10, name: "Late fee", icon: "⏰" } });
    bringUpToDate(o, d("2026-10-11T10:00:00"));
    const cands = lateFeeCandidates(o, d("2026-10-11T10:00:00"));
    expect(cands.map((c) => c.unitId)).toEqual(["u1", "u2"]);
    expect(unitStatus(o, "u2", d("2026-10-11T10:00:00")).totalDue).toBe(5000);
    decideLateFee(o, admin, "u1", "2026-10", false, d("2026-10-11T11:00:00"));
    decideLateFee(o, admin, "u2", "2026-10", true, d("2026-10-11T11:00:00"));
    expect(lateFeeCandidates(o, d("2026-10-11T12:00:00"))).toHaveLength(0);
    expect(unitStatus(o, "u2", d("2026-10-11T12:00:00")).totalDue).toBe(5500);
    const late = o.charges.find((c) => c.kind === "late")!;
    expect(() => waiveCharge(o, rafiq, late.id, "x", d("2026-10-11T12:00:00"))).toThrow(CollectError);
    waiveCharge(o, admin, late.id, "Was travelling", d("2026-10-11T12:00:00"));
    expect(unitStatus(o, "u2", d("2026-10-11T12:00:00")).totalDue).toBe(5000);
    expect(o.charges.find((c) => c.id === late.id)?.waived?.reason).toBe("Was travelling");
  });
});

describe("cash handover", () => {
  it("tracks cash with the collector until the treasurer confirms", () => {
    const o = org();
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    recordPayment(o, rafiq, { unitId: "u1", amount: 6000, mode: "cash" }, d("2026-10-02T11:00:00"));
    recordPayment(o, rafiq, { unitId: "u2", amount: 5000, mode: "cash" }, d("2026-10-02T11:05:00"));
    expect(cashInHand(o, "r")).toBe(11000);
    expect(() => confirmHandover(o, admin, "r", 12000, d("2026-10-03T10:00:00"))).toThrow(CollectError);
    confirmHandover(o, admin, "r", 11000, d("2026-10-03T10:00:00"));
    expect(cashInHand(o, "r")).toBe(0);
  });
});

describe("example building", () => {
  it("builds a consistent demo", () => {
    const o = exampleOrg(d("2026-12-08T10:00:00"));
    expect(o.units).toHaveLength(72);
    expect(verifyChain(o)).toBeNull();
    expect(unitStatus(o, "u305", d("2026-12-08T10:00:00")).olderMonthsDue).toBeGreaterThan(0);
    expect(o.payments.some((p) => p.status === "pending")).toBe(true);
  });

  it("charges extra parking only for a second slot, and keeps 805's unpaid parking open", () => {
    const now = d("2026-12-08T10:00:00");
    const o = exampleOrg(now);
    const lines = (id: string) => monthlyLines(o.units.find((u) => u.id === id)!, o.config).map((l) => l.ruleId);
    expect(lines("u101")).toEqual(["maintenance", "extra_parking"]); // 2 slots
    expect(lines("u102")).toEqual(["maintenance"]); // 1 slot, included
    const due805 = unitStatus(o, "u805", now).due;
    expect(due805.some((l) => l.month === "2026-11" && l.ruleId === "extra_parking")).toBe(true);
    expect(due805.some((l) => l.month === "2026-11" && l.ruleId === "maintenance")).toBe(false);
  });
});

describe("pricing from details (§15.2)", () => {
  const extraParking: ChargeRule = { id: "xp", name: "Extra parking", icon: "🚗", kind: "per_count", fieldId: "slots", amount: 1000, free: 1 };
  const generator: ChargeRule = { id: "g", name: "Generator", icon: "⚡", kind: "per_count", fieldId: "gen", amount: 800, free: 0 };
  const maintenance: ChargeRule = { id: "m", name: "Maintenance", icon: "🏠", kind: "by_choice", fieldId: "size", amounts: { big: 5000, shop: 0 } };

  it("charges only slots above the free allowance", () => {
    expect(ruleAmount(extraParking, unit({ slots: 1 }))).toBe(0);
    expect(ruleAmount(extraParking, unit({ slots: 2 }))).toBe(1000);
    expect(ruleAmount(extraParking, unit({ slots: 3 }))).toBe(2000);
    expect(ruleAmount(extraParking, unit({}))).toBe(0);
  });

  it("counts yes as 1 and a choice with no amount as not paying", () => {
    expect(ruleAmount(generator, unit({ gen: true }))).toBe(800);
    expect(ruleAmount(generator, unit({ gen: false }))).toBe(0);
    expect(ruleAmount(maintenance, unit({ size: "big" }))).toBe(5000);
    expect(ruleAmount(maintenance, unit({ size: "shop" }))).toBe(0);
    const c = org({ charges: [maintenance, extraParking] });
    expect(monthlyLines(unit({ size: "big", slots: 1 }), c.config).map((l) => l.ruleId)).toEqual(["m"]);
    expect(monthlyLines(unit({ size: "big", slots: 2 }), c.config).map((l) => l.ruleId)).toEqual(["m", "xp"]);
  });
});

describe("choosing what is paid (§15.4)", () => {
  const nov = d("2026-11-02T10:00:00");
  const setup = () => {
    const o = org({ chooseLines: true, lateFee: NO_LATE_FEE });
    bringUpToDate(o, nov); // Oct + Nov: maintenance 5000 + parking 1000 each
    return o;
  };
  const ids = (o: OrgData, rule: string) => unitStatus(o, "u1", nov).due.filter((l) => l.ruleId === rule).map((l) => l.chargeId);

  it("settles only the ticked lines; unticked ones stay due", () => {
    const o = setup();
    const p = recordPayment(o, rafiq, { unitId: "u1", amount: 10000, mode: "cash", chargeIds: ids(o, "m") }, nov);
    const r = receiptRecord(o, o.documents.find((x) => x.id === p.docId)!);
    expect(r.snapshot.lines.map((l) => [l.m, l.r])).toEqual([
      ["2026-10", "m"],
      ["2026-11", "m"],
    ]);
    expect(r.snapshot.balanceAfter).toBe(2000);
    const s = unitStatus(o, "u1", nov);
    expect(s.due.map((l) => [l.month, l.ruleId, l.amount])).toEqual([
      ["2026-10", "p", 1000],
      ["2026-11", "p", 1000],
    ]);
    expect(s.paidUpTo).toBeNull(); // October still has parking open
    // A later plain payment goes oldest first.
    recordPayment(o, rafiq, { unitId: "u1", amount: 1000, mode: "cash" }, nov);
    expect(unitStatus(o, "u1", nov).due.map((l) => l.month)).toEqual(["2026-11"]);
  });

  it("puts money above the ticked lines on the oldest other dues", () => {
    const o = setup();
    const p = recordPayment(o, rafiq, { unitId: "u1", amount: 3000, mode: "cash", chargeIds: ids(o, "p").slice(1) }, nov);
    const lines = receiptRecord(o, o.documents.find((x) => x.id === p.docId)!).snapshot.lines;
    expect(lines.map((l) => [l.m, l.r, l.amount])).toEqual([
      ["2026-11", "p", 1000],
      ["2026-10", "m", 2000],
    ]);
    expect(unitStatus(o, "u1", nov).totalDue).toBe(12000 - 3000);
  });

  it("returns an earmarked payment to the pool if its line is waived", () => {
    const o = setup();
    const [octParking] = ids(o, "p");
    recordPayment(o, rafiq, { unitId: "u1", amount: 1000, mode: "cash", chargeIds: [octParking] }, nov);
    waiveCharge(o, admin, octParking, "Slot given up in September", nov);
    const s = unitStatus(o, "u1", nov);
    expect(s.totalDue).toBe(12000 - 1000 - 1000);
    expect(s.due[0]).toMatchObject({ month: "2026-10", ruleId: "m", amount: 4000 });
  });

  it("is a setting for collectors, always allowed for admins, and only for lines still due", () => {
    const o = setup();
    o.config.chooseLines = false;
    const m = ids(o, "m");
    expect(() => recordPayment(o, rafiq, { unitId: "u1", amount: 5000, mode: "cash", chargeIds: [m[0]] }, nov)).toThrow(/choose/);
    recordPayment(o, admin, { unitId: "u1", amount: 5000, mode: "cash", chargeIds: [m[0]] }, nov);
    expect(() => recordPayment(o, admin, { unitId: "u1", amount: 5000, mode: "cash", chargeIds: [m[0]] }, nov)).toThrow(/already paid/);
  });
});

describe("payment methods", () => {
  it("rejects methods that are off or not allowed for collectors", () => {
    const o = org();
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    const at = d("2026-10-02T11:00:00");
    expect(() => recordPayment(o, admin, { unitId: "u1", amount: 6000, mode: "jazzcash" }, at)).toThrow(/isn't accepted/);
    expect(() => recordPayment(o, admin, { unitId: "u1", amount: 6000, mode: "nope" }, at)).toThrow(/isn't accepted/);
    expect(methodsFor(o.config, "collector").map((m) => m.id)).toEqual(["cash", "bank"]);
    setMethod(o, "bank", { enabled: false });
    expect(methodsFor(o.config, "collector").map((m) => m.id)).toEqual(["cash"]); // cash only → no choice shown
    setMethod(o, "jazzcash", { enabled: true, collectors: "admins" });
    expect(methodsFor(o.config, "collector").map((m) => m.id)).toEqual(["cash"]);
    expect(methodsFor(o.config, "owner").map((m) => m.id)).toEqual(["cash", "jazzcash"]);
  });

  it("issues at once when allowed, freezes the method name, and keeps it out of cash in hand", () => {
    const o = org();
    setMethod(o, "jazzcash", { enabled: true, collectors: "yes" });
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    const p = recordPayment(o, rafiq, { unitId: "u1", amount: 6000, mode: "jazzcash" }, d("2026-10-02T11:00:00"));
    recordPayment(o, rafiq, { unitId: "u2", amount: 5000, mode: "cash" }, d("2026-10-02T11:05:00"));
    expect(p.status).toBe("issued");
    const snap = receiptRecord(o, o.documents.find((x) => x.id === p.docId)!).snapshot;
    expect(snap).toMatchObject({ v: 2, mode: "jazzcash", method: "JazzCash" });
    setMethod(o, "jazzcash", {});
    o.config.methods.find((m) => m.id === "jazzcash")!.name = "Jazz Cash wallet";
    expect(receiptMethodName(receiptRecord(o, o.documents.find((x) => x.id === p.docId)!).snapshot)).toBe("JazzCash");
    expect(cashInHand(o, "r")).toBe(5000);
    expect(verifyChain(o)).toBeNull();
  });
});

describe("old data (schema 1) keeps working", () => {
  it("converts categories, counts and the bank policy without changing what anyone owes", () => {
    const legacy = {
      ...emptyOrg({ id: "o", slug: "o", name: "Old", config: org().config, members: [admin, rafiq] }),
      schema: 1,
      config: {
        unitWord: "Flat",
        groupWord: "Floor",
        currency: "Rs",
        startMonth: "2026-10",
        categories: [{ id: "big", name: "Big" }],
        charges: [
          { id: "m", name: "Maintenance", icon: "🏠", kind: "by_category", amounts: { big: 5000 } },
          { id: "p", name: "Parking", icon: "🚗", kind: "per_count", amount: 1000, countLabel: "Cars" },
        ],
        lateFee: NO_LATE_FEE,
        bankPayments: "collectors",
      },
      units: [
        { id: "u1", label: "101", group: "1", categoryId: "big", counts: { p: 2 } },
        { id: "u2", label: "102", group: "1", categoryId: "big", counts: {} },
      ],
    };
    const o = migrateOrgData(JSON.parse(JSON.stringify(legacy)))!;
    expect(o.schema).toBe(2);
    expect(o.config.fields.map((f) => [f.id, f.type, f.name])).toEqual([
      ["category", "choice", "Category"],
      ["p", "number", "Cars"],
    ]);
    expect(o.units[0].values).toEqual({ category: "big", p: 2 });
    expect(o.config.methods.find((m) => m.id === "bank")?.collectors).toBe("yes");
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    expect(unitStatus(o, "u1", d("2026-10-02T10:00:00")).totalDue).toBe(7000);
    expect(unitStatus(o, "u2", d("2026-10-02T10:00:00")).totalDue).toBe(5000);
    expect(migrateOrgData({ schema: 99 })).toBeNull();
  });

  it("still names v1 receipt methods", () => {
    expect(receiptMethodName({ mode: "cash" })).toBe("Cash");
    expect(receiptMethodName({ mode: "bank" })).toBe("Bank transfer");
  });
});

describe("templates", () => {
  it.each(TEMPLATES.map((t) => t.id))("%s builds a consistent org", (id) => {
    const now = d("2026-12-08T10:00:00");
    const o = templateOrg(id, now);
    expect(o.units.length).toBeGreaterThan(0);
    expect(verifyChain(o)).toBeNull();
    expect(o.documents.length).toBeGreaterThan(0);
    expect(o.units.every((u) => monthlyLines(u, o.config).length > 0)).toBe(true);
  });
});

describe("one-time collections (§15.6)", () => {
  const petrol = { name: "Generator petrol", icon: "⛽", pricing: { kind: "fixed" as const, amount: 5000 } };
  const oneTime = (o: OrgData) => o.charges.filter((c) => c.kind === "one_time");

  it("posts once to every unit, never repeats, and shows as its own receipt line", () => {
    const o = org({ lateFee: NO_LATE_FEE });
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    const c = createCollection(o, admin, petrol, d("2026-10-03T10:00:00"));
    expect(c.month).toBe("2026-10");
    expect(unitStatus(o, "u1", d("2026-10-03T11:00:00")).totalDue).toBe(6000 + 5000);
    bringUpToDate(o, d("2026-12-02T10:00:00"));
    expect(oneTime(o)).toHaveLength(2); // still one per unit, months later

    const p = recordPayment(o, rafiq, { unitId: "u2", amount: 10000, mode: "cash" }, d("2026-10-04T10:00:00"));
    const r = receiptRecord(o, o.documents.find((x) => x.id === p.docId)!);
    expect(r.snapshot.lines.map((l) => [l.r, l.name, l.amount])).toEqual([
      ["m", "Maintenance", 5000],
      [c.id, "Generator petrol", 5000], // regular dues first within a month
    ]);
    expect(receiptsCsv(o).split("\r\n")[0]).toContain("Generator petrol");
  });

  it("charges only the chosen units, priced like monthly charges", () => {
    const o = org({ lateFee: NO_LATE_FEE });
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    createCollection(o, admin, { ...petrol, name: "Car wash", pricing: { kind: "per_count", fieldId: "cars", amount: 2000, free: 0 } }, d("2026-10-03T10:00:00"));
    expect(oneTime(o).map((c) => [c.unitId, c.amount])).toEqual([["u1", 2000]]); // 102 has no car
    createCollection(o, admin, { ...petrol, unitIds: ["u2"] }, d("2026-10-03T10:00:00"));
    expect(oneTime(o).filter((c) => c.name === "Generator petrol").map((c) => c.unitId)).toEqual(["u2"]);
    expect(() =>
      createCollection(o, admin, { ...petrol, pricing: { kind: "by_choice", fieldId: "cars", amounts: {} } }, d("2026-10-03T10:00:00")),
    ).toThrow("Pick which detail");
    expect(() => createCollection(o, admin, { ...petrol, pricing: { kind: "fixed", amount: 0 } }, d("2026-10-03T10:00:00"))).toThrow(
      "would pay anything",
    );
  });

  it("never makes a month late, and money paid towards it doesn't count as maintenance", () => {
    const o = org();
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    const c = createCollection(o, admin, petrol, d("2026-10-02T11:00:00"));
    // 101 pays its monthly dues but not the petrol; 102 pays only the petrol.
    recordPayment(o, rafiq, { unitId: "u1", amount: 6000, mode: "cash" }, d("2026-10-05T10:00:00"));
    const petrolLine = unitStatus(o, "u2", d("2026-10-05T10:00:00")).due.find((l) => l.ruleId === c.id)!;
    recordPayment(o, admin, { unitId: "u2", amount: 5000, mode: "cash", chargeIds: [petrolLine.chargeId] }, d("2026-10-05T10:00:00"));
    bringUpToDate(o, d("2026-10-11T10:00:00"));
    const late = o.charges.filter((x) => x.kind === "late").map((x) => x.unitId);
    expect(late).toEqual(["u2"]);
    const s1 = unitStatus(o, "u1", d("2026-10-11T10:00:00"));
    expect(s1.totalDue).toBe(5000);
    expect(s1.paidUpTo).toBe("2026-10"); // "paid up to" follows the regular dues
  });

  it("stopping forgives the unpaid part; part-payers keep what they paid as their share", () => {
    const o = org({ lateFee: NO_LATE_FEE });
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    const c = createCollection(o, admin, petrol, d("2026-10-02T11:00:00"));
    const line = unitStatus(o, "u1", d("2026-10-03T10:00:00")).due.find((l) => l.ruleId === c.id)!;
    recordPayment(o, admin, { unitId: "u1", amount: 2000, mode: "cash", chargeIds: [line.chargeId] }, d("2026-10-03T10:00:00"));

    const now = d("2026-10-20T10:00:00");
    expect(collectionProgress(o, allStatuses(o, now))[0]).toMatchObject({ units: 2, paidUnits: 0, charged: 10000, collected: 2000 });
    expect(() => closeCollection(o, rafiq, c.id, "Enough", now)).toThrow(CollectError);
    const before = unitStatus(o, "u1", now).totalDue;
    expect(closeCollection(o, admin, c.id, "Generator repaired", now)).toEqual({ waived: 1, reduced: 1 });
    expect(unitStatus(o, "u2", now).due.some((l) => l.ruleId === c.id)).toBe(false);
    // 101's 2,000 stays on the petrol line (not moved to maintenance); the other 3,000 is forgiven.
    const s1 = unitStatus(o, "u1", now);
    expect(s1.due.some((l) => l.ruleId === c.id)).toBe(false);
    expect(s1.totalDue).toBe(before - 3000);
    expect(s1.due.map((l) => l.ruleId).sort()).toEqual(["m", "p"]);
    expect(collectionProgress(o, allStatuses(o, now))[0]).toMatchObject({ units: 1, paidUnits: 1, charged: 2000, collected: 2000, waivedUnits: 1 });
    expect(() => closeCollection(o, admin, c.id, "again", now)).toThrow("Already stopped");
  });

  it("is admin-only and safe to retry", () => {
    const o = org({ lateFee: NO_LATE_FEE });
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    expect(() => createCollection(o, rafiq, petrol, d("2026-10-02T11:00:00"))).toThrow(CollectError);
    const a = createCollection(o, admin, { ...petrol, requestId: "req-1" }, d("2026-10-02T11:00:00"));
    const b = createCollection(o, admin, { ...petrol, requestId: "req-1" }, d("2026-10-02T11:00:01"));
    expect(b.id).toBe(a.id);
    expect(oneTime(o)).toHaveLength(2);
  });

  it("fills in an empty list for data saved before collections existed", () => {
    const o = org();
    const { collections: _, ...old } = JSON.parse(JSON.stringify(o)) as OrgData;
    expect(migrateOrgData(old)!.collections).toEqual([]);
  });
});
