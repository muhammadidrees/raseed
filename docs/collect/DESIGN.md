# Raseed Collect — design study

Status: **draft for review** · Dec 2026 · decisions in §13 resolved 8 Dec 2026
Platform-wide architecture, portability (AWS) and the locked-document model: [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md).
Scope: what the product is, who uses it, what it produces, how it behaves — before building the server version.

---

## 1. The problem, precisely

In a typical Pakistani apartment building (and in committees, small academies, mosques, van services) money is collected like this:

1. A collector (chowkidar / manager) goes door to door, or residents come to him.
2. He takes cash and writes it in a notepad, sometimes signs a slip.
3. Later (weekly? monthly? whenever) someone types the notepad into an Excel sheet.
4. Cash is handed to the treasurer / committee, usually with no record of the handover.

What goes wrong — and what we must fix, in order of how much it hurts:

| # | Pain | Who feels it |
|---|------|--------------|
| 1 | **"I already paid you."** Disputes with no proof on either side. | Resident, collector |
| 2 | **Where did the cash go?** No record of what the collector handed over. Suspicion, even when he's honest. | Committee, collector |
| 3 | **Who hasn't paid?** Nobody knows the defaulters without going through the notepad. | Committee, collector |
| 4 | **Typing the notepad into Excel** — slow, error-prone, done late. | Treasurer |
| 5 | **"How much do I owe?"** Residents ask the collector, who has to work it out. | Resident, collector |

The product succeeds if, after one month in a real building, **the notepad and the Excel typing are no longer needed** and disputes have a definite answer.

---

## 2. Who uses it

| Person | Literacy / device | Wants | Must never |
|---|---|---|---|
| **Collector** (chowkidar) | May not read; reads numbers. Cheap Android, patchy signal. | Know who to collect from, how much; give proof; be protected from accusations. | Type text, do arithmetic, decide rules, edit the past. |
| **Admin** (treasurer / committee member) | Literate, uses WhatsApp and maybe Excel. Phone first, laptop sometimes. | Set rules once; see totals, defaulters, cash with collector; export; fix mistakes. | Need training or a manual. |
| **Payer** (resident / member) | Mixed. Has WhatsApp. | Proof of payment; know balance; pay by bank sometimes. | Install anything or create an account. |
| **Platform owner** (you) | — | Onboard an organization in minutes; one codebase for every kind of org. | Write code per customer. |

---

## 3. Core concepts (the model)

Getting this right is the most important decision. The prototype computed everything on the fly from today's rules; that is **wrong** for money (see §9). The server version uses a **ledger**, like a bank statement:

- **Organization** — one building / committee / academy. Tenant boundary.
- **Unit** — who owes: a flat, a member, a student. Has a label (`702`), optional group (`Floor 7`), optional category (`Big flat`), optional counts (`Cars: 2`), contact (name, WhatsApp).
- **Charge rule** — how dues are created each month: *fixed*, *by category*, or *amount × count*. Rules have an **effective-from month**; changing the amount creates a new version, never rewrites the past.
- **Ledger entries** (per unit):
  - **Charge** (+): monthly dues, late fee, one-time charge, opening balance.
  - **Payment** (−): a receipt.
  - **Adjustment** (±): waiver, discount, correction — always with a reason and who did it.
- **Balance** = sum of entries. Allocation for display: payments settle the **oldest** charges first.
- **Handover** — collector → treasurer cash transfer, confirmed by the treasurer.
- **Receipt** — a **locked document**: everything printed on it is frozen at the moment it is issued, fingerprinted with a SHA-256 hash and chained to the previous receipt. Changing prices, rules, the flat's resident or the receipt design never changes an issued receipt. It can only gain a status (e.g. **Cancelled**), never be edited. See §14.
- **Org settings** chosen by the admin during setup (and changeable later, effective from the next month):
  - **Late fee mode** — *Automatic* (added after the due day, admin can waive) or *Needs approval* (admin reviews a list each month and taps Apply / Skip; until applied, nobody owes it).
  - **Who can record bank payments** — *Admins only* or *Admins and collectors*. If collectors can, the admin also picks: *issue receipt immediately* or *issue after an admin checks the bank* (default).

Everything the user sees (receipt, statement, grid, report) is a view of this ledger. Nothing is ever deleted; corrections are new entries.

### When charges appear
- Monthly charges for month M are created on the **1st of M** (lazily, the first time anyone opens the org that month — idempotent, so no cron is needed).
- Late fee for month M: after the due day, if M is not fully paid — *Automatic* mode creates the charge; *Needs approval* mode puts the unit on the admin's **Late fees to review** list instead (Apply all / Apply / Skip; a skip is recorded so it isn't asked again).
- Charges are **never** created for months before the org's start month. Old arrears come in as an **opening balance**.

---

## 4. Outputs — what the product produces

### 4.1 Receipt (the core output)
Sent on WhatsApp as a link; opens a page on `raseedhq.com/r/<token>`. The link *is* the verification: it's on our domain, can't be edited, and shows **CANCELLED** in red if it was voided.

```
 ┌────────────────────────────────────────────┐
 │  Gulshan Heights           Receipt R-0412  │
 │  Payment receipt · رسید      8 Dec 2026 4:12pm │
 │                                            │
 │  ✓ RECEIVED   Rs 12,500                    │
 │  Flat 702 · Ahmed Khan · Cash              │
 │  Collected by: Rafiq (chowkidar)           │
 │                                            │
 │  🏠 Maintenance — Nov 2026        5,000     │
 │  🚗 Parking (1 car) — Nov 2026    1,000     │
 │  ⏰ Late fee — Nov 2026             500     │
 │  🏠 Maintenance — Dec 2026        5,000     │
 │  🚗 Parking (1 car) — Dec 2026    1,000     │
 │  ───────────────────────────────────────   │
 │  Balance after this payment     Nil ✓      │
 │  Paid up to: December 2026                 │
 │                                            │
 │  [ View full statement ]                   │
 │  Fingerprint 7F3A-91C2-0B5E-44D8  [QR] ✓   │
 └────────────────────────────────────────────┘
```

New vs prototype: **collected by**, **paid up to**, **statement link**, **cancelled state**, time of day, **fingerprint** (first 16 hex digits of the receipt's SHA-256; the QR opens the verify page, which re-checks the hash). A PDF of the receipt is generated once, stored, and never regenerated (§14). WhatsApp link preview (Open Graph) shows "✓ Rs 12,500 received — Flat 702" even before opening.

WhatsApp message (Roman Urdu + English, short — the link carries the detail):
```
✅ Gulshan Heights — Rs 12,500 received
Flat 702 · Nov + Dec 2026 · Cash
Balance: Nil 👍
Receipt R-0412: raseedhq.com/r/k3f9…
```

### 4.2 Statement (per unit, for the payer)
`raseedhq.com/s/<token>` — a standing link per unit. Shows current balance, **paid up to** month, and the last 12 months of charges and receipts. Sent with reminders and linked from every receipt. Answers "how much do I owe?" without asking anyone.

### 4.3 Reminder
Admin (or collector) taps **Remind** on an unpaid unit → WhatsApp opens with:
```
Assalam o Alaikum, Flat 305 — Rs 6,000 due for Dec 2026
(late fee of Rs 500 applies after 10 Dec).
Statement: raseedhq.com/s/…
```
One tap per unit. No automatic sending (that needs WhatsApp's paid API — later, if ever).

### 4.4 Monthly report (for the committee)
- Expected vs collected this month, % collected, by charge.
- Cash vs bank.
- Cash with each collector (collected − handed over).
- Defaulters: units with balance, sorted by months owed. **Private to admins.** Collectors see only the red/green grid they need to do the job — no list, no totals.
- **Excel export** (CSV) — one row per receipt, one column per charge; plus a "balances" export, one row per unit.
- **Print / PDF** button on the defaulter list, admin only, for when the committee decides to put it on the notice board. Options when printing: flat numbers only, or with amounts.

### 4.5 Handover slip
When the treasurer confirms receiving cash: "Rafiq handed over Rs 84,000 on 8 Dec (receipts R-0391 → R-0412)". Both see it; it closes the loop on pain #2.

---

## 5. Collector app — screens and behaviour

Design rules:
1. **Numbers, colours, icons; Urdu words as secondary.** No screen requires reading a sentence.
2. **Never type.** The only input is a big number pad, and only for partial payments.
3. **The app computes; the collector confirms.**
4. **Every action gives a big, unambiguous result** (green tick screen).
5. **Mistakes are cheap to undo immediately, impossible to hide later.**

### 5.1 Home
```
 Gulshan Heights                    ⚙
 December 2026
 ████████░░░░░░  22 / 72 ✓
 💵 آپ کے پاس  Rs 84,000        ← cash in hand (since last handover)

 منزل
 [1]¹ [2]⁵ [3]⁷ [4✓] [5]⁷
 [6]⁷ [7]⁸ [8]⁸ [9]⁷           ← red number = flats still owing

 ┌──────┐ ┌──────┐
 │ 701  │ │ 702⁺¹│               ← +1 = older month unpaid
 │5,000 │ │12,500│
 └──────┘ └──────┘   …
```
Unit states: **green ✓** paid · **orange** partly paid · **red** unpaid · **blue ✓** paid in advance · **grey** paused/vacant.
For orgs with one group (a committee), the floor row is hidden. For big orgs (> ~150 units) add a **🔢 number search** (type 702 on the number pad).

### 5.2 Unit → collect
Breakdown by month with icons and amounts, big total, 💵 Cash / 🏦 Bank, one green **✓ Rs 12,500 وصول** button, and "other amount" number pad. Shows last 3 receipts with a resend button.

### 5.3 After recording
Big ✓, amount, receipt number, **WhatsApp** button (opens the payer's chat if a number is saved, otherwise the contact picker), and **↩ Undo** for **5 minutes** (wrong flat / wrong amount — the most common honest mistake). After 5 minutes only an admin can cancel, with a reason. Undo does not delete anything: the receipt keeps its number and gets a *Cancelled — undone by collector* event, so the number sequence has no gaps (§14).

### 5.4 No signal
v1: a red "no internet" bar; the record button is disabled, so nothing is half-saved.
v2: record offline into a queue on the phone; the receipt link and WhatsApp button appear once it syncs. (A receipt number is only assigned by the server, so it can never clash.)

### 5.5 Sign-in
Admin taps **Add collector** → a QR code. The collector scans it once with the phone camera; the app is installed to the home screen and stays signed in. Admin can **revoke** a collector instantly (lost phone / left the job).

---

## 6. Admin app — screens and behaviour

Phone-first (the treasurer is on WhatsApp all day); works on laptop too.

### 6.1 Setup wizard (first run, ~10 minutes)
1. **What are you collecting for?** Building · Committee · Academy/Tuition · Other → pre-fills words and typical charges (editable).
2. **Who pays?** Three ways: generate a numbered building (floors × units, category per position); **paste from Excel** (label, name, phone, category — the treasurer already has this sheet); or add one by one.
3. **Charges.** Pre-filled from step 1; amounts entered here. Late fee on/off.
4. **Starting point.** Start month + **opening balances** (paste a column from Excel, or skip).
5. **Collectors.** Add one → QR.
6. **Done** → dashboard.

### 6.2 Dashboard
This month: collected / expected (%), outstanding total, cash with collectors, last receipts, **defaulters list with Remind buttons**.

### 6.3 Everything else
- **Units**: list, edit, pause (vacant), category/count changes take effect from the current month.
- **Rules**: change an amount → "from which month?" (default: next month).
- **One-time charge**: "Lift repair Rs 2,000 — all flats — January".
- **Record bank payment**: pick unit, amount, date, reference.
- **Adjust**: waive late fee, discount, correction — reason required.
- **Cancel receipt**: reason required; payer's receipt page shows CANCELLED.
- **Handover**: confirm cash received from a collector.
- **Reports & export**.
- **Members**: admins and collectors; revoke.

---

## 7. Permissions

| Action | Collector | Admin |
|---|---|---|
| See units, balances, own receipts | ✓ | ✓ |
| Record cash payment | ✓ | ✓ |
| Record bank payment | if the org allows it (setting) | ✓ |
| Confirm a collector's bank payment | — | ✓ |
| Review / apply late fees (approval mode) | — | ✓ |
| See / print defaulter list | — | ✓ |
| Undo own receipt within 5 min | ✓ | ✓ |
| Cancel a receipt (with reason) | — | ✓ |
| Waive / adjust / one-time charges | — | ✓ |
| Change rules, units, members | — | ✓ |
| Confirm handover | — | ✓ |
| Export / reports | — | ✓ |
| Payer (no account) | sees only their receipt / statement via link | |

Enforced in the database (row-level security + functions), not just hidden in the UI.

---

## 8. Edge cases and how they behave

| Situation | Behaviour |
|---|---|
| Pays two months at once | Covers oldest first; receipt lists both months. |
| Pays more than due | Excess shown as **advance**; future months auto-settle; unit shows blue ✓; "paid up to March 2027". |
| Pays less | Oldest lines covered first; unit turns orange; rest stays due. |
| Wrong flat / amount recorded | Collector taps Undo (≤ 5 min). Later: admin cancels with reason; new receipt issued. |
| Maintenance increased from January | New rule version from Jan; Nov/Dec charges unchanged. |
| Flat vacant for 3 months | Admin pauses unit from–to; no charges in that period; grey on grid. |
| Flat sold / new tenant | Name/phone updated; balance stays with the flat (committee decides to settle or waive). |
| Late fee disputed | Admin waives with reason; recorded in ledger. |
| Resident paid by bank transfer | Admin records it (with reference); receipt sent the same way. |
| Two collectors at once | Server assigns receipt numbers; no clash. |
| Collector's phone lost | Admin revokes; data is on the server, nothing lost. |
| Org started mid-year with old arrears | Opening balance per unit. |
| Rule removed | Stops future charges; past charges stay. |

---

## 9. What the current prototype gets wrong (honest review)

1. **Rules are retroactive.** Changing maintenance from 5,000 to 6,000 silently changes every past month and every balance. → Ledger with effective-dated rules (§3).
2. **No opening balances** → a real building can't start with existing arrears.
3. **No cash handover** → misses pain #2, which is the strongest reason a committee would adopt this.
4. **No undo for the collector; cancel has no reason.**
5. **Receipt lacks** collector name, "paid up to", cancelled state, statement link; receipt links are forgeable (data in the URL).
6. **No statement or reminders** → residents still have to ask "how much do I owe?".
7. **Advance payments** are a number, not shown as covered months.
8. **Setup is a laptop screen** with 72-row tables; treasurers are on phones; no Excel paste.
9. **Late fee is recomputed live**, so editing the late-fee amount changes past months too.

The rules engine (categories, charge types, allocation) and the collector screen design carry over; the storage model changes.

---

## 10. Deliberately out of scope (v1)

Expenses / building accounts · committee draws and payouts · complaints, visitors, notices · online payment collection (JazzCash/Easypaisa/cards) · automatic WhatsApp/SMS sending · multiple currencies per org · non-monthly cycles (quarterly/annual — v2, the ledger allows it).

Each is a real need somewhere; each would turn a simple tool into a half-built society-management app.

---

## 11. How we validate before building the server version

**This week, with the existing prototype on a phone:**

Collector tasks (hand him the phone, no explanation, observe):
1. Collect the full amount from flat 702.
2. Flat 305 gives Rs 3,000 only — record it.
3. Send the receipt on WhatsApp.
4. Which flats on floor 5 haven't paid?

Treasurer tasks:
1. How much was collected this month?
2. Export for your Excel sheet — is it what you'd type?
3. Change maintenance for big flats.

Record: could they do it unaided? where did they hesitate? what words did they use? Also ask the treasurer: *"Would you use this instead of the notepad next month?"* and *"What would stop you?"*

**Real inputs needed:** amounts, parking rule, late-fee rule, a photo of a handwritten receipt, the Excel headings.

---

## 12. Build plan

| Phase | Goal | Contents | Done when |
|---|---|---|---|
| **0 — Validate** | Learn from real users | Prototype test (§11), real numbers | Collector completes tasks 1–3 unaided |
| **1a — Foundations** | Make Raseed ready for money data | Server layer, auth/role helpers, migration runner, tests + CI, fixes from [`ARCHITECTURE.md`](../ARCHITECTURE.md) §4, org home page with modules, members page | Typecheck, tests and build green in CI; existing invoice flow unchanged |
| **1b — One real building** | Replace the notepad for one month | Ledger schema; locked receipts (§14); server-side recording; collector QR sign-in; receipts + statements by token; undo; handover; admin dashboard, bank payments, cancel/waive with reason; CSV export; installable on phone. You set the building up by hand. | A full month collected with no notepad; Excel typing replaced by export |
| **2 — Any organization** | Self-serve | Setup wizard + templates; Excel paste import; opening balances UI; reminders; one-time charges; pause units; offline queue | A second org (committee or another building) sets itself up without you |
| **3 — Distribution** | Get found | Play Store listing (wrapped web app); landing page in Urdu/English; pricing | First organization you didn't know finds it and uses it |

Phase 1a is roughly 3–4 days; 1b roughly 2–3 weeks. It should not start until Phase 0 says the collector can use the screen.

---

## 13. Decisions (resolved 8 Dec 2026)

1. **Late fee** — an option in setup: *Automatic* or *Needs approval* (§3).
2. **Bank payments** — an option for the admin: admins only, or admins and collectors; collector-recorded bank payments can wait for admin confirmation (§3, §7).
3. **Defaulter list** — private to admins; admins can print it if the committee wants (§4.4).
4. **Same product.** Collect is a module of Raseed — same login, domain and admin. An organization can use Invoices, Collect, or both. Raseed is becoming "paperless receipts and invoices".
5. **Locked receipts** — every issued receipt is immutable, hashed and chained; status changes are separate events (§14).
6. **Portability** — build so the whole system can move to AWS without a rewrite ([`ARCHITECTURE.md`](../ARCHITECTURE.md)).
7. Still open: **pricing** — free for the first building; decide after Phase 2 based on what a committee says it would pay.

---

## 14. Locked receipts — how they stay unchanged

**Goal:** a receipt issued on 8 Dec 2026 looks exactly the same in 2030, whatever happens to prices, rules, the flat's resident, the organization's name or the receipt design. It can be cancelled, but never edited or deleted. Anyone can check it hasn't been tampered with.

**How:**

1. **Snapshot at issue.** When a payment is recorded, the same database transaction writes a `documents` row with a **snapshot**: every value printed on the receipt (org name and address, receipt number, unit label, resident name, each line with month/charge/amount, total, mode, balance after, paid-up-to, collector name, time, and the **template version** used). Nothing on the receipt is looked up live afterwards.
2. **Fingerprint.** `content_hash = SHA-256(snapshot_text)`, where `snapshot_text` is the exact stored bytes of the snapshot. Verifying = hashing those bytes again; any tool (even `sha256sum`) can do it.
3. **Chain.** Each org's documents form a chain: `chain_hash = SHA-256(previous chain_hash + content_hash)`. Editing, inserting or deleting an old receipt breaks every later link.
4. **Write-once.** No UPDATE or DELETE on `documents`: no policies allow it, the app's database role has no such privilege, and a trigger rejects it anyway.
5. **Status is a separate event.** Cancelling adds a `document_events` row (who, when, reason), also chained. The verify page and the PDF viewer show a red **CANCELLED** stamp on top; the original stays exactly as issued. (For invoices later: *Issued → Paid* works the same way.)
6. **Template versions.** The receipt design is versioned; editing it creates a new version. Old receipts keep rendering with the version they were issued with.
7. **PDF generated once.** The first time a receipt's PDF is requested, the server renders it from the snapshot (fixed creation date = issue time), stores the file, and records `pdf_sha256`. It is never regenerated. The verify page also lets anyone drop in a PDF they received: it is hashed **in their browser** and compared.
8. **Outside copies.** Every resident holds their receipt's fingerprint in WhatsApp. The monthly report includes the **chain head** ("Ledger fingerprint for Dec 2026: 3C9A-…"), which the treasurer shares in the committee group. After that, even we could not rewrite December without it showing.

**Honest limit:** a hash proves a receipt matches what was recorded; it cannot stop someone with full database access from rewriting *and* re-hashing everything. Steps 3 and 8 make that detectable, because outside copies of the fingerprints exist. On AWS, stored PDFs can additionally go in S3 with **Object Lock** (compliance mode), which even the account owner cannot delete during the retention period.

**Receipt numbers** stay sequential per organization (R-0001, R-0002…), assigned inside the same transaction, so there are no gaps or duplicates. A cancelled receipt keeps its number; the payment it recorded is reversed by a ledger entry that points to it.

**Old invoices (contractor side):** under the privacy rule, contractor invoices stay in the browser. If wanted later, export can store only the invoice's fingerprint and number (no contents) so a client can verify a PDF — optional, not part of Collect.
