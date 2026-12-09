/**
 * The same contract over HTTPS, for the AWS backend (API Gateway → Lambda →
 * RDS Postgres). Not deployed yet: this file pins down the endpoints so the
 * API can be built against them (docs/collect/API.md). Enable by setting
 * NEXT_PUBLIC_COLLECT_API_URL and NEXT_PUBLIC_COLLECT_ORG.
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
import type { StatementSnapshot } from "./documents";
import { CollectError, type Dashboard, type ErrorCode, type ReceiptRecord, type UnitStatus } from "./ledger";
import type { CollectConfig, Month, OneTimeCollection, Unit } from "./types";

type Options = {
  apiUrl: string;
  orgSlug: string;
  /** Returns the Cognito ID token (admins) or the device token (collectors). */
  getToken: () => Promise<string | null>;
  /** Public site origin for share links, e.g. https://raseedhq.com */
  siteOrigin?: string;
};

export class HttpBackend implements CollectBackend {
  readonly kind = "http" as const;
  constructor(private opts: Options) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = await this.opts.getToken();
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

  /** Server-issued receipts are served by unguessable token, with live status (e.g. CANCELLED). */
  receiptUrl(record: ReceiptRecord & { publicToken?: string }): string {
    return `${this.opts.siteOrigin ?? ""}/r/${record.publicToken ?? record.doc.id}`;
  }

  statementUrl(_statement: StatementSnapshot, unitId: string): string {
    return `${this.opts.siteOrigin ?? ""}/s/${this.opts.orgSlug}/${unitId}`;
  }
}
