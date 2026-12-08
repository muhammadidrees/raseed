import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { sha256Hex } from "./sha256";
import { contentHash, decodeSharedReceipt, encodeShared, fingerprint } from "./documents";
import {
  CollectError,
  bringUpToDate,
  cancelReceipt,
  cashInHand,
  confirmHandover,
  confirmPendingPayment,
  decideLateFee,
  emptyOrg,
  lateFeeCandidates,
  receiptRecord,
  recordPayment,
  repriceMonth,
  setOpeningBalance,
  unitStatus,
  verifyChain,
  waiveCharge,
} from "./ledger";
import { exampleOrg } from "./example";
import type { CollectConfig, Member, OrgData } from "./types";

const admin: Member = { id: "a", name: "Treasurer", role: "owner" };
const rafiq: Member = { id: "r", name: "Rafiq", role: "collector" };
const d = (s: string) => new Date(s);

function org(over: Partial<CollectConfig> = {}): OrgData {
  const config: CollectConfig = {
    unitWord: "Flat",
    groupWord: "Floor",
    currency: "Rs",
    startMonth: "2026-10",
    categories: [{ id: "big", name: "Big" }],
    charges: [
      { id: "m", name: "Maintenance", icon: "🏠", kind: "by_category", amounts: { big: 5000 } },
      { id: "p", name: "Parking", icon: "🚗", kind: "per_count", amount: 1000, countLabel: "Cars" },
    ],
    lateFee: { enabled: true, mode: "automatic", amount: 500, afterDay: 10, name: "Late fee", icon: "⏰" },
    bankPayments: "collectors_checked",
    ...over,
  };
  const o = emptyOrg({ id: "o", slug: "o", name: "Test Building", config, members: [admin, rafiq] });
  o.units = [
    { id: "u1", label: "101", group: "1", categoryId: "big", counts: { p: 1 } },
    { id: "u2", label: "102", group: "1", categoryId: "big", counts: {} },
  ];
  return o;
}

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
    const o = org({ bankPayments: "admins" });
    bringUpToDate(o, d("2026-10-02T10:00:00"));
    expect(() => recordPayment(o, rafiq, { unitId: "u1", amount: 100, mode: "bank" }, d("2026-10-02T11:00:00"))).toThrow(CollectError);
    o.config.bankPayments = "collectors_checked";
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
});
