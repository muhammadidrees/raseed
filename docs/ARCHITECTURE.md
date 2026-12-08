# Raseed — architecture review and target

Status: **draft for review** · 8 Dec 2026
Why: Raseed was built as a contractor-invoice tool that keeps data in the browser. Collect (see [`collect/DESIGN.md`](collect/DESIGN.md)) stores **money records** on the server, which needs a firmer foundation, and the plan is to move to AWS eventually. This document records what exists today, what has to change, and how to keep everything movable.

---

## 1. What exists today (audited 8 Dec 2026)

| Area | State |
|---|---|
| **Admin login** | **Exists.** Email + password at `/admin/login` (Supabase Auth). `middleware.ts` redirects signed-out users away from `/admin/*`. `/admin/account` changes the password. `/admin` lists your orgs; `/admin/o/{slug}/template` edits the invoice template. |
| Accounts & members | **No UI.** Users, orgs and memberships are created by hand in SQL (runbook in `AGENTS.md`). No password reset (you reset by SQL). No way to add a collector. |
| Roles | `owner` and `editor` exist but the database treats them the same. |
| Data access | Every admin page is a client component calling Supabase **directly from the browser** (`createBrowserSupabaseClient`). There is no server layer; RLS is the only gate. |
| Database | 3 migrations (orgs/members/templates, waitlist, feedback). Applied by pasting into the SQL editor; nothing records which ones ran. |
| PDF | Rendered in the browser with `@react-pdf/renderer`. Fine for invoices (data never leaves the browser); not enough for locked receipts. |
| Quality | No tests, no CI. `pnpm lint` is broken (Next 16 removed `next lint`; no ESLint config). Typecheck and build pass. |
| Hosting | Vercel + Supabase, both on free plans as far as the repo shows. |

## 2. Problems found

1. **Any member can rename the org's slug or delete the template.** `organizations_member_update` and `invoice_templates_member_delete` allow every member, not just owners. Harmless today (you are the only member), wrong once committees have several admins.
2. **Slug lookup uses `ilike`**, so `%` and `_` in the URL act as wildcards (`/m%` can resolve to `/makula`). Low risk, one-line fix (exact match on `lower(slug)`).
3. **`pnpm lint` fails.** Needs an `eslint.config.mjs` and `"lint": "eslint ."`.
4. **`middleware.ts` is deprecated** in Next 16 (rename to `proxy.ts`).
5. **No migration history.** You can't tell which SQL has been applied to production.
6. **Free plans aren't fit for real money records.** Vercel Hobby is for non-commercial use only; any paid product must be on Pro. Supabase free projects pause after a week without activity and have no point-in-time recovery.
7. **Browser-direct writes can't build a locked ledger safely** — the receipt snapshot, hash and number must be produced in one server-side transaction.

## 3. Target architecture

```
 Phone / laptop browser  (Next.js pages; installable PWA for collectors)
        │   server actions + route handlers only — no direct DB access for Collect
        ▼
 Next.js server (Node runtime)          lib/server/*
   ├─ auth.ts     getUser(), requireOrgRole(org, role)   ← the only file that knows the auth provider
   ├─ db.ts       calls SQL functions as the signed-in user
   ├─ storage.ts  S3-compatible API (receipt PDFs)
   └─ pdf.ts      renders a receipt from its frozen snapshot
        │
        ▼
 PostgreSQL  — plain SQL: tables, RLS, functions; only extension: pgcrypto
   ├─ organizations, organization_members (roles: owner, admin, collector)
   ├─ invoice_templates (unchanged)
   ├─ collect_* ledger tables
   └─ documents + document_events (locked, hashed, chained — DESIGN.md §14)
```

Rules that keep it **portable**:

1. **Plain Postgres.** Only `pgcrypto`. No Supabase Edge Functions, Realtime or Storage-specific APIs. Storage goes through the S3 API (Supabase Storage speaks it; on AWS it *is* S3).
2. **All money writes are SQL functions** (`record_payment`, `cancel_document`, `confirm_handover`, …). Supabase calls them through RPC; on RDS the same functions are called with `SELECT …`. The logic doesn't move.
3. **One identity hook in SQL.** Policies and functions call our own `app.current_user_id()`, never `auth.uid()` directly. On Supabase it returns `auth.uid()`; on AWS the server runs `SET LOCAL app.user_id = …` per request and the function reads that. One function changes on migration.
4. **One identity hook in TypeScript** (`lib/server/auth.ts`). Pages never import the Supabase auth client.
5. **Collectors don't use Supabase Auth at all.** They sign in by scanning a QR the admin shows; that creates a device token in our own table. Portable by design, and nicer for someone who can't type a password.
6. **Migrations are plain `.sql` files** run in order by a small script that records them in a `schema_migrations` table. Same script against Supabase or RDS.
7. **Next.js stays standard** (no Vercel-only features beyond analytics), so it can run on Vercel, AWS Amplify Hosting, Lambda via OpenNext/SST, or a container.

What a move to AWS then looks like: `pg_dump` → RDS; copy files to S3; swap `app.current_user_id()` and `lib/server/auth.ts`; deploy the app. Realistically a weekend plus testing, not a rewrite.

**Admin passwords on a move:** Supabase stores bcrypt hashes in `auth.users`. A self-hosted auth library on our own Postgres can keep using them (nobody resets). AWS Cognito cannot import hashes directly — it needs a migration trigger or a one-time reset. With a handful of admins either is fine; decide at move time.

## 4. Changes to make before Collect's server version (Phase 1a)

| # | Change | Why |
|---|---|---|
| 1 | `lib/server/` layer (auth, db, storage) and `app.current_user_id()` | Portability; required for locked receipts |
| 2 | Migration runner + `schema_migrations` | Know what's applied; same on Supabase and RDS |
| 3 | Roles: owner / admin / collector; tighten org-update and template-delete policies to owners/admins | Problem 1 |
| 4 | Exact slug match | Problem 2 |
| 5 | ESLint config, `vitest` for `lib/` (collection engine, pre-send check), GitHub Actions: typecheck + test + build | Money code needs tests; problem 3 |
| 6 | Rename `middleware.ts` → `proxy.ts` | Problem 4 |
| 7 | Org home `/admin/o/{slug}` with module cards (Invoices, Collect) and a Members page (list, add admin, add collector by QR) | "Same product"; ends hand-made SQL for every person |
| 8 | Hosting plan decision (§5) before the first real building goes live | Problem 6 |

None of these change what contractors see in the invoice tool.

## 5. Hosting cost — honest numbers

Approximate, Dec 2026; check the AWS calculator for your region (Mumbai `ap-south-1` or Bahrain `me-south-1` are closest to Pakistan and a bit dearer than US regions).

| Option | Monthly | Notes |
|---|---|---|
| Now: Supabase free + Vercel Hobby | $0 | Not allowed for commercial use (Vercel); DB pauses when idle (Supabase). Fine for the prototype and the Phase 0 test only. |
| Supabase Pro + Vercel Pro | ≈ $45 | Least work. Backups, no pausing, commercial use allowed. |
| **AWS, small** — RDS Postgres `db.t4g.micro` + Next.js on Lambda/Amplify + S3 + Cognito | ≈ $15–25 | RDS micro is ≈ $12/mo plus storage/backups; app hosting and S3 cost cents at this traffic; Cognito is free at this size. New AWS accounts get up to $100–200 in credits, and a free plan that includes a micro RDS instance, which covers the first months. |
| AWS, cheapest — one Lightsail VM running app + Postgres | ≈ $5–12 | You become the database admin (backups, upgrades, security). Not recommended for other people's money records. |

### Pay-per-use options (no always-on server)

Raseed's load is tiny: one 72-flat building makes ~100 receipts and ~300 ledger rows a month. Even 100 buildings for 5 years is ~2 million rows — well under 1 GB. So the database should cost what it's used for, not run a server 24/7.

| Option | Cost at this size | Catch |
|---|---|---|
| **Neon** (serverless Postgres) | Free plan covers it; paid is per CU-hour + storage | Sleeps after 5 min idle; wakes in under a second. Not AWS-owned, but runs on AWS and is plain Postgres — moving in or out is a `pg_dump`. |
| **Aurora PostgreSQL serverless** (AWS) | Free plan since Mar 2026 (up to 4 ACU, 1 GiB); paid billed per second from zero | Waking from zero takes seconds (too slow for the first tap at someone's door); keeping it warm costs more than a micro RDS. |
| Supabase free → Pro | $0 → $25 | Includes auth; free tier pauses after a week idle. |
| DynamoDB (AWS, pay per request) | ≈ $0 | Not Postgres: no joins or SQL reports, no RLS, sequential receipt numbers and the hash chain need hand-built logic. A rewrite, not a move. |

### Why Postgres and not MongoDB

The "dynamic" parts — each org's charge rules, receipt layouts, the frozen receipt snapshot — are documents, and Postgres stores them as `jsonb` (it already does for `invoice_templates.config`). The **money** parts are not dynamic and need guarantees: one transaction that records the payment, numbers the receipt, hashes it and chains it; unique sequential numbers; sums for "who owes what"; tenant isolation enforced in the database. Postgres does all of that natively. MongoDB can do transactions but has no row-level security, would mean rewriting the existing orgs/templates/auth, and on AWS its native option (DocumentDB) has no free tier and starts around $80/month. MongoDB Atlas's free cluster is fine for size, but then you're on Atlas, not AWS. Cost is not a reason to switch: the expensive thing is an always-on server, and that's a hosting choice, not a database choice.

**Verdict:** AWS is somewhat cheaper than paid Supabase + Vercel and gives you more control, but it isn't dramatically cheaper at this size, and every hour spent moving is an hour not spent getting a second building. Recommendation: build portably now (§3) and stay on Supabase + Vercel through Phase 0. When the first real building goes live, the cheapest sound setup is **pay-per-use Postgres (Neon, or Aurora's free plan while it lasts) + the app on AWS Lambda/Amplify + S3** — roughly $0–5/month at one building, growing with use instead of a fixed server bill.
