# RPC body-level semantics — the 5 Tally primitives (settled 2026-07-20)

> Status: Living (verified reference) · Last verified: 2026-07-20 against dev-RDS company 77,
> re-confirmed in use 2026-07-31 (prod cutover found all 5 primitives byte-identical dev↔prod)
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
| Net sales FY24-25 | **₹9,23,31,101.25** | `−closing` from *both* `get_nature('Sales Accounts','nature')` and `get_group('Sales Accounts')` |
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

**Revenue sign:** Income is stored Cr → `get_nature('Sales Accounts','nature').closing`
is negative; `net_sales = −closing`. `get_voucher('Sales')` is the ~10× smaller
transaction/register value (GST/registers) — **never** revenue.

*See [tool-substrate](tool-substrate.md) (the live recipe catalog is in Admin → Agent) and
[agent-loop](agent-loop.md). Re-verify if the backend re-syncs or the RPCs
are versioned.*
