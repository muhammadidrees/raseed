import { describe, expect, it, vi } from "vitest";
import type { Board, RecordResult, Session, UnitDetail } from "../backend";
import type { LedgerCheck } from "../backend";
import type { ReceiptRecord, UnitStatus } from "../ledger";
import type { DocQuery } from "../operations";
import type { LockedDocument } from "../types";
import { handleRequest, statementByToken, type Caller } from "./api";
import { MemoryStore, type OrgState } from "./store";

const ORG = { id: "org-1", slug: "gulberg", name: "Gulberg Heights" };
const owner: Caller = { org: ORG, member: { id: "user-owner", name: "Owner", role: "owner" } };
const admin: Caller = { org: ORG, member: { id: "user-admin", name: "Treasurer", role: "admin" } };

async function call<T>(store: MemoryStore, who: Caller, method: string, path: string, body?: unknown) {
  const res = await handleRequest(store, who, method, path, body);
  return { status: res.status, data: (res.body ? (res.contentType.includes("json") ? JSON.parse(res.body) : res.body) : undefined) as T };
}

async function sampleBuilding(store = new MemoryStore()) {
  const r = await call(store, owner, "POST", "/setup", { template: "building", sample: true });
  expect(r.status).toBe(201);
  return store;
}

describe("Collect server API", () => {
  it("only the owner starts Collect, once", async () => {
    const store = new MemoryStore();
    expect((await call(store, admin, "POST", "/setup", { template: "building", sample: true })).status).toBe(403);
    expect((await call(store, owner, "POST", "/setup", { template: "nope" })).status).toBe(400);
    await sampleBuilding(store);
    expect((await call(store, owner, "POST", "/setup", { template: "building" })).status).toBe(400);

    const s = await call<Session>(store, owner, "GET", "/session");
    expect(s.data.member).toEqual(owner.member);
    expect(s.data.org).toMatchObject({ id: ORG.id, slug: ORG.slug, name: ORG.name, demo: true });
  });

  it("the board and dashboard never load receipt rows", async () => {
    const store = await sampleBuilding();
    const docs = vi.spyOn(store, "docs");
    const board = await call<Board>(store, owner, "GET", "/board");
    expect(board.data.units).toHaveLength(72);
    expect((await call(store, owner, "GET", "/dashboard")).status).toBe(200);
    expect(docs).not.toHaveBeenCalled();

    await call<UnitDetail>(store, owner, "GET", "/units/u101");
    expect(docs).toHaveBeenLastCalledWith(ORG.id, { unitId: "u101" } satisfies DocQuery);
  });

  it("records a payment as a locked receipt with a short public link", async () => {
    const store = await sampleBuilding();
    const r = await call<RecordResult>(store, owner, "POST", "/payments", {
      unitId: "u305",
      amount: 2000,
      mode: "cash",
      requestId: "tap-1",
    });
    expect(r.status).toBe(200);
    const doc = r.data.receipt!.doc;
    expect(doc.token).toMatch(/^[2-9A-HJ-NP-Za-km-z]{10}$/);
    expect(r.data.receipt!.snapshot.collectedBy).toBe("Owner");

    const pub = await store.receiptByToken(doc.token!);
    expect(pub?.doc.snapshotText).toBe(doc.snapshotText);
    expect(pub?.cancelled).toBeNull();

    // Same tap retried (bad signal): same receipt, nothing new.
    const again = await call<RecordResult>(store, owner, "POST", "/payments", {
      unitId: "u305",
      amount: 2000,
      mode: "cash",
      requestId: "tap-1",
    });
    expect(again.data.receipt?.doc.id).toBe(doc.id);
    const check = await call<LedgerCheck>(store, owner, "GET", "/ledger/verify");
    expect(check.data).toMatchObject({ ok: true, receipts: doc.no });
  });

  it("two people saving at the same moment both get a receipt, numbered in turn", async () => {
    class ClashOnce extends MemoryStore {
      clashed = false;
      async commit(orgId: string, version: number, state: OrgState, newDocs: LockedDocument[]) {
        if (!this.clashed) {
          this.clashed = true;
          // The treasurer saves a bank payment just before this request saves.
          const other = await handleRequest(this, admin, "POST", "/payments", { unitId: "u304", amount: 1000, mode: "bank" });
          expect(other.status).toBe(200);
        }
        return super.commit(orgId, version, state, newDocs);
      }
    }
    const store = new ClashOnce();
    await call(store, owner, "POST", "/setup", { template: "building", sample: true });
    store.clashed = false;
    const r = await call<RecordResult>(store, owner, "POST", "/payments", { unitId: "u305", amount: 2000, mode: "cash" });
    expect(r.status).toBe(200);
    const list = await call<ReceiptRecord[]>(store, owner, "GET", "/receipts");
    const [newest, before] = list.data;
    expect(newest.doc.id).toBe(r.data.receipt!.doc.id);
    expect(before.snapshot.unit).toBe("304");
    expect(newest.doc.no).toBe(before.doc.no + 1);
    expect((await call<LedgerCheck>(store, owner, "GET", "/ledger/verify")).data.ok).toBe(true);
  });

  it("undo loads just that receipt, and the public link shows it cancelled", async () => {
    const store = await sampleBuilding();
    const r = await call<RecordResult>(store, owner, "POST", "/payments", { unitId: "u305", amount: 500, mode: "cash" });
    const doc = r.data.receipt!.doc;
    const docs = vi.spyOn(store, "docs");
    const undone = await call<ReceiptRecord>(store, owner, "POST", `/receipts/${doc.id}/undo`);
    expect(undone.data.cancelled?.undo).toBe(true);
    expect(docs).toHaveBeenCalledWith(ORG.id, { ids: [doc.id] });
    expect((await store.receiptByToken(doc.token!))?.cancelled).not.toBeNull();
  });

  it("admin-only screens refuse collectors; unknown paths are 404", async () => {
    const store = await sampleBuilding();
    const collector: Caller = { org: ORG, member: { id: "user-c", name: "Rafiq", role: "collector" } };
    expect((await call(store, collector, "GET", "/dashboard")).status).toBe(403);
    expect((await call(store, collector, "GET", "/board")).status).toBe(200);
    expect((await call(store, owner, "GET", "/nope")).status).toBe(404);
    expect((await call(store, owner, "GET", "/units/x999")).status).toBe(404);
  });

  it("an empty start has no units until the owner adds them, and can't be wiped", async () => {
    const store = new MemoryStore();
    await call(store, owner, "POST", "/setup", { template: "committee", sample: false });
    expect((await call<Board>(store, owner, "GET", "/board")).data.units).toHaveLength(0);
    const saved = await call(store, owner, "PUT", "/units", {
      units: [
        { id: "m1", label: "1", values: {}, residentName: "Ayesha", openingBalance: "1500" },
        { id: "m2", label: "2", values: { junk: { x: 1 } } },
      ],
    });
    expect(saved.status).toBe(204);
    const board = await call<Board>(store, owner, "GET", "/board");
    expect(board.data.units.map((u) => u.unit.label)).toEqual(["1", "2"]);
    expect(board.data.units[0].totalDue).toBe(10000 + 1500);
    expect((await call(store, owner, "POST", "/reset")).status).toBe(400);
  });

  it("example data can be wiped by the owner only", async () => {
    const store = await sampleBuilding();
    expect((await call(store, admin, "POST", "/reset")).status).toBe(403);
    expect((await call(store, owner, "POST", "/reset")).status).toBe(200);
    expect(await store.exists(ORG.id)).toBe(false);
    expect((await call(store, owner, "GET", "/board")).status).toBe(404);
  });

  it("CSV export is text", async () => {
    const store = await sampleBuilding();
    const res = await handleRequest(store, owner, "GET", "/export/receipts.csv", undefined);
    expect(res.contentType).toContain("text/csv");
    expect(res.body.split("\n")[0]).toContain("Receipt");
  });

  it("reminders get a short link that always shows what the flat owes now", async () => {
    const store = await sampleBuilding();
    const owing = (await call<UnitStatus[]>(store, owner, "GET", "/defaulters")).data[0];
    const unitId = owing.unit.id;

    const first = await call<UnitDetail>(store, owner, "GET", `/units/${unitId}`);
    const token = first.data.statementToken!;
    expect(token).toMatch(/^[2-9A-HJ-NP-Za-km-z]{10}$/);
    // Same flat, same link; another flat, another link.
    expect((await call<UnitDetail>(store, admin, "GET", `/units/${unitId}`)).data.statementToken).toBe(token);
    const other = (await call<UnitDetail>(store, owner, "GET", "/units/u101")).data.statementToken;
    expect(other).not.toBe(token);

    const before = await statementByToken(store, token);
    expect(before?.unit).toBe(owing.unit.label);
    expect(before?.balance).toBe(owing.totalDue - owing.advance);
    expect(before!.balance).toBeGreaterThan(0);

    await call(store, owner, "POST", "/payments", {
      unitId,
      amount: before!.balance,
      mode: "cash",
      requestId: "pay-all",
    });
    const after = await statementByToken(store, token);
    expect(after?.balance).toBe(0);
    expect(after?.recent[0].amount).toBe(before!.balance);

    expect(await statementByToken(store, "NoSuchCode9")).toBeNull();

    // Wiping example data takes its links with it.
    expect((await call(store, owner, "POST", "/reset", {})).status).toBe(200);
    expect(await statementByToken(store, token)).toBeNull();
  });
});
