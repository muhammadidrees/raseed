# Raseed Collect — HTTP API (backend contract)

The UI talks only to the `CollectBackend` interface in
[`lib/collect/backend.ts`](../../lib/collect/backend.ts). Today it runs on
`LocalBackend` (browser localStorage). The AWS backend (API Gateway → Lambda →
RDS Postgres, see [ARCHITECTURE.md](../ARCHITECTURE.md)) implements the
endpoints below, and the same UI switches over to it when
`NEXT_PUBLIC_COLLECT_API_URL` and `NEXT_PUBLIC_COLLECT_ORG` are set
([`lib/collect/http-backend.ts`](../../lib/collect/http-backend.ts)).

The reference behaviour for every endpoint is the pure engine in
[`lib/collect/ledger.ts`](../../lib/collect/ledger.ts) and its tests: the
Lambda should call the same functions inside one Postgres transaction.

## Conventions

- Base path: `{API_URL}/v1/orgs/{slug}`.
- Auth: `Authorization: Bearer <token>`. Admins send a Cognito ID token;
  collectors send their device token (QR sign-in). The server resolves the
  member and role. The role is never taken from the request body.
- Bodies and responses are JSON. Types are the TypeScript types named below
  (`lib/collect/backend.ts`, `ledger.ts`, `types.ts`).
- Errors: non-2xx status with `{ "code": ErrorCode, "message": string }`, where
  `code` is `forbidden` (403) | `not_found` (404) | `invalid` (400/409) |
  `too_late` (409, e.g. the undo window has passed).
- Every request first runs `bringUpToDate`: posts missing monthly charges and
  automatic late fees, which is idempotent.
- Money is in whole currency units (integers).

## Collector + admin

| Method | Path | Body | Returns | Notes |
| --- | --- | --- | --- | --- |
| GET | `/session` | | `Session` | Org name, config, the signed-in member, `isAdmin`, `canRecordBank`. |
| GET | `/board` | | `Board` | Status of every unit for the grid. |
| GET | `/units/{unitId}` | | `UnitDetail` | Dues by month, recent receipts, pending bank payment. |
| POST | `/payments` | `{ unitId, amount, mode: "cash"\|"bank", requestId }` | `RecordResult` | **Idempotent on `requestId`**: a retry returns the first result. Bank mode follows `config.bankPayments`, and with `collectors_checked` it returns a pending payment and no receipt. |
| POST | `/receipts/{docId}/undo` | `{}` | `ReceiptRecord` | Only the collector who issued it, within `UNDO_MINUTES` (5). Writes a cancel event with `undo: true`; the receipt is never deleted. |
| GET | `/cash` | | `CashSummary` | The signed-in collector's cash in hand since their last handover. |

## Admin only (owner/admin)

| Method | Path | Body | Returns | Notes |
| --- | --- | --- | --- | --- |
| GET | `/dashboard` | | `Dashboard` | Totals, cash with collectors, pending bank payments, late fees awaiting approval. |
| GET | `/defaulters` | | `UnitStatus[]` | Private to admins. |
| GET | `/receipts` | | `ReceiptRecord[]` | Newest first, with cancelled status. |
| POST | `/receipts/{docId}/cancel` | `{ reason }` | `ReceiptRecord` | A reason is required. The payment's money returns to dues. |
| POST | `/payments/{paymentId}/confirm` | `{}` | `RecordResult` | Confirms a pending bank payment and issues its receipt. |
| POST | `/payments/{paymentId}/reject` | `{ reason }` | 204 | |
| POST | `/late-fees/decisions` | `{ decisions: { unitId, month, apply }[] }` | 204 | Approval mode only. |
| POST | `/charges/{chargeId}/waive` | `{ reason }` | 204 | Keeps the charge and marks it waived, with who, when and why. |
| POST | `/handovers` | `{ collectorId, amount }` | 204 | The treasurer received cash from a collector. |
| GET | `/settings` | | `SettingsView` | |
| PUT | `/settings` | `{ name, config: CollectConfig, applyToCurrentMonth }` | 204 | New prices apply from next month. With `applyToCurrentMonth`, they also reprice this month for units that have paid nothing toward it. Past months and issued receipts never change. |
| PUT | `/units` | `{ units: Unit[] }` | 204 | Full list. Units with payments cannot be removed. Opening balances become an "Old dues" charge. |
| GET | `/export/receipts.csv` | | `text/csv` | One row per receipt, one column per charge. |
| GET | `/ledger/verify` | | `LedgerCheck` | Recomputes every content hash and the chain. |

## Public (no auth)

| Method | Path | Returns | Notes |
| --- | --- | --- | --- |
| GET | `/v1/public/receipts/{token}` | `{ snapshotText, contentHash, cancelled? }` | `token` is an unguessable per-receipt token. The page re-hashes the snapshot to show "fingerprint matches", and shows live CANCELLED status. |
| GET | `/v1/public/statements/{slug}/{unitId}?t=…` | `StatementSnapshot` | Needs a signed token in the reminder link so unit statements can't be enumerated. |

Share links on the site are `/r/{token}` and `/s/{slug}/{unitId}`. In
local/demo mode they are `/collect/r?d=…` and `/collect/s?d=…`, which are
self-contained links that carry the snapshot and its hash.

## Storage mapping (Postgres)

`OrgData` in `types.ts` is the local, single-document form of these tables:
`collect_units`, `collect_charges`, `collect_payments`, `documents` (append-only:
`snapshot_text`, `content_hash`, `prev_chain_hash`, `chain_hash`; UPDATE/DELETE
revoked), `document_events`, `late_fee_decisions`, `handovers`, plus per-org
`receipt_counter` and `chain_head` in `collect_settings`, updated with
`SELECT … FOR UPDATE` so receipt numbers and the chain never fork. Locked
receipt PDFs/JSON are also written to S3 with Object Lock.
