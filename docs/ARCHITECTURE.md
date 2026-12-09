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
6. **Supabase free isn't fit for real money records:** projects pause after a week without activity and have no point-in-time recovery. (Vercel is already on Pro, which allows commercial use.)
7. **Browser-direct writes can't build a locked ledger safely** — the receipt snapshot, hash and number must be produced in one server-side transaction.

## 3. Target architecture (decided 8 Dec 2026)

> **Update 9 Dec 2026 — Collect starts on Supabase, AWS stays the target.**
> To get a shared, real version running now, the Collect API runs as a
> Next.js route on Vercel (`app/api/collect`, pinned to `dub1` beside the
> Supabase database in eu-west-1) over two plain-Postgres tables
> (`collect_orgs`, `collect_receipts`; see `docs/collect/API.md` → Storage).
> Sign-in is the existing Supabase email + password. Cost: $0 on Free for the
> pilot, $25/month flat on Pro (with the spend cap on) before real money;
> one Micro instance serves well over 100 buildings.
>
> Kept portable on purpose: phones never touch the database (RLS on, no
> policies; only the server with the secret key); no Supabase-only features
> (no Realtime, Edge Functions, Storage, or auth-tied RLS); the money logic is
> TypeScript in `lib/collect/operations.ts` + `ledger.ts`; the database rules
> are plain SQL + pgcrypto. Moving to the design below = copy the two tables
> (`pg_dump`), implement `CollectStore` over `pg` in the Lambda, swap the
> sign-in check, and point `NEXT_PUBLIC_COLLECT_API_URL` at API Gateway.
> Cognito can migrate passwords at first sign-in (user-migration trigger), so
> nobody has to reset.

**Frontend on Vercel Pro (already paid). Backend fully on AWS, owned by us. No Neon, no Supabase for new work.**

```
 Phone / laptop browser
   │  Next.js pages on Vercel Pro (UI only; no database access)
   │  HTTPS + JWT
   ▼
 ┌──────────────────────── AWS, ap-south-1 (Mumbai) ─────────────────────────┐
 │ API Gateway (HTTP API)  ── JWT authorizer ──  Cognito user pool (admins)  │
 │   │  throttled                                                            │
 │   ▼                                                                       │
 │ Lambda: raseed-api (Node 22, TypeScript, Hono)   reserved concurrency 10  │
 │   │  inside the VPC, private subnets, no internet access needed           │
 │   ├────────► RDS PostgreSQL db.t4g.micro (private, encrypted, backups)    │
 │   └────────► S3 (VPC gateway endpoint, free): receipt PDFs, Object Lock   │
 │                                                                           │
 │ Parameter Store: DB password, signing keys   ·  CloudWatch logs (14 days) │
 │ AWS Budgets + Cost Anomaly Detection: email at $10 / $20 / $30            │
 └───────────────────────────────────────────────────────────────────────────┘
   all of it defined in code: infra/ (AWS CDK, TypeScript) — `cdk deploy` / `cdk destroy`
```

Three layers — only the top one knows what kind of organization it is:

| Layer | Contents | Used by |
|---|---|---|
| **Platform** | Organizations, members and roles, sign-in (passwords + device QR), **locked documents** (snapshot, hash, chain, status events, PDF), audit trail, file storage, spending guards | Every Raseed product |
| **Collect module** | Payers ("units"), groups, categories, charge rules, ledger, handovers, reports | Anything with recurring dues: buildings, committees (BC), academies, mosques, van services, gyms, clubs |
| **Templates** | Words and defaults: "Flat / Floor", "Member / Round", "Student / Class"; example rules | Setup wizard only |

No table or API endpoint is building-specific; "flat" and "floor" are just labels an org picks. A future product (e.g. one-off shop receipts, or locked invoices) adds a module on top of the same platform layer.

Why this shape:

- **Database is private.** Only the Lambda can reach it. Letting Vercel connect straight to RDS would mean either opening Postgres to the whole internet or paying Vercel $100/month per project for static IPs to allowlist. An API inside AWS avoids both.
- **Fixed, predictable bill.** The only always-on part is one small RDS instance at a fixed price. Everything else is per request and effectively free at this size. Nothing here can scale itself into a big bill: the Lambda has a concurrency cap, API Gateway is throttled, there's **no NAT gateway** (the classic surprise AWS charge), no RDS Proxy, log retention is capped, storage autoscaling has a maximum, and budget alarms email you early.
- **One backend for every client.** The Vercel site, the collector PWA and a future Play Store app all call the same API.
- **Learnable and reproducible.** Every resource lives in `infra/` as CDK code; you can read, change, tear down and recreate it.

Pieces:

| Piece | Choice | Notes |
|---|---|---|
| Database | RDS PostgreSQL 17, `db.t4g.micro`, single-AZ, 20 GB gp3, encrypted, 7-day automated backups + point-in-time restore, deletion protection | Plain SQL: tables, row-level security, functions; only extension `pgcrypto`. Upgrade to a larger instance or Multi-AZ later with a setting change. |
| API | One Lambda running [Hono](https://hono.dev) behind API Gateway HTTP API | Same code runs locally with `node` for development. Shares `lib/collection.ts` with the frontend. DB pool of 1–2 connections per Lambda; with a cap of 10 concurrent Lambdas the micro instance is never exhausted. |
| Admin sign-in | Cognito user pool, Essentials tier | Free up to 10,000 monthly active users. **Phase 1: no self sign-up, no emails.** Accounts are created for people (by you, later by the org owner on the Members page) with Cognito's admin-create-user: username = phone number (or email if they have one, never verified by SMS), password = a generated readable one (e.g. `mango-4821-river`), shared once on WhatsApp. First sign-in offers (doesn't force) changing it. Forgotten password → owner taps *Reset* and shares a new one. SES emails (reset links) come later, only if needed. **Later:** "Sign in with a WhatsApp code" — Cognito custom-auth Lambda triggers send a one-time code through AWS End User Messaging Social (WhatsApp Business; needs Meta business verification and an approved authentication template; Meta charges per message). SMS skipped: costly and unreliable for Pakistan. API Gateway checks the Cognito token before the Lambda runs. Cognito can't export password hashes, so moving off it later means a password reset — another reason to go passwordless with WhatsApp codes. |
| Collector sign-in | Our own device tokens | Admin shows a QR; the phone gets a long random token, stored hashed in Postgres, revocable per device. No password for someone who can't type. |
| Who can do what | Postgres row-level security + SQL functions | The Lambda runs each request in a transaction with `SET LOCAL app.user_id / app.org_id`; policies read `app.current_user_id()`. A bug in the API still can't read another org's data. |
| Files | S3 bucket with **Object Lock** (must be on from creation) | Receipt PDFs are write-once; DESIGN.md §14. |
| Secrets | SSM Parameter Store (SecureString) | Free, unlike Secrets Manager's $0.40/secret. |
| Migrations | Plain `.sql` files + `schema_migrations` table, run by a small migration Lambda during `cdk deploy` | Nothing pasted by hand; always know what's applied. |
| DB access for you | Session Manager port-forward through a `t4g.nano` you start only when needed (≈ $0 when stopped) | Lets you use `psql`/TablePlus on the private DB without opening it to the internet. |
| Region | `ap-south-1` Mumbai; Vercel functions pinned to `bom1` | Closest full AWS region to Pakistan. |

**Existing invoice tool:** keeps working on Supabase until its few tables (orgs, members, templates, waitlist, feedback) are moved to RDS and its pages switched to the API — a small, separate step after Collect is live. Contractor data still stays in the browser either way.

**Admin passwords on the move:** Cognito can't import Supabase's password hashes, so existing admins (today: you) set a new password once. Fine at this size.

## 4. Build order (replaces Phase 1a in DESIGN.md)

| # | Step | Why |
|---|---|---|
| 1 | `infra/` CDK app: VPC (no NAT), RDS, S3 + Object Lock, Cognito, API Gateway, Lambda, budgets | The whole backend, reproducible |
| 2 | `api/` Hono app: health check, auth middleware (Cognito JWT + collector tokens), `withTenant()` transaction helper | Skeleton every endpoint uses |
| 3 | Migration runner + first migrations: orgs, members (owner / admin / collector), collector devices, `app.current_user_id()` | Foundation; fixes problems 1 and 5 |
| 4 | Collect ledger + locked documents migrations (DESIGN.md §3, §14) with SQL tests | The money core |
| 5 | Tests + CI: vitest for `lib/` and the API, SQL tests against a throwaway Postgres in GitHub Actions; ESLint config | Money code needs tests; problem 3 |
| 6 | Frontend: org home, members page, collector screen and admin screens calling the API | What people use |
| 7 | Small fixes in the existing app: exact slug match, `middleware.ts` → `proxy.ts` | Problems 2 and 4 |

You run `cdk deploy` with your own AWS account; the code and docs say exactly what it creates and what it costs.

## 5. Cost — honest numbers

Approximate for `ap-south-1`, Dec 2026; confirm with the AWS Pricing Calculator.

| Item | Monthly |
|---|---|
| RDS `db.t4g.micro` (on-demand) | ≈ $12–14 |
| RDS storage 20 GB gp3 + backups (backups free up to DB size) | ≈ $2–3 |
| Lambda + API Gateway (well under 1M requests) | ≈ $0 (Lambda free tier is permanent) |
| Cognito (admins only) | $0 |
| S3 (PDFs ~30 KB each), CloudWatch logs, Parameter Store | < $1 |
| Bastion `t4g.nano` — only while you use it | ≈ $0 |
| **Total** | **≈ $15–20, flat** |

- The AWS account already exists, so new-account credits don't apply. Apply for **AWS Activate Founders** (self-funded startups, existing paid account is fine, needs a company website — raseedhq.com): $1,000 in credits, which is years of this setup. Lambda/API Gateway always-free allowances apply to any account, so without credits the real bill is just RDS.
- Nothing is deployed until the first building goes live; development uses a local Postgres in Docker ($0).
- After a few months of steady use, a 1-year reserved RDS instance cuts the biggest line by roughly a third.
- Growth path: more buildings mostly means more rows, not more servers. A `db.t4g.small` (roughly double) handles far more than the first hundred buildings.

### Why Postgres and not MongoDB

The "dynamic" parts — each org's charge rules, receipt layouts, the frozen receipt snapshot — are documents, and Postgres stores them as `jsonb`. The **money** parts need guarantees: one transaction that records the payment, numbers the receipt, hashes it and chains it; unique sequential numbers; sums for "who owes what"; tenant isolation enforced in the database. Postgres does all of that natively. MongoDB has no row-level security, and on AWS its native option (DocumentDB) has no free tier and starts around $80/month. Cost was never the database engine — it's whether a server runs all the time, and here one small fixed-price instance is the whole bill.

### Options considered and rejected

| Option | Why not |
|---|---|
| Neon (pay-per-use Postgres) | Your past bill blew up; usage-based pricing is hard to predict. |
| Aurora Serverless | Per-second billing, but waking from zero takes seconds and staying warm costs more than a micro RDS. |
| DynamoDB | Not SQL: reports, numbering and the hash chain would all be hand-built. |
| Vercel → RDS directly | Needs a public database, or $100/month static IPs on Vercel. |
| One Lightsail VM with app + Postgres | Cheapest, but you'd be the DBA for other people's money records — no managed backups or point-in-time restore. |
