# Banking Workflows — Validation Record

Companion to `WORKFLOW_VALIDATION_AUDIT.md`. The 🟡 banking set was validated via the
**hybrid** method: researched + cited against real-world practice, with the founder
confirming the ICICI-specific number policy. **Decision (2026-06-09): keep the ₹1.82Cr
sample numbers (labelled "indicative, subject to ICICI review"), but make the *method*
Riko states real-world-correct.** Implemented as hand-authored playbooks on the 5 banking
skills — no demo numbers changed.

## What was validated (sources)

**1. CC/OD Drawing Power** (`icici-stock-book-debt`, `drawing-power-monitor`)
Standard formula: `DP = [insured paid-for stock − trade creditors − margin] + [book debts
≤90 days − margin]`, recomputed monthly from a stock statement no older than 3 months.
Margins are sanction-specific — **stock commonly ~25%, book debts often ~40%**.
- *Gap fixed (method, not numbers):* the app netted neither trade creditors nor the
  insured-stock rule, and used 25% on both legs. Playbooks now state the full formula,
  the creditor netting, insured-stock-only, the ≤90-day eligibility, and that margins are
  sanction-specific (the sample uses ICICI's indicated terms — confirm vs the sanction letter).
- Sources: [Banking School — DP calculation](https://bankingschool.co.in/loans-and-advances/how-to-calculate-the-drawing-power-of-a-cash-credit-account/),
  [Quicko — DP for a CC account](https://learn.quicko.com/how-is-drawing-power-calculated-for-a-cash-credit-account).

**2. Early Warning Signals** (`portfolio-early-warning`)
RBI's **Master Direction on Fraud Risk Management (July 2024)** mandates an EWS framework
+ **Red-Flagged Accounts (RFA)**, with CRILC reporting within 7 days and a fraud decision
within 180 days. There is a defined indicator list (statutory-dues default, LC devolvement /
frequent BG invocation, under-insured stock, postponed stock inspections, funds routed from
other banks to service the loan, etc.).
- *Gap fixed:* the skill invented "stress signals." The playbook now grounds them in the RBI
  EWS framework, blended with book-visible credit-stress signals (DP erosion, GST turnover
  decline, ageing receivables), and is explicit that **flagging ≠ classification** — RFA
  status + CRILC reporting is the bank's call.
- Sources: [PwC — RBI Master Direction on Fraud Risk Management](https://www.pwc.in/assets/pdfs/consulting/risk-consulting/rbis-master-direction-on-fraud-risk-management-in-banks.pdf),
  [Banking School — 45 EWS indicators](https://bankingschool.co.in/bank-news/rbi-releases-45-early-warning-signals-about-wrongdoingsfrauds-in-loan-accounts/).

**3. Working-capital financing** (`wc-gap-financing-scan`)
The real RBI-regulated instrument for MSME receivables financing is **TReDS** (Trade
Receivables Discounting System — RXIL / M1xchange / Invoicemart), alongside bill / invoice
discounting.
- *Gap fixed:* "buyer-backed financing" now names **bill / invoice discounting · TReDS**, kept
  strictly as "Riko proposes, the lender decides" (a lead, not financial advice).
- Sources: [Bajaj Finserv — TReDS](https://www.bajajfinserv.in/what-is-treds),
  [CashFlo — RBI's role in TReDS](https://www.cashflo.io/magazine/the-role-of-rbi-in-regulating-treds).

**4. Credit ratios** (`icici-credit-pack`)
Standard underwriting ratios — DSCR, interest coverage, current ratio, leverage (TOL/TNW) —
each stated with its inputs. The deterministic risk score is labelled an **indicative aid,
not a sanction**; ICICI's own model governs.

## Confirmations still open (founder, when convenient)
- Bandra Soap's **actual sanctioned margins** (stock %, book-debt %) and whether creditors
  are netted — to make the *numbers* exact, not just the method.
- ICICI's **own EWS indicator set**, if it differs from the RBI default.

## Not done here (optional follow-up)
- Visual process maps for `icici-stock-book-debt` (the DP method) and `portfolio-early-warning`
  (the EWS → watchlist flow), mirroring the GST/TDS maps. The method is now validated, so these
  can be authored on request.

*Method validated + playbooks shipped. Sample numbers unchanged. Honesty preserved: indicative /
subject to ICICI review; Riko proposes, the lender decides; read-only on Tally.*
