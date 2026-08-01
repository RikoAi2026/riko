# Ledger Classification — sync-time categorization for derived financial metrics

**Status:** proposal for team review — **still open, NOT implemented** · **Date:** 2026-07-23 ·
**Owner:** (chat/agent workstream)

> **Re-confirmed 2026-07-31:** the agentic chat shipped to production **without** this. EBITDA,
> EBIT, PBT and a clean operating-expense figure are therefore still **not computable** — the agent
> declines them rather than guessing, which is the correct behaviour but not a solution. This
> document remains the live proposal for fixing that; nothing below has been built.
**Related:** [architecture/agent-loop](../architecture/agent-loop.md), [architecture/tool-substrate](../architecture/tool-substrate.md), [architecture/tally-data-model](../architecture/tally-data-model.md)

---

## 1. Why this exists

The agentic chat computes financial figures **deterministically** through a Tier-1 "recipe" layer over the 5 Tally primitives — the LLM selects a recipe / arithmetic op, but never produces a number's digits (decision **D1**). This works cleanly for anything Tally standardizes.

It breaks for the **P&L profit waterfall** — EBITDA, EBIT, PBT, and a *clean* operating-expense figure — because those require separating **finance cost, depreciation/amortization, and tax** out of the expense base, and **Tally does not standardize where those live.** They are user-created ledgers under generic parents (usually `Indirect Expenses`), named however the tenant likes.

**Evidence (co-77, a real SMB, dev-RDS):** no depreciation is booked at all; interest is scattered across `Bank Interest`, `Interest on Borrowings`, `Interest on Loan` inside `Indirect Expenses` — sitting right next to `GST Late Filling Interest & Penalty` (a penalty, *not* finance cost). A regex/name-match at query time would both miss unusual names and mis-catch the penalty.

**Conclusion:** classification is a *mapping* problem about a tenant's chart of accounts — stable for months — **not** a per-query heuristic. Solve it once per tenant, store it, and let recipes read it deterministically.

> **Note — balance-sheet items are already solved and are NOT in scope here.** Equity, debt, fixed assets, current assets/liabilities read off Tally's reserved `bs_side` groups generically (verified on co-76 + co-77). Classification is only needed for the **P&L expense peel-back**.

---

## 2. Design tenets

1. **D1 preserved.** The LLM classifies *meaning* (a language task) — it never does arithmetic. Query-time math stays deterministic lookup + sum.
2. **Classify once, at sync; reuse everywhere.** The map is a first-class, cached, tenant-scoped asset. Every current and future derived metric reads it.
3. **Generic + scalable to ANY custom group.** The classifier maps arbitrary, tenant-invented ledger/group names into a fixed category set by understanding them — it is not a list of known names. The category taxonomy is extensible without reclassifying from scratch.
4. **Confidence-gated trust.** High-confidence auto-applies; low-confidence is flagged but still used *with disclosure*; unclassified is excluded *with disclosure*. Never fabricate; never silently trust a shaky guess.
5. **Human-correctable, tenant-owned.** The company's own finance roles can review/override; overrides are sticky across re-syncs.
6. **Residency.** The classification LLM call runs **in-region (ap-south-1)** like all inference — ledger names can be sensitive (e.g. salary ledgers named after people); nothing leaves India.

---

## 3. Architecture

```
             ┌─────────────── data sync (backend, in-VPC) ───────────────┐
  Tally  ──▶ │  mirror ledgers/groups  ──▶  CLASSIFIER (in-region LLM)     │
             │                               • only new/changed ledgers    │
             │                               • preserves human overrides    │
             └───────────────────────────────────┬───────────────────────┘
                                                  ▼
                                   ledger_classification  (tenant Postgres)
                                   ledger → category + confidence + source
                                                  │
                    ┌─────────────────────────────┼─────────────────────────────┐
                    ▼                                                             ▼
        Agent recipes (services/riko-agent)                        Review UI (tenant app, RBAC)
        • clean operating_expenses, finance_cost,                  • Admin/Owner + Accounts Head edit
          depreciation, tax → EBITDA/EBIT/PBT                      • Viewer (CA) read-only
        • deterministic sum by category                            • confidence + source + audit
        • discloses low-conf / unclassified                        • overrides win on re-sync
```

---

## 4. The classification map (data model)

**Granularity:** ledger-level, with group-level as a fallback default (a whole group can be classified when its ledgers are homogeneous). Ledger-level is required because co-77 proves finance-cost ledgers live *inside* a mixed operating group.

**Category taxonomy (initial — P&L peel-back).** Extensible; adding a category later is additive.

| category | meaning |
|---|---|
| `cogs` | cost of goods sold / direct costs (already largely `Purchase Accounts`) |
| `operating_expense` | SG&A — admin, selling, marketing, salaries, etc. (the default for indirect expense) |
| `finance_cost` | interest & finance charges (excl. penalties/late fees) |
| `depreciation` | depreciation |
| `amortization` | amortization of intangibles |
| `tax_current` | current income-tax expense |
| `tax_deferred` | deferred tax |
| `other` | none of the above / not an expense |

**Proposed table (tenant Postgres, per company):**

```
ledger_classification (
  company_id        int,
  ledger_id         int,           -- stable Tally ledger id
  ledger_name       text,          -- snapshot for the UI/audit
  primary_group     text,
  category          text,          -- from the taxonomy above
  confidence        numeric,       -- 0..1 from the classifier
  source            text,          -- 'llm' | 'human' | 'rule'
  model             text,          -- classifier model id (llm source)
  rationale         text,          -- one-line "why" (llm source) for the UI
  updated_by        text,          -- user id (human source)
  updated_at        timestamptz,
  primary key (company_id, ledger_id)
)
```

`source='human'` rows are **never overwritten** by the classifier. Changes write an audit row (Settings → Activity Log; RBAC enforcement itself is still in shadow — see features/auth-access.md).

---

## 5. Sync-time classifier

- **When:** every sync — first and subsequent. **Incremental:** only ledgers that are new or whose name/group changed since the last run are (re)classified; unchanged rows and all `human` overrides are left alone. This is what "incorporate any new groups created in the future" needs.
- **How:** batch the tenant's (new/changed) ledger names + parent groups to an **in-region** LLM with the taxonomy + few-shot examples; it returns `{ledger_id → category, confidence, rationale}`. Classification is easy → a **cheap in-region model** (e.g. GLM-4.7-flash / a lite profile) keeps cost trivial. ~150 ledgers ≈ one batched call.
- **Deterministic pre-pass (rule source):** obvious cases can be tagged by rule before the LLM to cut cost and lift confidence (e.g. reserved COGS group `Purchase Accounts` → `cogs`). Rules are transparent and overridable.
- **Idempotent + cheap:** no-op when nothing changed; cost scales with *new* ledgers, not book size.

---

## 6. Trust model (confidence-gated)

- **high confidence** → applied and trusted silently.
- **low confidence** → applied but **flagged**; any metric that uses it discloses ("EBITDA ≈ ₹X — 2 ledgers pending review").
- **unclassified / empty category** → excluded from the metric and **disclosed** ("this book doesn't separately record depreciation, so EBITDA = EBIT"). Never guessed.
- **human override** → always trusted, confidence = 1.

Threshold value is a tunable (proposed default 0.8) — see open questions.

---

## 7. How the agent consumes it

Builds directly on what's already implemented in `services/riko-agent` (the `derive` tool + recipe-references + the structural recipes):

- New/updated recipes reference a **category**, not a hardcoded group name:
  - `operating_expenses` (clean) = Σ ledgers where `category='operating_expense'`
  - `finance_cost` = Σ `finance_cost`; `depreciation` = Σ `depreciation`; `tax_expense` = Σ `tax_current` (+ `tax_deferred`)
- Composites via recipe-refs: `ebitda = pbt + finance_cost + depreciation`, `ebit = ebitda − depreciation`, `pbt = pat + tax_expense`.
- The executor loads the tenant's classification map once per run and the term extractor sums by category. A category with only low-confidence or zero members drives the **disclosure**, not a fabricated number.
- The figure stays fully traceable: "Why this answer" shows exactly which ledgers were summed into finance cost (auditable, per the existing cell/provenance model).

---

## 8. UI & RBAC (tenant-facing)

A **Classification** review surface in the tenant app (not the internal `/admin` platform console — the company knows its own ledgers best):

- **Edit:** Admin/Owner 👑, Accounts Head. **View-only:** Viewer 👀 (so a CA/advisor can see it). **Hidden:** Accounts / Jr Accounts / Manager / Sales / Field Sales (unless we decide otherwise — see open questions).
- **Shows per ledger:** name, parent group, current category, confidence, source (LLM/human/rule), the LLM's one-line rationale, and an override control.
- **Highlights** low-confidence / unclassified rows for attention (these are the ones affecting disclosures).
- **Audit:** overrides logged to Settings → Activity Log (`{actor, before, after, timestamp}`; RBAC enforcement itself is still in shadow — see features/auth-access.md).
- Overrides take effect on the next metric computation and survive re-syncs.

---

## 9. Scalability & genericness

- **Any custom group** the tenant invents is handled — the classifier maps by meaning, so "Ad Spend – Meta" → `operating_expense`, "Term Loan EMI Interest" → `finance_cost`, without any code change or name list.
- **Extensible taxonomy** — adding a category (e.g. `rd_expense`) is additive; only ledgers needing it get re-touched.
- **Multi-tenant** — the map is per `company_id`; a CA managing many companies gets an independent map each.
- **Broader scope later** — the same table + job extends to the revenue side (cash vs credit sales, other income, returns) to unlock turnover / collection-period / bad-debt ratios, with no architectural change.

---

## 10. Rollout

- **P0 — engine + classifier (behind a flag):** schema + incremental sync classifier + rule pre-pass + agent category-based recipes (EBITDA/EBIT/PBT/clean-opex) + confidence-gated disclosure. Validate on co-76 **and** co-77 (and ideally 1–2 more) — genericness is a gate, not an afterthought.
- **P1 — review UI:** the RBAC-gated tenant surface + audit.
- **P2 — broaden scope:** revenue-side classification for activity ratios, if wanted.

---

## 11. Open questions for the team

1. **Storage / ownership boundary** — the map lives in the tenant Postgres (Tally mirror). Which repo owns the **classifier job** — the sync pipeline (`riko-aws-migration`)? And does the app read it directly or via an RPC/primitive?
2. **Classifier model** — confirm a cheap in-region model for classification, and its cost/latency budget per sync.
3. **Confidence threshold** — default 0.8? And should low-confidence *block* a metric or only *disclose* (proposal: disclose)?
4. **Trigger** — does the classifier run inline in the sync job, or as a post-sync async step (so it never slows the sync)?
5. **RBAC edge** — should Accounts (not just Accounts Head) be able to edit? Should the platform `/admin` console get a read-only cross-tenant view for support?
6. **Deferred-tax & amortization** — worth distinct categories now, or fold into `tax_current` / `depreciation` until a tenant needs them?

---

## 12. Ownership split (for planning)

| Area | Likely owner |
|---|---|
| `ledger_classification` schema + migration | backend / data |
| Incremental classifier job (in-region LLM + rules) at sync | backend (sync pipeline) |
| Agent category-based recipes + disclosure | chat/agent (`services/riko-agent`) |
| Review UI + RBAC + audit | frontend (tenant app) |
