/**
 * The same contract over HTTPS (docs/collect/API.md). Used by the real
 * organization pages /c/{slug}. Today the API is this app's own
 * app/api/collect (Postgres on Supabase, signed in by cookie); later the AWS
 * API, by setting NEXT_PUBLIC_COLLECT_API_URL and passing a token.
 */

import type {
  Board,
  CashSummary,
  CollectBackend,
  CreateCollectionInput,
  LedgerCheck,
  RecordPaymentInput,
  RecordResult,
  Session,
  SettingsView,
  UnitDetail,
} from "./backend";
import { encodeShared } from "./documents";
import { CollectError, type Dashboard, type ErrorCode, type ReceiptRecord, type UnitStatus } from "./ledger";
import type { CollectConfig, Month, OneTimeCollection, Unit } from "./types";

type Options = {
  apiUrl: string;
  orgSlug: string;
  /** Bearer token for an external API (AWS later). Same-origin calls use the sign-in cookie instead. */
  getToken?: () => Promise<string | null>;
  /** Public site origin for share links, e.g. https://raseedhq.com */
  siteOrigin?: string;
};

export class HttpBackend implements CollectBackend {
  readonly kind = "http" as const;
  constructor(private opts: Options) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = (await this.opts.getToken?.()) ?? null;
    const res = await fetch(`${this.opts.apiUrl}/v1/orgs/${encodeURIComponent(this.opts.orgSlug)}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { code?: ErrorCode; message?: string } | null;
      throw new CollectError(err?.code ?? "invalid", err?.message ?? `Request failed (${res.status})`);
    }
    if (res.status === 204) return undefined as T;
    const type = res.headers.get("content-type") ?? "";
    return (type.includes("json") ? res.json() : res.text()) as Promise<T>;
  }

  session = () => this.call<Session>("GET", "/session");
  board = () => this.call<Board>("GET", "/board");
  unit = (unitId: string) => this.call<UnitDetail>("GET", `/units/${unitId}`);
  recordPayment = (input: RecordPaymentInput) => this.call<RecordResult>("POST", "/payments", input);
  undoReceipt = (docId: string) => this.call<ReceiptRecord>("POST", `/receipts/${docId}/undo`, {});
  cashSummary = () => this.call<CashSummary>("GET", "/cash");

  dashboard = () => this.call<Dashboard>("GET", "/dashboard");
  defaulters = () => this.call<UnitStatus[]>("GET", "/defaulters");
  receipts = () => this.call<ReceiptRecord[]>("GET", "/receipts");
  cancelReceipt = (docId: string, reason: string) =>
    this.call<ReceiptRecord>("POST", `/receipts/${docId}/cancel`, { reason });
  confirmPayment = (paymentId: string) => this.call<RecordResult>("POST", `/payments/${paymentId}/confirm`, {});
  rejectPayment = (paymentId: string, reason: string) =>
    this.call<void>("POST", `/payments/${paymentId}/reject`, { reason });
  decideLateFees = (decisions: { unitId: string; month: Month; apply: boolean }[]) =>
    this.call<void>("POST", "/late-fees/decisions", { decisions });
  waiveCharge = (chargeId: string, reason: string) => this.call<void>("POST", `/charges/${chargeId}/waive`, { reason });
  confirmHandover = (collectorId: string, amount: number) =>
    this.call<void>("POST", "/handovers", { collectorId, amount });
  createCollection = (input: CreateCollectionInput) => this.call<OneTimeCollection>("POST", "/collections", input);
  closeCollection = (id: string, reason: string) =>
    this.call<{ waived: number; reduced: number }>("POST", `/collections/${id}/close`, { reason });
  settings = () => this.call<SettingsView>("GET", "/settings");
  saveSettings = (input: { name: string; config: CollectConfig; applyToCurrentMonth: boolean }) =>
    this.call<void>("PUT", "/settings", input);
  saveUnits = (units: Unit[]) => this.call<void>("PUT", "/units", { units });
  exportCsv = () => this.call<string>("GET", "/export/receipts.csv");
  verifyLedger = () => this.call<LedgerCheck>("GET", "/ledger/verify");

  /** Short link by unguessable token; the page loads the locked receipt and shows if it was cancelled since. */
  receiptUrl(record: ReceiptRecord): string {
    const origin = this.opts.siteOrigin ?? "";
    if (record.doc.token) return `${origin}/r/${record.doc.token}`;
    const x = record.cancelled ? { at: record.cancelled.at, reason: record.cancelled.reason } : undefined;
    return `${origin}/collect/r?d=${encodeShared({ s: record.doc.snapshotText, h: record.doc.contentHash, x })}`;
  }

  /** Short link to what the flat owes right now; falls back to a self-contained link. */
  statementUrl(detail: UnitDetail): string {
    const origin = this.opts.siteOrigin ?? "";
    if (detail.statementToken) return `${origin}/s/${detail.statementToken}`;
    return `${origin}/collect/s?d=${encodeShared(detail.statement)}`;
  }

  /** Not part of the contract: wipe example data (owner only; real receipts can't be wiped). */
  readonly demo = {
    reset: () => this.call<{ ok: true }>("POST", "/reset", {}),
  };
}
