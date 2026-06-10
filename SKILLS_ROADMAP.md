# Skills Roadmap — per-stakeholder gap analysis + proposals

**Date:** 10 Jun 2026 · **Library today:** 46 skills (45 real + the Custom template)
**Method:** inventory of `procedures.ts` × the 9 roles in `rbac.ts`, mapped to the three buyer
personas (Founder / Accountant / Chartered Accountant) + the supporting roles. Every proposal
carries a validation flag per the workflow-validation gate (WORKFLOW_VALIDATION_AUDIT.md):

- ✅ **standard practice** — well-known workflow, spot-check before shipping the map
- 🔍 **research + cite first** — real but rule-bound; validate against the law/portal before authoring the core workflow
- 📋 **founder doc helps** — strongest if Bhaskara/Harsh supply the worked detail (like the GST/TDS HTMLs)

---

## 1. Coverage today, by stakeholder

| Stakeholder | Role(s) in app | Coverage | What exists |
|---|---|---|---|
| Founder | admin, manager | **Decent** | daily-founder-briefing, monthly-mis, cash-flow-13w, multi-bank-treasury, weekly-sales-pulse, top-customer-health-scan, channel-performance-memo, sales-forecast-update, wc-gap-financing-scan, reorder, dead-stock |
| Accountant | accounts-head, accounts, junior-accounts | **Strong on transactions, missing the close** | bank-recon, quick-post-adjustments, voucher-proposal, post-to-tally, 3 imports, payroll-je, three-way-match, GST×3 + GSTIN validation, TDS×3, monthly-payables, voucher-anomaly-scan, report-consistency-audit |
| Chartered Accountant | **none** (only read-only `viewer`) | **Nearly empty** | year-end-audit-pack, rev-rec-memo — and no role that can review, sign, or see across clients |
| Sales team | sales, field-sales | Light but present | customer-health-snapshot, draft-call-script, meeting-prep-brief, send-reminders, schedule-follow-up |
| Banker | icici-rm | Good (validated) | icici-stock-book-debt, icici-credit-pack, drawing-power-monitor, portfolio-early-warning |

**Two structural gaps:**
1. **No CA role.** The Viewer role ("great for CAs") is read-only — a real CA *reviews, annotates,
   signs (UDIN), and works across many clients*. The CA needs a desk like the ICICI Desk, not a viewer badge.
2. **No close orchestrator.** We have every month-end piece (recons, JEs, GST ties) but no skill that
   runs the *close itself* — the checklist Ramp Stack leads with.

---

## 2. Proposed new skills — FOUNDER (admin / manager)

The founder buys *decisions*, not workpapers. These are decision-grade.

| # | Skill | What it does | Flag |
|---|---|---|---|
| F1 | **Cash Runway Scenarios** | What-if on 4-5 levers (cut marketing 20/50%, hire +2, raise prices 5%, delay a payable batch) → runway per scenario + a recommendation. The "can I afford this?" answer. | ✅ |
| F2 | **Weekly Investor Update Draft** | Friday 5 PM: cash + runway, MRR/revenue, wins, concerns, asks — an editable email draft. | ✅ |
| F3 | **Hiring Affordability Check** | Role + salary → full CTC load (PF, ESI, gratuity, bonus) → runway impact + breakeven contribution. | 🔍 (CTC components) |
| F4 | **Burn & Spend Creep Review** | Top spend lines vs trailing 3 months; flags creep (subscriptions, marketing, freight). The "where did the money go" sweep. | ✅ |
| F5 | **Pricing & Margin Review (SKU)** | Quarterly GM by SKU; under/over-priced flags vs category; price-change candidates. | ✅ |
| F6 | **Founder's Month-End Read** | The dual-output pattern: 1-page plain-language read of the MIS — 3 sentences, 3 KPIs, 3 actions, 1 risk. Rides on monthly-mis. | ✅ |
| F7 | **Debt & EMI Schedule** | Every loan/CC/OD on one page — outstanding, rate, EMI, next due, prepayment math. | ✅ |
| F8 | **Compliance Penalty Exposure** | Live meter of late-fee + interest exposure (GST ₹50/day + 18% p.a., TDS 234E ₹200/day, PF/ESI damages) if today's overdue items stay unfiled. | 🔍 (rates per statute) |

## 3. Proposed new skills — ACCOUNTANT (accounts-head / accounts / junior)

The accountant's calendar is the close + statutory deadlines. These fill the real month.

| # | Skill | What it does | Flag |
|---|---|---|---|
| A1 | **Month-End Close Checklist** ⭐ | THE missing orchestrator: generates the T+N close calendar (banks reconciled → sub-ledgers tied → depreciation + prepaids posted → GST tied to books → MIS out), tracks each item, launches the other skills, shows "Close: 8/12 done". Ramp's centerpiece, Riko's gap. | ✅ 📋 |
| A2 | **Ledger Scrutiny & Cleanup** | Classic Tally hygiene: creditors with debit balances, debtors with credit balances, suspense entries, unmapped ledgers, stale advances. Per-ledger fix suggestion. | ✅ |
| A3 | **Fixed Asset Register + Depreciation Run** | FAR from the books; depreciation both ways — Companies Act Sch II (useful life, SLM/WDV) for books and IT Act block-of-assets WDV for tax — with the JE batch. | 🔍 (Sch II lives, IT blocks) |
| A4 | **Prepaid & Provision Schedules** | Recurring month-end JEs: insurance/AMC/rent amortisation, expense provisions, auto-reversing accruals. The "9x faster recurring schedules" Ramp claim, India edition. | ✅ |
| A5 | **Balance Confirmation Letters** | Year-end debtor/creditor confirmations: per-party balance + ledger extract + letter, batch-dispatch, response tracker. | ✅ |
| A6 | **E-invoice / E-way Bill Gap Check** | For >₹5Cr-turnover businesses: which B2B invoices need an IRN and don't have one; e-way bills missing on >₹50k movements. | 🔍 (thresholds) |
| A7 | **26AS / AIS vs Books Recon** | TDS *credit* recon (the mirror of our TDS-deducted skills): what customers deducted on us per 26AS/AIS vs the TDS-receivable ledger; missing-credit chase list. | 🔍 |
| A8 | **Payroll Statutory Pack (PF / ESI / PT)** | Monthly challan prep by the 15th: PF ECR, ESI contribution, PT by state; with the payroll-je tie-out. | 🔍 (current rates) |
| A9 | **Cash Book Hygiene Check** | Negative-cash days (the classic Tally error), cash payments >₹10k/day/person (Sec 40A(3) disallowance), round-sum patterns. | 🔍 (40A(3)) |
| A10 | **Branch / Inter-company Recon** | If 2+ companies or branches in Tally: inter-co balances that should mirror but don't; netting JE proposal. | ✅ |

## 4. Proposed new skills — CHARTERED ACCOUNTANT (new `ca` role needed)

Two layers: **per-client sign-off work** (the CA acting on one client's books) and **practice-level
work** (the Anand persona across 18 clients). Both need the CA Desk (see §6).

**Per-client (sign-off grade):**

| # | Skill | What it does | Flag |
|---|---|---|---|
| C1 | **CA Review & Sign-off Note** ⭐ | The glue: CA opens any Riko deliverable (GSTR-3B pack, MIS, TDS return), reviews with annotations, records observations + qualifications, signs off (UDIN-style log). Turns the CA from viewer into participant. | ✅ |
| C2 | **Tax Audit Pack (Form 3CD prep)** | The September monster: 44AB tax audit working — clause-wise 3CD prep (40A(3) cash, 43B disallowances incl. (h) MSME, TDS defaults, related-party, quantitative details) with evidence links from the books. | 🔍 📋 (clause-wise) |
| C3 | **GSTR-9 / 9C Annual Return Prep** | The December monster: annual return + reconciliation statement — books vs 12 filed 3Bs vs 2B/8A; table-wise draft. | 🔍 📋 |
| C4 | **Advance Tax Computation** | Quarterly (15 Jun/Sep/Dec/Mar): projected profit → instalment due → 234B/234C interest exposure if skipped. | 🔍 |
| C5 | **Certificates Desk** | The CA's bread-and-butter certificates: net-worth, turnover, 15CB (foreign remittance) — data pulled from books, certificate drafted, UDIN log. | 🔍 |
| C6 | **ROC Annual Filing Prep (AOC-4 / MGT-7)** | For Pvt Ltd clients: financials + annual-return data marshalled into the MCA filing shapes, due-date tracked. | 🔍 |

**Practice-level (the Anand cockpit):**

| # | Skill | What it does | Flag |
|---|---|---|---|
| C7 | **Cross-Client Deadline Radar** | Every GST/TDS/ROC/advance-tax deadline across all clients, next 30 days, sorted by risk. The morning page of a practice. | ✅ |
| C8 | **Portfolio Morning Brief** | Which clients moved into trouble overnight, which deadlines hit this week, which staff are overloaded. | ✅ |
| C9 | **Batch Skill Run** | One skill × N clients ("run GSTR-2B recon for these 8") with a roll-up summary. The Post-to-Tally batch pattern, applied across clients. | ✅ |
| C10 | **Partner Quality Review Sample** | Picks N posted/approved jobs across clients for partner-level QA; records review outcomes. Maker≠checker at the practice level. | ✅ |
| C11 | **New Client Onboarding** | Wire Tally, map ledger conventions, set the filing calendar, assign staff, baseline-health scan. | ✅ |

## 5. Proposed new skills — supporting roles

| # | Skill | For | What it does | Flag |
|---|---|---|---|---|
| S1 | **Customer Statement of Account** ⭐ | sales, field-sales, accounts | The most-requested artifact in Indian B2B: party ledger statement (opening, invoices, receipts, closing) as a clean PDF, WhatsApp-ready. "Bhai, statement bhej do." | ✅ |
| S2 | **Collections Day Plan** | field-sales | Route-ordered list of overdue parties to visit today — amount, ageing, last promise, suggested script line. | ✅ |
| S3 | **Approval Queue Digest** | manager, admin | Every pending approval batched into one sweep — vouchers by amount tier, with one-tap approve per item. | ✅ |
| S4 | **CMA Data Preparation** | icici-rm, accounts-head | The classic bank-borrowing document: CMA format (operating statement, balance-sheet analysis, MPBF working, fund-flow) for CC renewal/enhancement. Banks literally ask for this by name. | 🔍 📋 |
| S5 | **Stock Audit Pre-Check** | icici-rm, accounts | Before the bank's annual stock audit on a CC account: stock statement vs books vs physical, insurance validity, creditor netting — the audit-day readiness pack. | 🔍 |
| S6 | **Audit PBC Tracker** | viewer (auditor), accounts-head | "Prepared by client" list for the statutory audit: who owes which schedule, status, evidence links. | ✅ |

---

## 6. Role → what works best (the stakeholder map)

| Role | Persona | Best existing skills | Top proposed | Structural note |
|---|---|---|---|---|
| **admin** (Owner 👑) | Yogesh — founder | daily-founder-briefing, cash-flow-13w, multi-bank-treasury, top-customer-health-scan, monthly-mis | F1 runway scenarios, F6 month-end read, F7 debt schedule, S3 approval digest | Today screen already his home; approvals need the digest |
| **accounts-head** (🎯) | Sunil — owns the books | bank-recon, gstr-3b, quick-tds-return, post-to-tally, monthly-payables | **A1 close checklist**, A2 ledger scrutiny, A3 FAR/depreciation, S4 CMA | The close checklist becomes his home surface |
| **accounts** (🧾) | finance ops | imports ×3, quick-post-adjustments, voucher-proposal, vendor-gstin-validation | A4 prepaid schedules, A7 26AS recon, A8 payroll statutory, A9 cash hygiene | Lives in Entries; skills feed his queue |
| **junior-accounts** (📋) | clerical / drafts only | bulk-invoice-extraction, spreadsheet-import, bank-statement-import | (same imports — more upstream drafting, no approvals) | Drafts route up; no new skills needed so much as more draft sources |
| **manager** (💼) | business-unit head | weekly-sales-pulse, channel-performance-memo, reorder-recommendations | S3 approval digest, F4 burn review | Mid-tier approver — the digest is his |
| **sales** (📈) | sales lead | customer-health-snapshot, meeting-prep-brief, send-bulk-reminders | **S1 statement of account**, S2 collections plan | Statement-of-account is the daily ask |
| **field-sales** (🚗) | on-ground | draft-call-script, schedule-follow-up | S1, S2 | Mobile-first; WhatsApp output |
| **viewer** (👁️) | external reviewer | year-end-audit-pack (read) | S6 PBC tracker (read+annotate) | Fine for auditors; **wrong for CAs** |
| **icici-rm** (🏦) | banker | icici-credit-pack, portfolio-early-warning, drawing-power-monitor | S4 CMA data, S5 stock-audit pre-check | Already validated; CMA completes the lending story |
| **`ca` (NEW)** | Anand — CA / firm | — | C1 sign-off ⭐, C7 deadline radar, C2/C3 the season packs, C9 batch run | **The missing role.** A CA Desk patterned on the ICICI Desk: per-client sign-off + cross-client radar |

---

## 7. Recommended build order (when we build)

1. **A1 Month-End Close Checklist** — the accountant flagship; orchestrates skills we already have; the Ramp-validated centerpiece. 📋 a worked close-calendar doc from you makes it perfect.
2. **`ca` role + C1 CA Review & Sign-off** — cheapest structural fix with the biggest story change: the CA becomes a participant (review → annotate → sign) instead of a viewer.
3. **S1 Customer Statement of Account** — tiny build, massive real-world resonance; every Indian SMB asks for this weekly.
4. **F1 Cash Runway Scenarios** — the founder wow; interactive what-if in chat.
5. **S4 CMA Data Preparation** — completes the ICICI/banking story (validated method needed first 🔍).
6. **C7 Cross-Client Deadline Radar** — the first practice-level CA skill once the role exists.

Per the validation gate: nothing 🔍 ships a core-workflow map from model memory — research + citation first
(as done for banking/DP/EWS), and 📋 items go best with a worked doc from the founders, like the GST/TDS
workflows that seeded those maps.
