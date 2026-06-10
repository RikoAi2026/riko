# Workflow Validation Audit

**Purpose.** Riko's moat is deterministic, real-world-correct accounting. A *hallucinated*
core workflow — a step that isn't how the work is actually done in India — is worse than
no workflow, because it reads as authoritative and a CA catches it in seconds. This audit
classifies every skill's **Core workflow** by how confident we can be that it matches
real-world practice, and flags the specific risk so we can triage before re-validating.

**The validation gate (new standard).** A workflow becomes a published *core-workflow map*
only when it is grounded in a real source — either (a) a founder-validated doc (like the
GST and TDS HTML you built), or (b) a researched + cited draft you sign off on. Confidence
is flagged; the founder is the final validator. No process step ships from model memory
alone.

**Status today:** only the 6 GST/TDS skills have validated *visual maps*. Every other
skill's "Core workflow" is a **linear step-list authored in earlier sessions** — plausible,
but not independently validated. That's the surface this audit triages.

---

## Legend

| Status | Meaning | Default action |
|---|---|---|
| ✅ **Validated** | Grounded in your real-world doc; has a map. | Keep. |
| 🟢 **Standard practice** | Textbook / product-internal; high confidence, low regulatory risk. My judgement, not yet founder-checked. | Spot-check; optional citation. |
| 🟡 **Needs validation** | Contains specific methods, thresholds, or bank/India nuances I can't fully confirm. | Research + cite, or your doc. |
| 🔴 **Honesty / credibility risk** | Implies a capability Riko doesn't have, or asserts a specific advanced method that may be overclaiming. | Rewrite to honest scope first. |
| ⚪ **Empty** | `step_plan` is empty — the Core workflow renders blank. | Author a validated workflow, or leave headless. |

**Counts (45 skills):** ✅ 6 · 🔴 2 · 🟡 14 · 🟢 16 · ⚪ 7 (+ `custom`, intentionally blank).

---

## ✅ Validated — keep (6)

Your GST + TDS docs. These are the trust benchmark.

- `gstr-2b-recon`, `gstr-3b-summary-prep`, `gstr-1-outward-prep` — GST returns.
- `quick-tds-return`, `batch-form-16a`, `tds-working` — TDS cycle.

---

## 🔴 Honesty / credibility risk — fix scope first (2)

These assert something Riko may not actually do. Highest priority — they directly undercut
the accuracy claim.

1. **`receivables-risk-scoring`** — Receivables Risk Scoring Refresh.
   The card claims a **"Cox PH + GBM survival model"** (Cox proportional-hazards + gradient-
   boosted survival). That's a specific, advanced ML method. Riko is a mockup; we do not run
   this, and a real Tally-SMB product almost certainly wouldn't. **Risk:** a technical buyer
   asks "show me the model" and the claim collapses. **Action:** either commit to a real,
   simpler, defensible method (e.g. rules + recency/severity score) and say *that*, or label
   it explicitly as a roadmap/illustrative model. (Also `step_plan` is empty.)

2. **`account-manager-handover-brief`** — "Reading historical **email + WhatsApp threads**."
   Riko's consented data today is **Tally (read-only)**. Reading a client's email/WhatsApp
   history is a data-access claim we haven't established. **Action:** scope to what Riko can
   actually see (Tally ledger + activity Riko itself logged), or mark the comms-history read
   as roadmap.

---

## 🟡 Needs validation — research + cite, or your doc (14)

Plausible, but each carries a specific claim worth grounding before it becomes a map.

**Banking / credit (demo-critical for ICICI — validate against real bank norms):**

3. **`icici-stock-book-debt`** — drawing power at **"25% margins", book debts "<90d eligible"**,
   "ICICI format". Margins and eligibility are *sanction-specific*; confirm against the actual
   ICICI CC/OD drawing-power statement format and the sanctioned margin %.
4. **`drawing-power-monitor`** — same DP margin/eligibility assumptions as above.
5. **`icici-credit-pack`** — a **deterministic risk score → "B− / Caution"**. Real underwriting
   doesn't reduce to one score; copy already says "indicative, subject to ICICI review" (good).
   Validate the **ratio definitions** (DSCR, interest cover, leverage) and keep the score labelled.
6. **`portfolio-early-warning`** — "stress signals" per account. RBI defines a formal **Early
   Warning Signals (EWS) framework** for banks; validate our indicators against it rather than
   inventing signals.
7. **`wc-gap-financing-scan`** — "**Matching a financing instrument**." Keep as indicative /
   lead-gen ("Riko proposes, the lender decides"), never investment/credit advice.

**Compliance / tax nuances:**

8. **`monthly-payables`** — payables prioritisation "under cash floor." Real Indian AP must
   respect the **MSME 45-day rule (Sec 43B(h))** — overdue MSME dues lose deductibility.
   Validate that MSME vendors are prioritised, not just cash-floor-optimised.
9. **`vendor-gstin-validation`** — "Fetching **live status** from GST portal." Confirm the
   read-only GSTIN-status fetch is real and via the same GSP referenced elsewhere (INFINI).

**Method / heuristic claims (label as heuristics, confirm the math):**

10. **`monthly-mis`** — **CM1 / CM2 bridges.** Contribution-margin tiers vary by firm; confirm
    what sits in CM1 vs CM2 vs EBITDA matches how you/your clients define them.
11. **`top-customer-health-scan`** — churn risk by "recency + cadence shifts." Heuristic;
    label as such, confirm the scoring is defensible.
12. **`customer-health-snapshot`** — churn vs "customer's own median cadence." Same heuristic note.
13. **`dead-stock-liquidation`** — "donation candidates for **tax benefit**." Donation-for-
    write-off has specific conditions; confirm before asserting a tax benefit.
14. **`voucher-anomaly-scan`** — duplicate / ">2σ outlier" / "missing GST tag" heuristics.
    Reasonable; confirm the thresholds are sane for SMB volumes.
15. **`send-single-reminder` / `send-bulk-reminders`** — the word **"send."** Honesty:
    template-bound (WABA/DLT) and gated on approved templates + your sign-off. The selection
    logic is sound (you validated the regulatory constraint in the templates spec); just keep
    "send" honest vs "draft."

> (14 distinct skills above; the two `send-*` share one note as #15.)

---

## 🟢 Standard practice — spot-check, low risk (16)

Textbook accounting or internal product summaries. Low hallucination risk, but still my
judgement — worth a fast founder spot-check, optional citation. None has a map yet.

- `daily-founder-briefing`, `weekly-sales-pulse`, `meeting-prep-brief`, `draft-call-script`,
  `schedule-follow-up` — internal briefings / drafts (no regulated process).
- `monthly-receivables-dunning` — AR ageing → dunning (textbook).
- `bank-recon` — parse → match → exceptions → propose vouchers (textbook; has a skill block,
  a strong candidate for the next validated map).
- `reorder-recommendations` — velocity / lead-time / safety-stock / reorder-point (textbook).
- `multi-bank-treasury` — balances / receipts / payables / 7-day forecast.
- `report-consistency-audit` — P&L vs MIS line tie-out.
- `year-end-audit-pack` — duplicates / round-trips / missing-approval / discontinuities.
- `voucher-proposal`, `quick-post-adjustments`, `spreadsheet-import`, `bank-statement-import`,
  `bulk-invoice-extraction` — all **draft/propose** vouchers for review (honest; the *post*
  stays staged — see "Push to Tally" below).

---

## ⚪ Empty workflow — author validated, or leave headless (7)

`step_plan` is empty, so the Core workflow renders blank. Each needs a *validated* workflow
before it's surfaced — do **not** auto-fill from memory.

- `channel-performance-memo`, `sales-forecast-update` (the assumptions note uses a naïve
  "trailing-3-mo avg + 5%" — validate the method), `cash-flow-13w` (13-week direct cash
  forecast — textbook, easy to validate), `three-way-match` (PO/GRN/invoice — textbook),
  `rev-rec-memo` (Ind AS 115 five-step model — real but specialised, validate carefully),
  `payroll-je` (Indian payroll components: gross, PF/ESI/PT/TDS, net — validate),
  `receivables-risk-scoring` (also 🔴 above).
- `custom` — intentionally blank template; no action.

---

## Cross-cutting checks

- **"INFINI" as the GST data source** appears in your GST doc (`Pull static GSTR-2B via INFINI`)
  and in `gstr-2b-recon`. Since it came from your doc it's treated as founder-sourced — just
  confirm it's the intended GSP/ASP (vs IRIS / ClearTax / TaxGenie) so the demo names a real
  provider.
- **Write-back honesty everywhere:** any "draft/propose Tally entries" step is honest; the
  *posting* must stay staged (labelled preview), never imply Riko writes to Tally today. This
  is enforced in the UI by the `canPost` maker≠checker gate — keep it.

---

## Recommended re-validation order

1. **🔴 first (2):** `receivables-risk-scoring`, `account-manager-handover-brief` — scope-honesty
   rewrites. Fast, removes the two clearest overclaims.
2. **🟡 banking (5):** the ICICI/DP/EWS/financing set — demo-critical for Wednesday; validate
   against real bank norms (RBI EWS, CC/OD drawing-power format).
3. **🟡 compliance (2):** `monthly-payables` (MSME 45-day), `vendor-gstin-validation` (live fetch).
4. **🟡 method (7):** the heuristic/labelling fixes — low effort, batch them.
5. **🟢 (16):** spot-check; promote the strongest (e.g. `bank-recon`) to a validated map.
6. **⚪ (7):** author validated workflows only where the skill will actually be surfaced.

---

## Then: Push to Tally (deferred until the above is triaged)

Genuinely missing as a comprehensive, validated skill. Today: `voucher-proposal` /
`quick-post-adjustments` **draft** vouchers and the Post-to-Tally button **stages** a pending
entry for approval — there is no skill modelling the write-back itself. Two grounding
requirements before we build it:

1. **Real mechanism** (verify, don't assert): how data actually enters Tally Prime — the
   XML/HTTP import interface, masters-before-vouchers ordering, GUID idempotency / duplicate
   handling, "Tally must be running with the company open," and import error handling.
2. **Capability honesty:** Riko is **read-only on Tally today**; write-back is roadmap. The
   workflow must read *propose → approve → [write-back: not yet live / labelled preview]* and
   never imply a live write.

This is the highest-hallucination-risk skill to author, which is exactly why it comes after
the existing surface is trustworthy.

---

*Audit only. No code changed. Triage the 🔴/🟡 buckets and tell me which to validate first;
for each, we use a founder doc where you have one, else a cited research draft you sign off.*
