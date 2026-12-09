/**
 * Local development without Supabase keys: `COLLECT_DEV_STORE=1 pnpm dev`.
 * Data goes to .collect-dev.json (git-ignored) and every request acts as the
 * owner (see caller.ts). Never active in a production build.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DocQuery } from "../operations";
import type { LockedDocument } from "../types";
import { MemoryStore, type OrgState } from "./store";

const FILE = join(process.cwd(), ".collect-dev.json");

export class FileStore extends MemoryStore {
  private pull() {
    this.rows = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};
  }
  private push() {
    writeFileSync(FILE, JSON.stringify(this.rows));
  }

  async exists(orgId: string) {
    this.pull();
    return super.exists(orgId);
  }
  async load(orgId: string) {
    this.pull();
    return super.load(orgId);
  }
  async docs(orgId: string, q: DocQuery) {
    this.pull();
    return super.docs(orgId, q);
  }
  async commit(orgId: string, version: number, state: OrgState, newDocs: LockedDocument[]) {
    this.pull();
    const ok = await super.commit(orgId, version, state, newDocs);
    if (ok) this.push();
    return ok;
  }
  async create(orgId: string, state: OrgState, docs: LockedDocument[], demo: boolean) {
    this.pull();
    const ok = await super.create(orgId, state, docs, demo);
    if (ok) this.push();
    return ok;
  }
  async resetDemo(orgId: string) {
    this.pull();
    const ok = await super.resetDemo(orgId);
    if (ok) this.push();
    return ok;
  }
  async receiptByToken(token: string) {
    this.pull();
    return super.receiptByToken(token);
  }
  async statementToken(orgId: string, unitId: string) {
    this.pull();
    const token = await super.statementToken(orgId, unitId);
    this.push();
    return token;
  }
  async statementLink(token: string) {
    this.pull();
    return super.statementLink(token);
  }
}
