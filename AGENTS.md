# Raseed (makula-raseed) — agent notes

## Stack

- Next.js App Router (16.x), React 19, Mantine v9
- PDF: `@react-pdf/renderer` + viewer packages
- Backend: Supabase (Postgres + Auth + RLS). SQL migrations live in `supabase/migrations/`.
- Hosting: Vercel (apex `raseedhq.com`).

## Product surface

| Route | Purpose |
| --- | --- |
| `/` | Marketing landing page + waitlist form. Server component forwards `?code=` to `/admin/auth/callback` as a belt-and-braces fix for Supabase Site-URL fallbacks. |
| `/legacy` | Original generic invoice tool (no template, no namespace). Kept for backward compat |
| `/{slug}` | Tenant invoice form for a published org template (e.g. `/makula`, `/acme`) |
| `/admin/login` | Email + password sign-in (un-advertised; share creds 1:1 during alpha) |
| `/admin/auth/callback` | OAuth/OTP code exchange route. Currently unused by the login form (we use password auth) but kept for future password-reset / OAuth flows. |
| `/admin` | Lists orgs the signed-in user belongs to. Each card shows only the products that org uses (`organizations.products`): invoices → Draft/Published badge, Edit template / View live; collect → Open. Someone whose only org is Collect-only goes straight to `/c/{slug}/admin` and never sees this list. |
| `/admin/o/{slug}/template` | Template editor for that org. Two-column layout: form on the left, **live PDF preview** on the right (sticky, fed with synthetic sample contractor data — see `app/components/admin/TemplatePdfPreview.tsx`). Header has org name, Draft/Published badge, "Open live" button, and a Save button. |
| `/admin/account` | Change password (and view email) |
| `/admin/demo` | Public demo of the template editor — same 2-column form + live preview, but saves to `localStorage` only. No auth. Linked from landing page hero CTA + footer. |
| `/demo` | Public contractor view that reads the demo template from `localStorage`. Mirrors `/{slug}` for prospects. |
| `/collect` | **Raseed Collect proof of concept** — collector (chowkidar) screen: floor picker (red count of units still owing), unit grid (green paid / orange partial / red unpaid / blue advance), tap → dues by month computed from rules → one green ✓ → done screen with locked-receipt fingerprint, WhatsApp share and a 5-minute Undo. Cash-in-hand chip; bank payments follow the admin's policy. Urdu labels + icons, no typing except the optional number pad. |
| `/collect/admin` | Collect admin (owner/admin only): Overview (one-time collections with progress, WhatsApp announcement and Stop; totals by method, cash with collectors + handovers, non-cash payments to confirm, late fees to approve, CSV export, ledger hash-chain check), Who owes (private, printable, reminders, waive with reason), Receipts (search, resend, cancel with reason), Settings (details per unit, charges with live "paid by N" preview, late fee, payment methods, "collectors can choose what is paid"), Flats/Members/Students (one column per detail, monthly amount, layout generator, phone, opening balance). |
| `/collect/setup` | Redirects to `/collect/admin`. |
| `/c/{slug}`, `/c/{slug}/admin` | **Collect for a real organization** — same screens as `/collect`, but signed in (Supabase, `/admin/login`) and talking to the server API, so every phone sees the same data. Members only (`owner` → owner, `editor` → admin). First visit: the owner picks a template, with example data (wipeable: "Start for real") or empty. Linked from the "Collect" button on `/admin` org cards. |
| `/s/{token}` | **Short public reminder (statement) link** — one permanent 10-character code per unit (`collect_links`); shows what the unit owes now, worked out on every visit. |
| `/r/{token}` | **Short public receipt link** for server receipts (10-character random token). Loads the locked text, re-checks the fingerprint in the browser, shows live CANCELLED status. |
| `/collect/r?d=…` | Public receipt page for the demo. The locked snapshot + its SHA-256 are encoded in the link; the page re-hashes and shows "fingerprint matches" or a tamper warning. |
| `/collect/s?d=…` | Public statement page (what a unit owes, by month) — linked from WhatsApp reminders. |

## Privacy / product rule

- **Contractor data** stays in the **browser** (`localStorage`, keys namespaced per org slug when using `/{slug}`):
  - Personal info (name, email, tax ID, address)
  - Contractor's bank info ("Payment Details" — where they want to be paid)
  - Line items, amounts, dates
- **Server** stores only org metadata, published **invoice templates**, and the **waitlist** table.
- On tenant routes the **"Billed To" company is server-driven** (locked to the published template — that's the org being invoiced); the `CompanyInfoAccordion` is hidden on tenant routes. The **bank ("Payment Details") is contractor-driven** even on tenant routes — the contractor edits it and it persists in localStorage.
- The legacy `/` route exposes everything as fully editable for backward compat.
- The contractor view (`AppShell.Footer` rendered by `app/app.tsx`) shows a small `ContractorPrivacyFooter` explaining the localStorage model and offering a **"Clear my data"** button. The clear action calls `clearContractorStorage(namespace)` (see `lib/storage-keys.ts`) and reloads the page.
- Admins who are signed in and members of the org get an **"Open admin" pill** in the contractor view header (`AdminJumpPill`). It's invisible to non-members so contractors never see it.

## Template config schema

Stored in `public.invoice_templates.config jsonb`. Parsed and shaped by [`lib/invoice-template.ts`](lib/invoice-template.ts) `parseInvoiceTemplateConfig`. All fields default safely if missing.

- `company` (CompanyInfo) — payee ("Billed To" on PDF; server-locked on tenant routes)
- `bank` (BankInfo) — only used as an initial pre-fill on first load; contractor can fully edit and persist over it
- `exportName` (string?) — short label used in PDF filename
- `currency` `{ code, symbol, position: "before"|"after" }`
- `invoiceNumberScheme` — one of:
  - `{ kind: "date_mmyy" \| "date_mmyyyy" \| "date_yyyymm" \| "date_yymm", prefix?: string }`
  - `{ kind: "custom", pattern: string }` — placeholders `{yyyy} {yy} {mm} {dd}` from invoice date
- `taxRate` (number, %), `taxLabel?`
- `dateFormat` — `"dd/MM/yyyy" | "MM/dd/yyyy" | "yyyy-MM-dd"`
- `dueTermsPresets` — array of `{ id, label, days }`. "custom" is always available as a fallback in the form.
- `contractorFields` — **ordered array** of custom fields for the contractor’s identity block (Personal Info + PDF “From:”), same `{ id, label, placeholder?, required }` shape as `bankFields`. Empty array hides Personal Info entirely. Defaults preserve legacy six-field EU-style ids (`name`, `email`, `taxID`, `street`, `city`, `zip`) so existing contractor localStorage still maps. The parser accepts the legacy visibility-object shape on read and converts it.
- `bankFields` — **ordered array** of custom Payment Details fields (same shape as `contractorFields`). Presets in the editor: EU IBAN, US ACH, UK sort code, or empty.
- `businessEmail?` — auto-fills the **To:** field of the contractor's export dialog (`mailto:` helper). When `showBusinessEmail` is `true` it is *also* printed under "Billed To" on the PDF.
- `showBusinessEmail` (boolean, default `true`)

The Makula-only Bonus Payout helper in [`invoice_data_form.tsx`](app/components/invoice_data_form.tsx) is gated on `storageNamespace === undefined` (legacy `/`) or `storageNamespace === "makula"`. **Known hack** — should become a per-org template toggle (e.g. `enableBonusPayout: boolean`) using the same pattern as `bankFields`. Tracked in "Open follow-ups".

## Auth model — email + password

We do **not** use magic links. Reasons:

- Closed alpha = manual provisioning. The owner (you) creates each customer's account by hand; sharing initial credentials over Zoom is the same effort.
- No reliance on transactional email — Supabase free-tier built-in SMTP throttles at 4 emails/hour, which is too low for development iteration.
- Customers can change their own password at `/admin/account` after first login.

Supabase Auth settings to confirm in the dashboard:

- **Authentication → Providers → Email**: enable email/password sign-in.
- **Authentication → Sign Up**: you can disable public sign-up entirely if you want — we don't expose a sign-up UI anyway. (RLS would still protect data even if a stranger signed up; they'd just have an empty `/admin`.)

## Local setup

1. Apply schema (one-time): use Supabase MCP `apply_migration` with each file in `supabase/migrations/`, OR paste them in order into the SQL editor.
2. `.env.local` should have `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (use the modern `sb_publishable_...` key from the Supabase dashboard).
3. Supabase **Authentication → URL Configuration** (only matters for OAuth / future password-reset flows; not required for email+password sign-in):
   - **Site URL**: `https://raseedhq.com`
   - **Redirect URLs**:
     - `http://localhost:*/admin/auth/callback`
     - `https://raseedhq.com/admin/auth/callback`
     - `https://www.raseedhq.com/admin/auth/callback`
     - `https://*.vercel.app/admin/auth/callback`
4. Bootstrap yourself: see "Provisioning runbook" below.

## Vercel

- Env vars `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` for Production + Preview + Development.
- Domains: attach `raseedhq.com` (and ideally redirect `www.raseedhq.com → raseedhq.com`).
- Deploy is git-driven (no `gh-pages` target — that script was removed).
- Server functions run in **Dublin** (`vercel.json` → `regions: ["dub1"]`), next to the Supabase database in eu-west-1. Route-level `preferredRegion` alone was ignored (functions landed in `iad1`, ~1.2 s per receipt page).
- Today `raseedhq.com` redirects to `www.raseedhq.com` (www is the primary domain in Vercel), so share links read `https://www.raseedhq.com/…`.

## Provisioning runbook (gated alpha)

Use this once for yourself, and again for every new customer until self-serve signup ships. Roughly 5 minutes per customer.

### 1. Create the org + empty template

Raseed is one product family: each org lists the products it uses in `organizations.products` (`'invoices'`, `'collect'`; default `'{invoices}'`, migration `20261210000000_organization_products.sql`). It decides where sign-in lands and which buttons `/admin` shows.

**A building / committee (Collect only)** — no invoice template:

```sql
INSERT INTO public.organizations (slug, name, products) VALUES ('<slug>', '<Building Name>', '{collect}')
ON CONFLICT (slug) DO NOTHING;
```

Then steps 2–3 below; the owner signs in, lands on `/c/<slug>/admin` and picks a template (example data or empty).

**An invoicing company** — via Supabase MCP `execute_sql` or the SQL editor:

```sql
INSERT INTO public.organizations (slug, name) VALUES ('<slug>', '<Org Name>')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.invoice_templates (organization_id, config, is_published)
SELECT id, '{}'::jsonb, false FROM public.organizations WHERE slug = '<slug>'
ON CONFLICT (organization_id) DO NOTHING;
```

### 2. Create the customer's auth.users entry with a starter password

Easiest path — **Supabase Dashboard → Authentication → Users → "Add user" → "Create new user"**:

- Email: customer's email
- Password: a randomly-generated string (use `openssl rand -base64 16` or a password manager)
- Auto Confirm User: ON

The user is created in a confirmed state and can sign in immediately.

Alternative (via SQL — handy if you want everything in one MCP call). Note this requires the `pgcrypto` extension, which Supabase enables by default:

```sql
INSERT INTO auth.users (
  instance_id, id, aud, role, email,
  encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at
)
VALUES (
  '00000000-0000-0000-0000-000000000000',
  gen_random_uuid(),
  'authenticated', 'authenticated',
  '<their email>',
  crypt('<starter password>', gen_salt('bf')),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{}'::jsonb,
  now(), now()
);

INSERT INTO auth.identities (
  id, user_id, identity_data, provider, provider_id,
  last_sign_in_at, created_at, updated_at
)
SELECT gen_random_uuid(), u.id,
  jsonb_build_object('sub', u.id::text, 'email', u.email),
  'email', u.email,
  now(), now(), now()
FROM auth.users u
WHERE u.email = '<their email>';
```

### 3. Promote them to owner

```sql
INSERT INTO public.organization_members (organization_id, user_id, role)
SELECT o.id, u.id, 'owner'
FROM public.organizations o, auth.users u
WHERE o.slug = '<slug>' AND u.email = '<their email>'
ON CONFLICT DO NOTHING;
```

### 4. Email them the credentials + URLs

Subject template:

> Your Raseed admin is ready
>
> Sign-in URL: https://raseedhq.com/admin/login
> Email: `<their email>`
> Temporary password: `<starter password>`
>
> Once you sign in, please change your password at https://raseedhq.com/admin/account .
>
> Your template editor: https://raseedhq.com/admin/o/`<slug>`/template
> Once you publish the template, your contractors can use https://raseedhq.com/`<slug>` .

### 5. Read the waitlist

```sql
SELECT email, company_name, contractor_count, message, created_at
FROM public.waitlist ORDER BY created_at DESC LIMIT 50;
```

(RLS allows INSERT from anon but no SELECT; service-role bypasses RLS.)

### Resetting a forgotten password (no email infra needed)

Customer emails you. Update directly:

```sql
UPDATE auth.users
SET encrypted_password = crypt('<new starter password>', gen_salt('bf')),
    updated_at = now()
WHERE email = '<their email>';
```

Tell them the new password and to change it at `/admin/account`.

## Routes that should NOT be linked publicly during alpha

- `/admin/login` — only share via 1:1 emails after waitlist reply. The landing footer has a small "Sign in" link so existing customers (and you) can find it without bookmarking the URL.
- `/legacy` — only kept for backward compat; small footer link.

## Commands

- `pnpm dev` / `pnpm build` / `pnpm lint`

## Raseed Collect (multi-tenant receipt book — in progress)

Goal: a generic, paperless receipt book for any recurring collection (apartment maintenance, committees, tuition…), multi-tenant on the existing `organizations` / `organization_members` model.

**Read [`docs/collect/DESIGN.md`](docs/collect/DESIGN.md) and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) first** (architecture audit; decided target = Vercel Pro frontend + AWS backend: RDS Postgres, Lambda API, Cognito, S3 Object Lock, CDK; locked/hashed receipts) — users, outputs, behaviour, edge cases, the ledger model, and the phased plan. It supersedes the storage approach below.

- **Engine** — `lib/collect/ledger.ts` (pure TS, no I/O; same code will run in the AWS Lambda). Generic: each org's `CollectConfig` (`lib/collect/types.ts`, model in DESIGN.md §15) defines `fields` (details per unit: `choice` | `number` | `yesno`), `charges` (`fixed` | `by_choice` | `per_count` with `free` allowance), `lateFee` (mode `automatic` | `approval`), `methods` (cash + bank/JazzCash/Easypaisa/custom, each with a collector policy) and `chooseLines` (collectors may earmark lines). Monthly charges are posted lazily and idempotently with the prices in force at posting time; one-time collections (`createCollection` — emergency repair, generator petrol) are posted once, priced the same three ways, never repeat and never trigger a late fee (DESIGN.md §15.6); payments settle oldest dues first unless earmarked; overpayment becomes advance; `requestId` makes retries idempotent. Schema-1 data converts on read (`migrateOrgData`).
- **Locked receipts** — `lib/collect/documents.ts` + `sha256.ts`: every receipt is a frozen snapshot (fixed key order) with `contentHash` and a `chainHash` linking it to the previous receipt. Price/template changes never touch issued receipts; cancel/undo is a separate event. See DESIGN.md §14.
- **Backend contract** — the UI only talks to `CollectBackend` (`lib/collect/backend.ts`). Every operation is written once in `lib/collect/operations.ts` and run by both backends:
  - `LocalBackend` — the public demo `/collect`: localStorage `raseed.collect.poc.v1`, seeded from a starting template in `lib/collect/templates.ts` (72-flat building by default; committee / academy via the demo Reset menu), plus a demo role switcher.
  - `HttpBackend` — real organizations at `/c/{slug}`, calling this app's API `app/api/collect/v1/orgs/[slug]/[...path]` (spec: [`docs/collect/API.md`](docs/collect/API.md)). Server code in `lib/collect/server/`: `api.ts` (routes + optimistic-locking retry, no Next/DB imports, tested), `store.ts` (`CollectStore` interface + `MemoryStore`), `supabase-store.ts`, `next.ts` (sign-in + membership via Supabase; server-only).
- **Server data (Supabase)** — migration `supabase/migrations/20261209000000_collect_server.sql` (applied 9 Dec 2026): `collect_orgs` (state jsonb without receipts + `version` + `demo`) and `collect_receipts` (insert-only; a trigger checks each receipt's hash and chain link; update/delete refused except wiping example data). RLS on, no policies: only the server touches them, with `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) — set in Vercel **Production** by the Supabase integration; add it to Preview and `.env.local` yourself. Each operation declares which receipts it reads, so most requests never load receipt text. Same tables move to RDS unchanged (ARCHITECTURE.md §3 update).
- **Install on phones** — each org has a manifest (`/manifest/{slug}`, start `/c/{slug}`) and icons (`/icons/*`); only `/c/{slug}` pages link it (not `/admin` or the sign-in page). Browsers never advertise it well, so `app/collect/InstallApp.tsx` shows an "Install Raseed on this phone" strip: Android opens Chrome's install dialog (or shows the ⋮ → Install app steps); iPhone shows the Safari steps (iOS 26: ••• → Share → View More → Add to Home Screen). Hidden inside the installed app and after "×". No offline support yet.
- **Local dev without the secret key** — `COLLECT_DEV_STORE=1 pnpm dev`: data in `.collect-dev.json`, every request is the owner, no sign-in. Only when `NODE_ENV=development`; impossible in a production build.
- **Tests** — `pnpm test` (vitest): `lib/collect/ledger.test.ts` (engine) and `lib/collect/server/api.test.ts` (API over `MemoryStore`: setup, short links, two saves at once, undo, permissions).
- **Not yet** — collectors' own sign-in (QR device tokens) and a Members page: until then owners/admins use the collector screen. Platform page for creating orgs/owners (still the SQL runbook above). Offline queue (DESIGN.md §5.4).
- Rule: everything configurable lives in admin setup; the collector screen only confirms an amount the app computed.

## Open follow-ups

- Next 16 deprecates `middleware.ts` in favor of `proxy.ts`. Build succeeds with a deprecation warning. Migrate when convenient.
- Switch `/[company]` from `force-dynamic` to `revalidate = 300` once tenant traffic is non-trivial; pair with `revalidatePath` from a server action on template save.
- Auto-increment invoice number scheme (deferred Phase 1.4). If a customer needs it, add `nextSeq` field in scheme + a `claim_invoice_number(slug)` SQL function (`security definer`) called via Supabase RPC at export time.
- ~~Demo `/admin` route with localStorage-backed template editor~~ — shipped as `/admin/demo` + `/demo`. Form body is shared with the real editor via `app/components/admin/TemplateEditorForm.tsx`. Demo state lives under `raseed.demo.*` localStorage keys (see `lib/demo-template.ts`).
- Once we adopt SMTP (e.g. Resend) for transactional email, switch the password-reset flow from "email me, I'll reset via SQL" to a real `/admin/forgot-password` UI using `supabase.auth.resetPasswordForEmail` + the existing `/admin/auth/callback` route.
- "Preview unpublished draft" — currently `Preview` on the editor page links to `/{slug}` which only shows published templates. If we want to preview unpublished drafts in admin, add `/admin/o/{slug}/preview` that loads the draft config and renders the contractor view directly.
- **Promote Bonus Payout to a per-org template toggle.** Replace the `slug === "makula"` check in `invoice_data_form.tsx` with `templateConfig.enableBonusPayout`. Same shape as `bankFields` / `contractorFields`. Trivial.
- ~~**Custom bank fields for non-IBAN markets.**~~ — shipped. `bankFields` is now an ordered array of admin-defined `{ id, label, placeholder?, required }` records keyed by stable id. `BankInfo` is `Record<string, string>` keyed by field id. Default field set kept (name/accountTitle/iban/bic, all required) so existing templates and contractor localStorage migrate without change.
