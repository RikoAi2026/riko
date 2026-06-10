# New Skills — Validation Record (build slice 1)

Companion to `WORKFLOW_VALIDATION_AUDIT.md` and `SKILLS_ROADMAP.md`. The five skills in
build-order slice 1 (A1 close checklist, C1 CA sign-off, S1 statement of account, F1 runway
scenarios, S4 CMA data) were validated 10 Jun 2026 before any core-workflow map was authored.
No process step ships from model memory alone.

## A1 — Month-End Close Checklist ✅📋 (standard practice + cited statutory dates)

The close itself is standard practice (banks reconciled → sub-ledgers tied → recurring JEs →
GST tied → MIS out). The India-specific statutory anchors are cited:

- **GSTR-1 by the 11th** of the following month (monthly filers); **GSTR-3B by the 20th**
  (QRMP states 22nd/24th).
- **TDS deposit by the 7th** of the following month (March: 30 Apr).
- **PF and ESI contributions by the 15th** of the following month.
- **Professional tax**: state-specific — the playbook says "per your state", no invented date.
- Sources: [ClearTax GST calendar](https://cleartax.in/s/gst-calendar),
  [Treelife compliance calendar](https://treelife.in/calendar/compliance-calendar-june-2026/),
  [EZTax FY26-27 calendar](https://eztax.in/tax-compliance-calendar-it-tds-gst-roc).
- The T+N close-day pattern (T+1 banks/payroll, T+2 sub-ledgers, T+3 recurring JEs,
  T+4 review, T+5 lock + MIS) is the standard close cadence; the skill treats the day
  targets as the firm's own SLA, not law.

## C1 — CA Review & Sign-off ✅🔍 (UDIN facts cited)

- **UDIN is an 18-digit** system-generated number: YY (year) + 6-digit ICAI membership
  number + 10 random alphanumerics.
- Generated **at signing, or within 60 days** of signing (extended from 15 days by the
  ICAI Council, 405th meeting, Sep 2021).
- Mandatory for certificates/attest functions by full-time practising CAs; carries a QR
  code; verifiable at udin.icai.org. Purpose: stop non-CAs impersonating CAs.
- Sources: [ICAI UDIN FAQs (PDF)](https://udin.icai.org/assets/images/FAQs%20on%20UDIN.pdf),
  [ICAI UDIN portal](https://udin.icai.org/),
  [Taxmann UDIN guide](https://www.taxmann.com/post/exam/all-about-unique-document-identification-number-udin-for-practicing-chartered-accountants/).
- **Honesty boundary in the skill:** Riko PREPARES the review pack and logs the sign-off;
  the CA generates the actual UDIN on the ICAI portal themselves — Riko never generates
  or fakes a UDIN. The skill stores the number the CA brings back, nothing more.

## S1 — Customer Statement of Account ✅ (standard practice)

Party ledger statement: opening balance → dated transactions (invoice/receipt/CN-DN with
voucher numbers) → closing balance, plus an ageing strip. This is the standard ledger-
statement format every Tally user exports today; no statutory claims are made. Honesty:
"statement of account, not a demand notice; balances per books — ask the party to confirm."

## F1 — Cash Runway Scenarios ✅ (standard FP&A, soft claims only)

Runway = available cash ÷ average net burn (trailing 3 months). Levers modelled as simple
deltas on burn/inflows (marketing cut, hire, price change, payable deferral). The skill is
explicit: **directional, not a forecast** — no statistical model claimed (same honesty rule
as receivables-risk-scoring). The 13-week cash flow remains the operational forecast.

## S4 — CMA Data Preparation 🔍 (cited)

- **CMA (Credit Monitoring Arrangement) data** is the standard lender workbook for
  CC/OD/term-loan appraisal and renewal — past 2 years actuals, current-year estimate,
  projected years.
- **Six-statement structure**: (I) particulars of existing/proposed limits; (II) operating
  statement; (III) analysis of balance sheet; (IV) comparative current assets / current
  liabilities; (V) **MPBF computation**; (VI) fund flow statement.
- **MPBF (Tandon Committee)**: working-capital gap = current assets − current liabilities
  other than bank borrowings. **Method I**: MPBF = 75% of the gap. **Method II (most
  commonly applied)**: borrower margin = 25% of total current assets, i.e. MPBF =
  75% of current assets − other current liabilities. Method II is the stricter, standard
  basis.
- Sources: [TaxGuru — CMA Data, an insight](https://taxguru.in/finance/credit-monitoring-arrangement-cma-data-insight.html),
  [Fortrisk — MPBF method](https://fortriskconsulting.com/mpbf/),
  [IJCRT — CMA & MPBF paper](https://ijcrt.org/papers/IJCRT2405164.pdf),
  [Finaxis — bank CMA formats](https://finaxis.in/msme-loan-cma-data-format-as-per-bank-requirements/).
- **Honesty boundary:** each bank has its own CMA template and margin norms — the skill
  produces the standard six-statement working labelled "indicative — your bank's format
  and sanction terms govern", consistent with the banking-skills validation record.

## The `ca` role (structural)

The Viewer role is read-only and mislabelled "great for CAs". A practising CA reviews,
annotates, and signs (UDIN), and often works across clients. The new `ca` role is
read-heavy on the books (no draft/approve/post on client entries — maker ≠ checker is the
client's chain, the CA is the external reviewer) plus `clients.view` for the practice view.

*Validated 10 Jun 2026. Anything beyond these claims stays out of the playbooks.*
