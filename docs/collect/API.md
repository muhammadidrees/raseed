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
| GET | `/session` | | `Session` | The signed-in member and the org. |
| GET | `/board` | | `Board` | Status of every unit for the grid, plus `config` (the screen shows only the methods `methodsFor(config, role)` allows, and line ticks when `config.chooseLines` or admin). |
| GET | `/units/{unitId}` | | `UnitDetail` | Dues by month, recent receipts, pending bank payment. |
| POST | `/payments` | `{ unitId, amount, mode, chargeIds?, requestId }` | `RecordResult` | **Idempotent on `requestId`**: a retry returns the first result. `mode` is a method id from `config.methods`: it must be enabled. For collectors, a non-cash method follows its `collectors` policy: `admins` → 403, `check` → pending payment and no receipt, `yes` → receipt. `chargeIds` earmarks the payment to those due lines (DESIGN.md §15.4). Collectors may send it only when `config.chooseLines`, and every id must still be due (else 400). |
| POST | `/receipts/{docId}/undo` | `{}` | `ReceiptRecord` | Only the collector who issued it, within `UNDO_MINUTES` (5). Writes a cancel event with `undo: true`; the receipt is never deleted. |
| GET | `/cash` | | `CashSummary` | The signed-in collector's cash in hand since their last handover. |

## Admin only (owner/admin)

| Method | Path | Body | Returns | Notes |
| --- | --- | --- | --- | --- |
| GET | `/dashboard` | | `Dashboard` | Totals, cash with collectors, pending bank payments, late fees awaiting approval, and one-time collections with their progress (`collections`, newest first). |
| GET | `/defaulters` | | `UnitStatus[]` | Private to admins. |
| GET | `/receipts` | | `ReceiptRecord[]` | Newest first, with cancelled status. |
| POST | `/receipts/{docId}/cancel` | `{ reason }` | `ReceiptRecord` | A reason is required. The payment's money returns to dues. |
| POST | `/payments/{paymentId}/confirm` | `{}` | `RecordResult` | Confirms a pending bank payment and issues its receipt. |
| POST | `/payments/{paymentId}/reject` | `{ reason }` | 204 | |
| POST | `/late-fees/decisions` | `{ decisions: { unitId, month, apply }[] }` | 204 | Approval mode only. |
| POST | `/charges/{chargeId}/waive` | `{ reason }` | 204 | Keeps the charge and marks it waived, with who, when and why. |
| POST | `/handovers` | `{ collectorId, amount }` | 204 | The treasurer received cash from a collector. |
| POST | `/collections` | `{ name, icon, note?, pricing, unitIds?, requestId }` | `OneTimeCollection` | One-time collection (DESIGN.md §15.6). `pricing` is a `fixed` / `by_choice` / `per_count` pricing (as in charges, without id/name/icon). Omit `unitIds` for every unit. Posts one `one_time` charge per paying unit now, under the current month; never repeats, never triggers a late fee. Fails if nobody would pay. Retrying with the same `requestId` returns the first collection. |
| POST | `/collections/{id}/close` | `{ reason }` | `{ waived, reduced }` | Stop collecting: lines with nothing paid are waived with the reason; part-paid lines get `reduced.to` = what was paid (the charge keeps its id and original `amount`). |
| GET | `/settings` | | `SettingsView` | |
| PUT | `/settings` | `{ name, config: CollectConfig, applyToCurrentMonth }` | 204 | Normalised with `parseCollectConfig` (see Configuration below). New prices apply from next month. With `applyToCurrentMonth`, they also reprice this month for units that have paid nothing toward it. Past months and issued receipts never change. |
| PUT | `/units` | `{ units: Unit[] }` | 204 | Full list; `Unit.values` holds each detail (option id, number, or boolean) keyed by field id. Units with payments cannot be removed. Opening balances become an "Old dues" charge. |
| GET | `/export/receipts.csv` | | `text/csv` | One row per receipt, one column per charge. |
| GET | `/ledger/verify` | | `LedgerCheck` | Recomputes every content hash and the chain. |

## Configuration (`CollectConfig`)

Each org's configuration is one JSON document. The model is explained in DESIGN.md §15, and `parseCollectConfig` in `ledger.ts` is the reference validator. Run it on every `PUT /settings`, and on read for older documents.

- `fields: UnitField[]` — details per unit. `type` is one of `choice` (with `options[]`), `number` or `yesno`.
- `charges: ChargeRule[]` — one of:
  - `fixed { amount }`
  - `by_choice { fieldId, amounts: { [optionId]: number } }`
  - `per_count { fieldId, amount, free }`, which charges `amount × max(0, value − free)`; a yes/no value counts as 1 or 0.
- `methods: PaymentMethod[]` — `{ id, name, icon, enabled, collectors: "admins" | "check" | "yes" }`. `cash` is always first and always on, and it is the only method counted in a collector's cash in hand.
- `chooseLines: boolean` — whether collectors may earmark payments.
- Schema-1 documents (`categories`, `by_category`, `per_count.countLabel`, `bankPayments`) are converted by `parseCollectConfig` and `migrateOrgData`. Unit `categoryId` / `counts` become `values`.

Receipts issued from now on are snapshot `v: 2`, which adds `method` (the method's name at issue) after `mode`. Snapshots with `v: 1` keep verifying because their stored text is only re-hashed, never rebuilt.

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
`collect_settings` (`config jsonb`), `collect_units` (`values jsonb`), `collect_charges`,
`collect_payments` (`method text`, `charge_ids` for earmarks), `collect_collections`
(one-time collections; their charges are `collect_charges` rows with `kind = 'one_time'`
and `rule_id` = the collection id), `documents` (append-only:
`snapshot_text`, `content_hash`, `prev_chain_hash`, `chain_hash`; UPDATE/DELETE
revoked), `document_events`, `late_fee_decisions`, `handovers`, plus per-org
`receipt_counter` and `chain_head` in `collect_settings`, updated with
`SELECT … FOR UPDATE` so receipt numbers and the chain never fork. Locked
receipt PDFs/JSON are also written to S3 with Object Lock.
