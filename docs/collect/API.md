# Raseed Collect — HTTP API (backend contract)

The UI talks only to the `CollectBackend` interface in
[`lib/collect/backend.ts`](../../lib/collect/backend.ts). Two implementations:

- `LocalBackend` — the public demo at `/collect` (browser localStorage).
- `HttpBackend` ([`lib/collect/http-backend.ts`](../../lib/collect/http-backend.ts))
  — a real organization at `/c/{slug}`, calling the endpoints below.

**Where the API runs today (9 Dec 2026):** this app's own Next.js route
[`app/api/collect/v1/orgs/[slug]/[...path]`](../../app/api/collect/v1/orgs/%5Bslug%5D/%5B...path%5D/route.ts),
pinned to Vercel `dub1` next to the Supabase Postgres (eu-west-1). The handler
([`lib/collect/server/api.ts`](../../lib/collect/server/api.ts)) is independent
of Next.js and of the database; it runs the same operations as the demo
([`lib/collect/operations.ts`](../../lib/collect/operations.ts)) over a
`CollectStore` ([`server/store.ts`](../../lib/collect/server/store.ts)). Moving
to the AWS Lambda of [ARCHITECTURE.md](../ARCHITECTURE.md) means a `pg` store
and a Cognito check in place of `server/next.ts`; the UI only needs
`NEXT_PUBLIC_COLLECT_API_URL`.

The reference behaviour for every endpoint is the pure engine in
[`lib/collect/ledger.ts`](../../lib/collect/ledger.ts) and its tests.

## Conventions

- Base path: `{API_URL}/v1/orgs/{slug}` — today `/api/collect/v1/orgs/{slug}`.
- Auth today: the Supabase sign-in cookie (same as `/admin`). The server looks
  up `organization_members`: `owner` → owner, `editor` → admin; anyone else gets
  403. The role is never taken from the request body. Later: collectors' device
  tokens (QR sign-in), and `Authorization: Bearer` for the AWS API.
- Every change is saved with optimistic locking: if two people save at the same
  moment, the later request runs again on fresh data (up to 5 times, then 409).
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

## Setup (owner only, server organizations)

| Method | Path | Body | Returns | Notes |
| --- | --- | --- | --- | --- |
| POST | `/setup` | `{ template: "building" \| "committee" \| "academy", sample }` | 201 | First start. `sample: true` adds the template's example history and marks the org as example data; otherwise only its settings, starting this month, with no units. 400 if Collect already exists. |
| POST | `/reset` | `{}` | 200 | Wipes an org that still runs on example data (back to setup). 400 for real data: issued receipts can never be deleted. `GET /session` returns `org.demo` so the UI can offer this. |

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

| Page | Notes |
| --- | --- |
| `/r/{token}` | Short receipt link (`raseedhq.com/r/eJ5gZDqZjh`). `token` is 10 random characters from a 57-letter alphabet without 0/O/1/l/I (≈58 bits), set when the receipt is issued (`LockedDocument.token`, not part of the hashed text). The page loads the locked text from `collect_receipts`, re-hashes it in the reader's browser ("fingerprint matches"), and shows live CANCELLED status. The link preview title is "✓ Rs 3,000 received — Flat 104". |
| `/s/{token}` | Short reminder (statement) link (`raseedhq.com/s/agbu2kUKHh`). One permanent token per unit (`collect_links`), made the first time the unit is opened (`GET /units/{id}` returns it as `statementToken`). The page works out what the unit owes **now**, on every visit, and never saves: a reminder opened after paying shows "Nothing due". |

The public demo's receipt and statement links are self-contained
(`/collect/r?d=…`, `/collect/s?d=…`, ~770 characters): it has no server to
look them up.

## Storage (Postgres)

Today on Supabase, migration
[`20261209000000_collect_server.sql`](../../supabase/migrations/20261209000000_collect_server.sql).
Plain Postgres + `pgcrypto`, so it moves to RDS unchanged.

- `collect_orgs` — one row per organization: `state jsonb` = `OrgData` without
  `documents` (config, units, charges, payments, events, handovers, one-time
  collections, `receiptCounter`, `chainHead`…), `version` for optimistic
  locking, `demo` (example data, may be wiped).
- `collect_receipts` — one row per issued receipt: `token`, `no`,
  `snapshot_text`, `content_hash`, `prev_chain_hash`, `chain_hash`. A trigger
  re-hashes every insert and checks it links to receipt `no - 1`; UPDATE is
  always refused, DELETE only while the org is example data.
- `collect_commit(org, version, state, receipts)` saves state and inserts new
  receipts in one transaction, or returns NULL if someone saved first.
  `collect_create`, `collect_reset_demo` likewise. Executable by `service_role` only.
- `collect_links` — short statement codes: `token`, `organization_id`, `kind`
  (`statement`), `unit_id`; one per unit; removed with example data.
- RLS on with no policies and no grants for `anon`/`authenticated`: phones never
  read these tables; only the server, with `SUPABASE_SECRET_KEY`.
- Each operation declares which receipts it reads (`DocQuery`), so the grid,
  dashboard and settings never load receipt text (≈65% of an org's data).

Later, as volume grows, `state` can be split into per-table rows the same way
receipts were; the operations don't change. Receipt PDFs/JSON go to S3 with
Object Lock on the AWS move.
