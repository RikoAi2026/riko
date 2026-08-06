# Tally — architecture & data model

> Status: Living · Last verified: 2026-08-06 (body grounded in the 2026-08-06 DDL
> snapshot beside this file, regenerated from live dev and cross-checked against prod) ·
> Code: the mirror schema on RDS (authoritative), read only
> through the 5 primitives — see [tool-substrate](tool-substrate.md) and
> [rpc-semantics](rpc-semantics.md).
>
> **Purpose.** A standalone, tool-agnostic explanation of **how Tally works** — its data
> model, accounting mechanics, and the way its books are constructed — written as dense
> context for the chat LLM and any human reasoning about the system.
>
> **How this doc is organized:**
> - **Part A — Tally the product.** Tally's own conceptual architecture, independent of our
>   pipeline. Facts here are true of Tally (Prime / ERP 9) generally.
> - **Part B — Our Postgres representation.** The synced mirror the RPCs read — grounded in
>   [tally-schema-2026-08-06.sql](tally-schema-2026-08-06.sql). This is *our* mapping of
>   Tally, not Tally itself. The live schema on dev/prod RDS is authoritative over both.
> - **Part C — Open questions.** What remains genuinely unconfirmed — mostly *semantics
>   behind columns* (enum values, valuation method, FY carry, sync transport).
>
> **Discipline.** Statements that are a reasonable inference rather than an explicit fact
> are marked **[inferred]**. Anything neither grounded nor safely inferable lives in Part C
> rather than being asserted.

---

# Part A — Tally the product (conceptual architecture)

## A1. The core: everything reduces to Masters + Vouchers

Tally's entire data model reduces to **two kinds of object**:

- **Masters** — the *definitions/structure*: the chart of accounts and everything that
  classifies a transaction. **Groups, Ledgers, Stock Items, Stock Groups, Units, Cost
  Centres/Categories, Voucher Types** are all masters. Masters are relatively static.
- **Vouchers** — the *transactions*: every business event (a sale, a payment, a journal
  entry, a stock movement) is a voucher. A voucher is a **header + a set of line entries**
  that post against masters.

All reporting (Balance Sheet, P&L, registers, outstandings) is **masters + the vouchers that
posted against them**, aggregated over a date range.

## A2. Double-entry, the 4 Natures, and normal balances

Tally is a **double-entry** system: within an accounting voucher, **Σ Debit = Σ Credit**.
Every account ultimately rolls up to one of **four Natures**, each with a **normal balance
side**:

| Nature | Meaning | Normal balance | Statement |
|---|---|---|---|
| **Assets** | what the business owns | **Debit (Dr)** | Balance Sheet |
| **Liabilities** | what it owes / owners' capital | **Credit (Cr)** | Balance Sheet |
| **Income** | revenue earned | **Credit (Cr)** | Profit & Loss |
| **Expenses** | costs incurred | **Debit (Dr)** | Profit & Loss |

- **Assets + Liabilities → the Balance Sheet** (point-in-time). **Income + Expenses → the
  Profit & Loss** (flow over a period).
- Debit/Credit ("Dr"/"Cr") is the fundamental sign concept. A balance on the *opposite* side
  from an account's normal side is the signal behind several behaviors (see A7).

## A3. Groups — the account tree

Accounts are organized as a **tree of Groups**. Tally ships with **~28 standard groups**:
**15 primary** groups (roots) and **13 default sub-groups**. Every group rolls up to exactly
one **Nature** and therefore one statement.

**The standard groups (name → nature → statement → parent if a sub-group):**

| Group | Nature | Statement | Parent (if sub-group) |
|---|---|---|---|
| Capital Account | Liabilities | BS | *(primary)* |
| Reserves & Surplus | Liabilities | BS | Capital Account |
| Loans (Liability) | Liabilities | BS | *(primary)* |
| Bank OD A/c | Liabilities | BS | Loans (Liability) |
| Secured Loans | Liabilities | BS | Loans (Liability) |
| Unsecured Loans | Liabilities | BS | Loans (Liability) |
| Current Liabilities | Liabilities | BS | *(primary)* |
| Duties & Taxes | Liabilities | BS | Current Liabilities |
| Provisions | Liabilities | BS | Current Liabilities |
| Sundry Creditors | Liabilities | BS | Current Liabilities |
| Branch / Divisions | Liabilities | BS | *(primary)* |
| Suspense A/c | Liabilities | BS | *(primary)* |
| Fixed Assets | Assets | BS | *(primary)* |
| Investments | Assets | BS | *(primary)* |
| Current Assets | Assets | BS | *(primary)* |
| Bank Accounts | Assets | BS | Current Assets |
| Cash-in-Hand | Assets | BS | Current Assets |
| Stock-in-Hand | Assets | BS | Current Assets |
| Deposits (Asset) | Assets | BS | Current Assets |
| Loans & Advances (Asset) | Assets | BS | Current Assets |
| Sundry Debtors | Assets | BS | Current Assets |
| Misc. Expenses (Asset) | Assets | BS | *(primary)* |
| Sales Accounts | Income | P&L | *(primary)* |
| Direct Incomes | Income | P&L | *(primary)* |
| Indirect Incomes | Income | P&L | *(primary)* |
| Purchase Accounts | Expenses | P&L | *(primary)* |
| Direct Expenses | Expenses | P&L | *(primary)* |
| Indirect Expenses | Expenses | P&L | *(primary)* |

**Key properties:**
- **Custom / nested groups are common** — a company may nest sub-groups to any depth under the
  standard groups (e.g. `Business Promotion → 4. Marketing & Advertising → Indirect Expenses`).
  A ledger's *top-level* group is found by walking parents to the root.
- **Group names are unique within a company**, but **naming varies across companies**
  (`Income (Direct)`, `Cash and Bank`, `Current Tax`, numbered custom groups…). Always resolve
  against the *actual* company tree.
- ⚠️ "Primary group" in Tally strictly means one of the 15 roots — but in **our data** a column
  literally named `primary_group` often holds a **sub-group** label (e.g. `Sundry Creditors`,
  which is a sub-group of Current Liabilities). See B5.

## A4. Ledgers & postings

- A **Ledger** is an individual account (a specific customer, a bank account, "Rent") under a
  group. **Ledgers are where vouchers actually post** — the leaves of the tree.
- A ledger's balance = **`opening + Σ(debit − credit)`** over the period.
- Every ledger inherits its group's nature, which is how a pile of ledger balances becomes a
  structured Balance Sheet / P&L.

## A5. Voucher types — categories and which ones move money

Tally has **~15 standard voucher types** in three categories. The critical distinction is
**whether a voucher posts to ledgers** (moves money):

| Category | Voucher types | Posts to ledgers (money)? |
|---|---|---|
| **Accounting** | Sales, Purchase, Receipt, Payment, Contra, Journal, Credit Note, Debit Note | **Yes** |
| **Inventory** | Delivery Note, Receipt Note, Stock Journal, Physical Stock, Rejections In/Out | **No** (stock only) |
| **Order** | Sales Order, Purchase Order | **No** (memoranda — intent only) |

- For any **money** question, only **accounting** vouchers count; Order / Delivery-Receipt-Note
  vouchers must be **excluded** or they double-count.
- **Contra** = cash/bank movement (no P&L). **Journal** = adjustments. **Credit/Debit Note** =
  returns/adjustments.
- Companies may define **custom voucher types**; they inherit a base category.

## A6. Inventory & stock

- **Closing stock is inventory-computed**, not simply a ledger balance — Tally derives it from
  stock-item quantities × valuation rate, as of a date.
- Tally's **Balance Sheet and P&L use this computed closing stock**, *not* the `Stock-in-Hand`
  ledger's book value (see A7 / B7 — the ledger is often a stale manual figure).
- The trading portion of the P&L (Gross Profit) folds in **opening and closing stock** around
  purchases and direct costs.
- Inventory structure (grounded in B8): **Stock Item → Stock Group / Stock Category**, valued in
  a **Unit of Measure** (with alternate units + conversion), stored across **Godowns** and
  optionally **Batches** (with expiry).

## A7. How the Balance Sheet & P&L are actually constructed

### A7.1 A group's Nature is fixed; its Balance-Sheet *side* is decided by its balance sign
A group's **Nature** is permanent, but **which side of the Balance Sheet it appears on is
decided by the SIGN of its balance**. Two "floater" groups prove it:
- **Branch / Divisions** — nature *Liabilities*, but if net-**Debit** it shows on **Assets**.
- **Investments** — nature *Assets*, but if net-**Credit** it shows on **Liabilities**.

So "sum of asset-nature ledgers" ≠ "Balance-Sheet Assets total." Only sign-placed rollup ties
to Tally.

### A7.2 The "Profit & Loss A/c" line on the Balance Sheet
The Balance Sheet carries a **`Profit & Loss A/c`** line =
**current-period net result** (Income − Expenses, *including* the stock adjustment)
**+ brought-forward P&L balance**. It lands on **Assets** if a net **loss** (Dr) or
**Liabilities** if a net **profit** (Cr). This is how the P&L result flows into the BS.

### A7.3 Stock swap
Building the Balance Sheet, Tally **uses the computed closing stock**, replacing the (often
stale) `Stock-in-Hand` ledger book value. Any BS/trading-ratio math must do the same (B7).

## A8. Bill-wise details & outstandings (ageing)

Tally tracks receivables/payables at the **individual bill** level. A party ledger flagged
"maintain bill-wise" carries multiple open **bills**, each with an amount, a **type**, and a
**due date**. This supports outstanding/open bills per party with **days overdue**,
**on-account** amounts, and ageing against a reference date.

Bill references have a **type** (in Tally: `New Ref` opens a new bill, `Agst Ref` settles an
existing one, `Advance`, `On Account`). Our data stores this as `voucher_bill_allocations.bill_type`
with a `due_date` (B3); ledgers carry a `credit_period` and an `is_billwise_on` flag (B6).

> The exact enumerated values of `bill_type` in our data, and whether ageing runs off
> `due_date` or `invoice_date + credit_period`, need confirmation — **Part C §C5**.

## A9. Cost centres & categories

Tally supports a parallel allocation dimension: a posting can be split across **Cost Centres**,
which are grouped under **Cost Categories**. A single ledger line can allocate across multiple
cost centres (summing to the line amount). In our data this is a two-level chain:
`voucher_category_allocations` (category) → `voucher_cost_centre_allocations` (centre), each
carrying its own `debit`/`credit` (B3). Ledgers flag `is_cost_centre_on`, and the voucher header
denormalizes a `cost_centre_name`.

## A10. GST / Duties & Taxes

Tally captures indirect tax. Tax ledgers live under the `Duties & Taxes` group; Sales/Purchase
vouchers carry **CGST/SGST/IGST** amounts and (for e-invoicing) IRN/acknowledgement data. In our
data, GST is stored **both** at the voucher header (`cgst_amount`, `sgst_amount`, `igst_amount`,
`irn`, `ack_no`, `ack_date`) **and** derivable from line entries (`tax_rate`, `cess_rate`,
`hsn_code`, `tax_amount`, `gst_classification`), with per-item GST rates + HSN on the stock-item
master (B). **TDS** is flagged at the ledger master (`is_tds_applicable`, `tds_deductee_type`).

> Whether `gst_amount` should be read from the header fields or recomputed from lines, and how
> TDS transactions (vs the ledger flag) are represented, need confirmation — **Part C §C7**.

## A11. The time model — financial year, point-in-time vs flow

- Every balance query spans a **`from_date … to_date`** window.
- **Point-in-time metrics** (Balance Sheet, closing balance, ratios): the answer is the balance
  **as of `to_date`**; `from_date` only affects the *reported movement*. For a true "as of X"
  position, use `from_date` at/before the start of books and `to_date = X`. Our data materializes
  point-in-time closings via a per-date `ledger_closing_balance` series (B6).
- **Flow metrics** (P&L, period sales, movement): measured *inside* `[from, to]`.
- **Ageing** uses a separate **as-of reference date**, independent of the balance window.

> How the **financial year / books-beginning date** and **year-end carry-forward** (closing →
> next-year opening; nominal P&L accounts reset while BS accounts carry) are modeled needs
> confirmation — **Part C §C8**.

---

# Part B — Our Postgres representation (schema snapshot 2026-08-06)

> How the Part-A concepts are realized in the synced Postgres schema the RPC tools read.
> Everything below is grounded in the actual DDL. The sync *transport* that populates it is
> still unconfirmed — **Part C §C1**.

## B0. Tenancy & identity keys

- Every table is scoped by **`company_id`** (FK → `companies`) — the schema is
  **multi-tenant / multi-company** in one database. This is the `p_company_id` every RPC takes.
- Rows carry **`tally_id`** — the object's own id inside its Tally company. The natural key for
  masters and voucher headers is **`(tally_id, company_id)`** (unique constraints on `voucher`,
  `ledger`, `stock_items`, `ledger_groups`). Child/line tables reference the parent by this
  composite key with `ON DELETE CASCADE`. ⚠️ As of 2026-08-06 **prod is missing this FK on 4
  allocation tables** (`voucher_bill_allocations`, `voucher_batch_allocations`,
  `voucher_category_allocations`, `voucher_cost_centre_allocations`) — deleted vouchers can
  orphan bill allocations there (outstandings risk); a fix is in flight.
- ⚠️ **Two id spaces for ledgers.** The `ledger` master's identity is the integer `tally_id`,
  but line tables (`voucher_ledger_entries`, `voucher_accounting_allocations`) reference a ledger
  by a **`varchar(50)` `ledger_id`** (a Tally GUID-style id), and the voucher header has both a
  `party_id varchar` and a `party_ledger_id integer`. Joining a line back to the ledger master
  may require the GUID→`tally_id` mapping — see **Part C §C2**.
- `created_at` / `updated_at` (Asia/Kolkata) + an updated-at trigger (dev:
  `tally_set_updated_at_ist()`; prod still `update_updated_at_column()`); upserts key
  on `(tally_id, company_id)`. So the store is an **upsert-based mirror** of Tally, not an
  append-only log. `entered_by` records the Tally user. Sync bookkeeping columns (`alter_id`,
  `synced_at`, `is_deleted`/`deleted_at`) live on `voucher`/`ledger`/`ledger_groups`/`stock_items`;
  dev additionally carries app-write provenance (`pushed_to_tally`, `created_via_app`,
  `created_by`) pending the push-to-Tally rollout.

## B1. Table inventory

| Table | Grain | Holds |
|---|---|---|
| `voucher` | 1 row / voucher | Transaction **header**: type, party, dates, totals, GST, dispatch/order, lifecycle flags |
| `voucher_ledger_entries` | 1 row / ledger line | **Double-entry postings** (`debit`/`credit`, ledger, group) — the money |
| `voucher_accounting_allocations` | 1 row / allocation | Accounting side of **inventory** lines (`debit`/`credit`, `gst_classification`, `tax_rate`), linked to an inventory entry |
| `voucher_inventory_entries` | 1 row / stock line | Item, godown, batch, qty (`actual`/`billed`), `rate`, `tax_rate`, `hsn_code`, `gross_cost` |
| `voucher_bill_allocations` | 1 row / bill ref | **Bill-wise**: `name`, `bill_type`, `due_date`, `amount` (→ a ledger entry) |
| `voucher_category_allocations` | 1 row / cost-category alloc | Cost **category** split (`debit`/`credit`) |
| `voucher_cost_centre_allocations` | 1 row / cost-centre alloc | Cost **centre** split (`debit`/`credit`), under a category alloc |
| `voucher_batch_allocations` | 1 row / batch alloc | Batch/godown split of an inventory line (qty, `rate`, `expiry_date`) |
| `voucher_buyer_address` / `voucher_consignee_address` | 1 row / line | Free-text address lines for a voucher |
| `ledger` | 1 row / ledger master | Ledger master: group, `primary_group`, contacts, `opening/closing_balance` (+type), credit terms, GST/TDS/bank flags |
| `ledger_closing_balance` | 1 row / (ledger, date) | **Point-in-time closing balance** time series (`date`, signed `amount`) |
| `ledger_address` | 1 row / line | Ledger master address lines |
| `ledger_groups` | 1 row / group master | The **group tree**: `parent_id`, `nature_of_group`, `is_revenue`, stored `debit/credit_total`, `closing_balance` |
| `stock_items` | 1 row / item master | Item master: group/category, unit(+alt), GST rates/HSN, opening/closing balance·rate·**value**, batch/reorder flags |
| `stock_item_batch_allocations` | 1 row / godown | Per-godown opening balance/rate/value of an item |
| `stock_item_aliases` | 1 row / alias | Alternate names for a stock item |

## B2. The `voucher` header — transactions & lifecycle

Key columns: `voucher_type_name` (+ `voucher_type_id`), `invoice_date`, `invoice_number`,
`reference`/`reference_date`, `party_name`/`party_id`/`party_ledger_id`, `is_invoice`,
`total_amount`, `total_receivable`, `total_payable`, `last_payment_date`,
`cgst_amount`/`sgst_amount`/`igst_amount`, `state_name`/`place_of_supply`/`nature_of_sales`,
plus dispatch (`dispatch_doc_no`, `carrier_name`, `destination`…) and order fields
(`order_reference`, `basic_purchase_order_no`, `basic_order_date`, `terms_of_payment`,
`due_date_of_payment`).

**Lifecycle flags — must be respected when totaling:** `is_optional`, `is_cancelled`,
`is_deleted`, `is_post_dated`, `audited`, `as_original`, plus `effective_date` (vs
`invoice_date`), `has_cash_flow`, `mfg_journal`, `for_job_costing`, `use_for_godown_transfer`.

> Which flag combinations must be **excluded** from financial totals (e.g. optional / cancelled /
> deleted / post-dated), and whether the RPCs already filter them, need confirmation —
> **Part C §C3**.

## B3. Line & allocation tables — the money and its splits

- **`voucher_ledger_entries`** — the **double-entry postings**. Each row: `ledger_id`,
  `ledger_name`, `group_name`, `is_party_ledger`, `debit`, `credit` (both **non-negative
  columns**, not a single signed number), plus per-line `tax_rate`/`cess_rate`/`hsn_code`/
  `tax_amount`. Σ`debit` = Σ`credit` within a voucher **[inferred]**.
- **`voucher_accounting_allocations`** — the accounting side of **inventory** lines
  (`inventory_entry_id`, `accounting_allocation_id`, `ledger_name`, `group_name`,
  `gst_classification`, `tax_rate`, `debit`, `credit`). This is the **second posting table**:
  a voucher entered "as voucher" *with* inventory can post a nominal line into **both**
  `voucher_ledger_entries` and here → the **double-count** the source guide warns about (B9 #3).
- **`voucher_inventory_entries`** — stock lines: `item_id`/`item_code`, `stock_item_name`,
  `godown_name`, `batch_name`, `unit_name`, `actual_qty`/`billed_qty`, `rate`, `discount`,
  `tax_rate`/`cess_rate`/`hsn_code`/`tax_amount`, `gross_cost`, `debit`/`credit`.
- **`voucher_bill_allocations`** — bill-wise, linked to a `ledger_entry_id`: `name` (the bill
  ref), `bill_type`, `due_date`, `amount`.
- **`voucher_category_allocations` → `voucher_cost_centre_allocations`** — the cost
  category→centre chain, each with `name`, `debit`, `credit` (linked by
  `accounting_allocation_id` / `category_allocation_id`).
- **`voucher_batch_allocations`** — batch/godown split of an inventory line (`batch_name`,
  `godown_name`, `expiry_date`, `actual_qty`/`billed_qty`, `rate`, `discount_percent`, `amount`).

## B4. Balance & sign conventions — raw storage vs RPC output

Two representations coexist; do not confuse them:
1. **Raw storage** uses **separate non-negative `debit` and `credit` columns** at the line
   level, and **magnitude + side** on masters: `ledger.opening_balance` +
   `opening_balance_type` ('Dr'/'Cr'), `ledger.closing_balance` + `closing_balance_type`;
   `ledger_groups.debit_total`/`credit_total`/`closing_balance`.
2. **RPC output** presents a **single signed `closing`, Debit-positive** (`closing ≥ 0` → Dr;
   `closing < 0` → Cr). So **Income and Liabilities come back negative** — negate/`abs()` for a
   magnitude; a `balance_type` field states the actual side. This signed convention is
   **computed by the RPC layer** from the raw `debit`/`credit`/type columns, it is *not* how the
   rows are stored.

## B5. The group tree & the `primary_group` trap

- `ledger_groups` is the **group master tree**: `name`, `parent_id`/`parent_name`,
  `grand_parent`, `nature_of_group` (Assets/Liabilities/Income/Expenses), `is_revenue`,
  `primary_group`, and stored aggregates (`debit_total`, `credit_total`, `closing_balance`).
  Walk `parent_id` to the root for true **top-level ancestry**.
- ⚠️ **`primary_group` is a denormalized label, not necessarily a Tally primary group.** The
  `ledger` master's `primary_group` column (and the group master's) frequently holds a **sub-group**
  — e.g. schema indexes filter `primary_group = 'Sundry Creditors'` and `ledger_group =
  'Sundry Debtors'`, both of which are *sub-groups* of Current Liabilities / Current Assets, not
  one of the 15 roots. This is exactly why a `primary_group` grain is **finer than top-level**:
  rely on the `ledger_groups` ancestry walk (or the RPC `bs_side` rollup) for a true top-level
  Balance-Sheet grouping, not on the `primary_group` string.

## B6. The `ledger` master & closing-balance series

- `ledger` carries identity/classification (`ledger_group`, `primary_group`, `parent`/`parent_id`,
  `sort_position`), contact/KYC (`gstin_number`, `pan`, address, `email`, `mobile_number`,
  `currency_code`), credit terms (`credit_limit`, `credit_period`, `od_limit`), and behavior flags
  (`is_billwise_on`, `is_cost_centre(s)_on`, `is_related_party`, `is_tds_applicable`,
  `tds_deductee_type`, `gst_registration_type`), plus a stored `over_due` and
  `opening_/closing_balance` (+type).
- **`ledger_closing_balance`** is a **per-date closing-balance time series** per ledger
  (`date`, signed `amount`, unique on `(tally_id, company_id, date)`). This is the substrate for
  **point-in-time** balances "as of a date" (A11) without replaying vouchers.

## B7. Stock — masters & the computed closing value

- **`stock_items`** is the item master. Grouping: `stock_group_name`/`stock_group_id`,
  `stock_category_name`/`stock_category_id`. Units: `unit_name`, `uom`, `alt_unit`/`alt_uom`,
  `conversion`/`denominator` (compound/alternate units). Tax: `igst_rate`/`sgst_rate`/`cgst_rate`/
  `cess_rate`, `hsn_code`, `taxability`, `calculation_type`, `mrp_rate`. **Valuation snapshot:**
  `opening_balance`/`opening_rate`/`opening_value` and `closing_balance`/`closing_rate`/
  **`closing_value`**. Batch/reorder behavior: `is_batchwise_on`, `allow_expiry_date`,
  `has_mfg_date`, `reorder_level`, `minimum_order`, and manufacturing flags
  (`treat_sales_as_manufactured`, `treat_purchases_as_consumed`, `treat_rejects_as_scrap`).
- **Closing stock = Σ `stock_items.closing_value`** (a **Tally-exported valued snapshot**, not
  recomputed in Postgres) **[inferred]** — consistent with the guide's "computed closing stock
  read from a stored snapshot; returns 0 if absent." The `Stock-in-Hand` **ledger** is a separate,
  often-stale book value that Tally's BS/P&L ignore — hence the stock swap (A7.3).
- **`stock_item_batch_allocations`** holds per-godown opening balance/rate/value;
  **`stock_item_aliases`** holds alternate names.

> The exact valuation method (what `calculation_type` encodes: FIFO / Avg / Last-Purchase / …)
> and whether `closing_value` is Tally-computed vs pipeline-derived need confirmation —
> **Part C §C4**.

## B8. Grains & rollups (RPC layer)

The RPCs expose several **grains** over the above tables (detailed in the tool guide):
`ledger` (raw), `primary_group` (denormalized label — finer than top-level, see B5), `nature`,
and **`bs_side`** — the Balance-Sheet engine that rolls up by **true top-level ancestry**,
**places each group by sign** (A7.1), **swaps in computed closing stock** (A7.3), and **adds the
`Profit & Loss A/c` line** (A7.2). **`bs_side` is the grain that ties to Tally's Balance Sheet;**
a naive "sum of asset-nature ledgers" does not.

## B9. Known representation quirks

1. **Voucher-type matching is substring-based** in the RPCs — filtering `'Sales'` can also catch
   `Sales Order`/`Sales Return`; clean "sales revenue" should come from the `Sales Accounts`
   group total, not a `voucher_type_name` filter.
2. **Name-subtree resolution can be incomplete** — a sub-group whose stored name doesn't resolve
   to a tree node may be dropped, and carries stale stock; use the `ledger_groups` ancestry /
   `bs_side` for group totals.
3. **The two posting tables → double-count.** A voucher entered "as voucher" *with* inventory can
   post a nominal line into both `voucher_ledger_entries` and `voucher_accounting_allocations`,
   producing a small localized residual. It's a data-entry artifact, not a formula error — but the
   dedup rule across these two tables must be explicit (**Part C §C3**).

---

# Part C — Open questions (the remaining gap to end-to-end)

Grounding against the schema resolved most of the earlier structural unknowns. What remains is
mostly **semantics behind columns** and **pipeline behavior**. Nothing above answers these.

### C1. Sync transport & freshness
1. **How does Tally data reach Postgres?** (Tally ODBC, XML/HTTP Gateway, Prime connector, a
   third-party ETL?) Push or pull; full-refresh or incremental upsert per `(tally_id, company_id)`?
2. What explains the multi-month lag the brain observes — stale source books, or infrequent sync?
   How fresh is a given company's snapshot, and is freshness queryable?
3. Which **Tally versions** are in the fleet (ERP 9 vs Prime), and do their exports differ?

### C2. Identity mapping
4. The **GUID↔integer ledger id** split (B0): how does a line's `ledger_id varchar` /
   `party_id varchar` map to `ledger.tally_id integer`? Is there a lookup table or a deterministic
   rule? Same question for `stock_items` (`voucher_inventory_entries.item_id integer` vs
   `stock_items.tally_id integer`).

### C3. Voucher lifecycle & the double-post
5. Which lifecycle flags (`is_optional`, `is_cancelled`, `is_deleted`, `is_post_dated`,
   `as_original`) must be **excluded** from financial totals, and **do the RPCs already filter
   them** or is that the caller's job?
6. **The two posting tables** (`voucher_ledger_entries` vs `voucher_accounting_allocations`):
   what is the authoritative rule for which one to sum for P&L / ledger balances, and how is the
   inventory-voucher double-count deduped?
7. Is Σ`debit` = Σ`credit` guaranteed per voucher in `voucher_ledger_entries`, or can allocations
   live only in the other tables?

### C4. Inventory valuation
8. What does `stock_items.calculation_type` encode — the **valuation method** (FIFO / Weighted
   Avg / Last Purchase / Standard / At Zero Cost)? Does it vary per item/company?
9. Is `closing_value` **Tally's own computed valuation exported**, or recomputed in the pipeline?
   Is it a point-in-time snapshot only (i.e. no per-date stock history like `ledger_closing_balance`)?
10. How should **compound/alternate units** (`alt_unit`, `conversion`, `denominator`) be
    interpreted when reporting quantities?

### C5. Bill-wise semantics
11. The enumerated values of `voucher_bill_allocations.bill_type` (confirm: `New Ref` / `Agst Ref`
    / `Advance` / `On Account` — exact strings) and how each affects the outstanding computation.
12. **Ageing basis:** is "days overdue" computed from `due_date`, or from `invoice_date +
    ledger.credit_period`? What form does `credit_period` take (it's stored as `varchar`)?
13. Can one voucher create/settle **multiple bills**, and how is partial settlement (`Agst Ref`
    against a prior `New Ref`) reconciled across vouchers?

### C6. Cost centres
14. Confirm the `voucher_category_allocations` → `voucher_cost_centre_allocations` link semantics
    and whether a line's cost-centre splits sum to the line amount.
15. Do **Cost Centres correspond to "Branch / Divisions"** (the A7.1 floater), or are they an
    independent dimension? How does the header `cost_centre_name` relate to the allocation rows?

### C7. GST & TDS
16. Should `gst_amount` be read from the **header** (`cgst/sgst/igst_amount`) or **recomputed from
    lines** (`tax_amount`/`tax_rate`)? When do they disagree?
17. `hsn_code` appears on the item master, the inventory line, **and** the ledger line — which is
    authoritative for reporting?
18. How are **TDS/TCS transactions** represented (beyond the `ledger.is_tds_applicable` /
    `tds_deductee_type` flags)? Is there a TDS amount on vouchers, or is it a derived ledger?
19. What are the possible values of `gst_classification` (on accounting allocations) and how do
    they map to CGST/SGST/IGST/Cess/exempt?

### C8. Financial year & opening balances
20. How is the **financial year / books-beginning date** modeled? Do companies span **multiple
    FYs** in one dataset, and does `ledger_closing_balance` cover the full multi-year span?
21. **Year-end carry-forward:** how do P&L nominal accounts reset while BS accounts carry, in this
    representation? Is `ledger.opening_balance` the current-FY opening, or all-time?
22. Meaning of the `1900-01-01` sentinel `from_date` — is there a true "beginning of books" the
    RPCs clamp to?

### C9. Currencies & misc
23. **Multi-currency:** `ledger.currency_code` exists — do any companies transact in foreign
    currency, and are voucher amounts stored in base or transaction currency (and is forex
    gain/loss represented)?
24. **Round-off** ledgers and their effect on statement tie-outs.
25. **Negative balances / negative stock** (`ignore_negative_stock` flag exists): are these
    legitimate, and how should they be interpreted?
26. Tally features **deliberately out of scope** for this schema (payroll, budgets, scenarios,
    order tracking beyond the header fields) that the brain should never be asked to answer from
    this data.
