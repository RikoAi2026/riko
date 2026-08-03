# RPC body-level semantics — the 5 Tally primitives (settled 2026-07-20)

> Status: Living (verified reference) · Last verified: 2026-08-03 — `get_nature` and
> `get_group` re-read live off dev-RDS (`pg_get_functiondef`); the aggregation logic below is
> unchanged, but both now carry extra params the 2026-07-20 reading did not have
> (`p_filters` on both, `p_max_amount` / `p_min_days_overdue` on `get_group`), so the SQL
> artifacts committed in `riko-aws-migration/aws-backend/*_FNS_20260710.sql` are STALE — read
> the DB, not those files. Prod not re-checked on this date.
> · Code: the RPC bodies themselves (`pg_get_functiondef` on RDS is authoritative)
> Parent: [tool-substrate](tool-substrate.md). ⚠️ Most-missed fact: `get_nature`'s `bs_side`
> takes `p_nature` = the SIDE (Assets/Liabilities), NOT a group name.

> **What this is.** P0 of the agentic-chat build reads the 5 RPC bodies
> (`pg_get_functiondef` on dev-RDS, company 77) to settle the body-level questions
> the tool-substrate design left open, because the metric recipes depend on the
> answers. Every value below is verified live against dev-RDS on **2026-07-20**.
> Signatures matched the doc's §2 exactly (identity args confirmed for all 5).

## Ground truth — all ties (company 77, as-of 2026-03-31)

| Figure | Value | How |
|---|---|---|
| BS Assets total | **₹2,84,64,364.34** (exact) | `Σ closing` of `get_nature(77,…,'Assets','bs_side')` |
| BS Assets rows | P&L A/c 2.01Cr · Branch/Divisions 63.7L · Current Assets 19.39L · Fixed Assets 19.8k · Suspense 0 | bs_side Assets side |
| Closing stock | **₹3,10,266** (exact) | `get_stock(...,'value').closing_stock`, source `ledger_closing_balance` |
| Sales, inception → 31-Mar-2025 | **₹9,23,31,101.25** | `−closing` from *both* `get_nature('Sales Accounts','nature')` and `get_group('Sales Accounts')`. ⚠️ Labelled "Net sales FY24-25" before 2026-08-03 — it is the CUMULATIVE total; FY24-25 alone posted **₹62,53,902.01** (see below) |
| Net sales FY24-25 | **₹62,53,902.01** | `period_credit − period_debit` of `get_group('Sales Accounts')` over 2024-04-01 → 2025-03-31. Ties to a Σ over the raw postings by FY |
| Current Assets | ₹19,39,478.27 | bs_side Assets row `primary_group='Current Assets'` |
| Current Liabilities | ₹31,90,287.35 | bs_side Liabilities row (abs) **==** `−Σ get_group('Current Liabilities')` — both exact |
| **Current ratio** | **0.6079 ≈ 0.61** | CA / CL |
| Quick ratio | 0.5107 | (CA − stock) / CL |

## Settled semantics

1. **Lifecycle filtering.** All five exclude `is_cancelled`, `is_deleted`, `is_optional`
   (coalesced false) on the voucher stream; ledger/stock-item rows exclude `is_deleted`.
   `is_post_dated`, `is_audited`, `as_original`, `effective_date` are **not** used —
   recipes must not assume post-dated exclusion. `get_nature` aggregates only under
   `p_mode='balances'`.

2. **Double-post — NO dedup, by design.** `get_nature`/`get_group`/`get_ledger` read
   postings as a plain **`voucher_accounting_allocations UNION ALL
   voucher_ledger_entries`** with `abs(debit)`/`abs(credit)`. This ties to Tally exactly
   (Assets total exact) because the two tables hold **complementary, non-overlapping**
   posting rows in this synced schema — together they form the full double entry. This
   is **fully encapsulated in the primitives; recipes never see or re-implement it.**
   (Resolves the §9 double-post open question: there is nothing for the recipe layer to
   do.)

3. **`get_voucher.gst_amount` = header-level** `cgst_amount + sgst_amount + igst_amount`,
   not line-level `tax_amount`. `document` jsonb (detail mode) carries the line-level
   breakdown if ever needed.

4. **`get_stock` `value` mode = a 5-tier fallback cascade**, first non-zero wins:
   `ledger_closing_balance` → `computed_fy_avg` (via `get_stock_item_values`) →
   `financial_snapshot` → `stock_items` → `ledger_master` → `none`. Always returns
   **`closing_stock` = abs (≥0)**; `signed_amount` carries the sign; `source` names the
   tier used (co-77 → tier 1). **Recipes read `closing_stock` only**; never re-derive
   stock from ledgers (the BS stock-swap in bs_side already uses this fn).

5. **`get_group` is mode-switched (corrected 2026-07-20 during P1 — the first reading
   of this file had it backwards).** The final projection branches on `p_mode`:
   - **`p_mode='detail'`** → the PER-PARTY leaf rows (one per ledger, `closing` +
     ageing), ordered by `|closing|` desc, honoring `p_limit`. **This is the mode for
     receivables/payables LISTS** ("who owes me", "top N debtors"). Sundry Debtors keeps
     Dr-only parties, Sundry Creditors Cr-only.
   - **`p_mode='summary'` (default) / anything else** → a SINGLE synthesized **TOTAL**
     row for the whole group; `party_name` carries a label noting how many opposite-sign
     parties were excluded and their amount. `p_limit` is ignored.
   Ageing comes from `voucher_bill_allocations` (`bill_type` ∈ `New Ref` / `Agst Ref` /
   `On Account` / `Advance`; overdue off `due_date`). Stock-in-Hand ledgers under the
   group get the real `get_stock` value swapped in. A group total = `summary` mode,
   `get_nature`, or a deterministic Σ over `detail` — never a model hand-add.

## ⚠️ Doc correction — `bs_side` `p_nature` is the SIDE, not the group name

`get_nature` body line 164: at `p_grain='bs_side'`, `p_nature` filters the returned
rows by **`'Assets'` / `'Liabilities'`** (the sign-derived side), **not** by group name.
So the recipe drafts written as
`get_nature(bs_side,'Current Assets')` / `(bs_side,'Current Liabilities')` **return
empty** as written.

**Correct pattern (baked into the recipe registry):** call
`get_nature(bs_side, 'Assets')` (or `'Liabilities'`) once, then the reducer picks the
row by `primary_group`. bs_side rows are **signed**: Assets side positive (Dr),
Liabilities side negative (Cr) — a Liabilities figure like CL is `abs(closing)` (or
`−closing`). Non-bs_side grains (`nature`/`primary_group`/`ledger`) still filter
`p_nature` by group/nature name as the doc says — the side-filter is bs_side-only.

**Revenue sign:** Income is stored Cr, so the Sales Accounts closing is negative and
`net_sales = −closing`. `get_voucher('Sales')` is the ~10× smaller transaction/register
value (GST/registers) — **never** revenue.

## Revenue reads `get_group`, not `get_nature` (changed 2026-08-03)

`net_sales` is `get_group('Sales Accounts', mode='summary')` → `−Σ closing`. Both
primitives return the same figure on every dev company holding sales data (74/76/77/87/
91/92, single-FY and whole-book windows, verified 2026-08-03), but they select the
subtree's ledgers by **different rules**, and get_group's is a strict superset:

| | how it finds the ledgers under a group |
|---|---|
| `get_nature(p_nature=…)` | `primary_group`/`ledger_group` **name text** ilike, plus a recursion on `parent_name` |
| `get_group(p_group_name=…)` | all of the above **plus `ledger_group_id in (recursive parent_id tree)`** |

A tenant whose `ledger` rows carry a stale or empty `ledger_group` string but a correct
`ledger_group_id` is invisible to `get_nature` and reports **zero revenue, silently**.
get_group cannot find less. It is also no slower here (423 ms vs 797 ms on co-77).
`net_sales` feeds `net_margin_pct`, `gross_profit` and `gross_margin_pct`, so all four moved.

## A P&L figure is the period's FLOW, never `closing` (changed 2026-08-03)

⚠️ **`closing` is cumulative-to-date.** In both primitives
`closing = ledger opening + every posting before from_date + the window's movement`. For a
balance-sheet figure that is exactly right. For a P&L figure it silently answers "since the
books began" to a question about one year — on co-77 (six FYs in one company file) FY24-25
net sales came back as **₹9,23,31,101.25**, the 2020→2025 total, against **₹62,53,902.01**
actually posted that year. A 15× overstatement, with nothing in the output to show for it.

The window-only movement is `period_net` (get_nature) or `period_credit − period_debit`
(get_group, which has no `period_net` column). All six period terms in the recipe registry
— income, netSales, expenses, purchases, taxExp, indirectExp — now read the flow via the
`sum_period_net` / `sum_period_net_neg` extracts; point-in-time terms still read `closing`,
which is correct for them. Sales ledgers carry no master opening balance on any dev company
(checked 2026-08-03), so nothing is dropped by ignoring `opening`.

**The two agree whenever the window spans the whole book**, which is why single-FY tenants
see no change: co-76 FY24-25 is ₹7,69,38,814 before and after, and co-77 asked for
1900-01-01 → 2025-03-31 still returns the ₹9,23,31,101.25 above. Only a window narrower
than the book moves — which is exactly where the old figure was wrong.

The digest applies the same rule for RAW tool reads: it derives `period_net` onto get_group
rows and shows it alongside `closing`, so the model can both see and quote the flow (the
provenance pool is harvested from the digest, so an unshown figure is also an unquotable one).

*See [tool-substrate](tool-substrate.md) (the live recipe catalog is in Admin → Agent) and
[agent-loop](agent-loop.md). Re-verify if the backend re-syncs or the RPCs
are versioned.*
