/* AUTO-GENERATED — do not edit by hand.
 * Source: Riko Dev ai_tool_definitions WHERE is_manual_written = true AND is_active = true,
 * joined to each function's richest overload in pg_proc. Regenerate with
 * riko-aws-migration/aws-backend/gen-chat-tools.mjs (run through the dev-RDS SSH tunnel).
 * 58 tools.
 */
export interface ManualChatTool {
  /** chat tool name the planner selects */
  tool: string;
  /** Postgres function invoked via /api/riko/rpc/<fn> */
  fn: string;
  /** routing description shown to the LLM planner */
  description: string;
  /** real IN-arg names of the richest overload (generic arg builder maps onto these) */
  inArgs: string[];
}

export const MANUAL_CHAT_TOOLS: ManualChatTool[] = [
  {
    "tool": "get_bank_balance_summary",
    "fn": "get_bank_balance_summary",
    "description": "Returns every bank ledger (primary_group or ledger_group contains 'bank') with opening balance, total debit, total credit and computed closing balance (opening + debit − credit) plus a TOTAL row aggregating all bank ledgers. Use for any \"available bank balance\", \"cash in bank\", \"bank position\", or…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "get_bank_book_by_ledger_date_range",
    "fn": "get_bank_book_by_ledger_date_range",
    "description": "Returns a Tally-style Bank Book report for a single bank ledger over a date range. Use for queries like \"bank book for <bank name>\", \"bank ledger for <bank>\", \"bank statement for <bank>\", \"HSBC statement for April 2025\", \"show me <bank> transactions in FY 2024-25\". Output contains four row groups i…",
    "inArgs": [
      "p_company_id",
      "p_bank_account_name",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_bank_statement_ledger",
    "fn": "get_bank_statement_ledger",
    "description": "Generates an itemized chronological list of bank transactions (deposits/withdrawals) within a given date range for a specific company. Extracts details from Bank Accounts and Bank OD groups, showing contra parties, vouchers, narration, and localized debit/credit movements.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_payables_calculated",
    "fn": "get_calculated_group_ledgers_signed",
    "description": "Returns per-party payables (Sundry Creditors with Cr balance, shown as negative calculated_balance). Headline total_balance is the absolute sum of only the negative balances; positive balances (supplier advances) are listed but excluded from the total. Use for: total payables, whom do I owe, top cr…",
    "inArgs": [
      "p_company_id",
      "p_group",
      "p_balance_side"
    ]
  },
  {
    "tool": "query_receivables_calculated",
    "fn": "get_calculated_group_ledgers_signed",
    "description": "Returns per-party receivables (Sundry Debtors with Dr balance). Headline total_balance sums only positive balances; negative balances (customer advances) are listed but excluded from the total. Use for: total receivables, who owes me, top debtors, outstanding from customers.",
    "inArgs": [
      "p_company_id",
      "p_group",
      "p_balance_side"
    ]
  },
  {
    "tool": "query_closing_stock_value",
    "fn": "get_closing_stock_value",
    "description": "Closing stock value as of a user-supplied date, calculated only from stock-in-hand voucher postings. Use for \"closing stock value as of 31-Mar-2025\" or \"inventory value as of date\". Pass as_of_date as normalized YYYY-MM-DD; if omitted, defaults to today.",
    "inArgs": [
      "p_company_id",
      "p_as_of_date"
    ]
  },
  {
    "tool": "query_cost_centre_summary",
    "fn": "get_cost_centre_summary",
    "description": "Cost centre wise aggregation of voucher amounts across ALL voucher types. Joins voucher_cost_centre_allocations with voucher (filtering cancelled/deleted/optional). Returns per (cost_centre, voucher_type_name): txn_count, total_debit, total_credit, net_amount (debit-credit), abs_amount. Use abs_amo…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_cost_centre",
      "p_voucher_type"
    ]
  },
  {
    "tool": "get_credit_notes_by_party_date_range",
    "fn": "get_credit_notes_by_party_date_range",
    "description": "Use when the user asks to list/show credit notes raised against a specific party within a date range, e.g. 'list all credit notes raised against Amazon in FY 2024-25', 'show credit notes for Flipkart between Apr and Jun 2025', 'credit notes for party X from 2025-04-01 to 2025-06-30'. Returns one ro…",
    "inArgs": [
      "p_company_id",
      "p_party_name",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_total_credit_notes",
    "fn": "get_credit_note_total",
    "description": "Returns a SINGLE number: total credit note amount in a date range. Credit notes represent sales returns or customer credits issued. Use for: \"sales returns\", \"credit notes issued\", \"customer credits\", \"returns from customers\". FIDELITY: Render the returned scalar EXACTLY as provided. Do NOT back-ca…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_day_book",
    "fn": "get_day_book",
    "description": "Day Book / daybook report for Tally vouchers. Returns chronological Tally-style voucher rows for a date range. party_name contains the Day Book Particulars ledger name, not necessarily voucher.party_name. Returns invoice_date, voucher_type_name, invoice_number, party_name, total_amount, debit_amoun…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_voucher_type",
      "p_party_name",
      "p_limit"
    ]
  },
  {
    "tool": "query_total_debit_notes",
    "fn": "get_debit_note_total",
    "description": "Returns a SINGLE number: total debit note amount in a date range. Debit notes represent purchase returns or debits raised on vendors. Use for: \"purchase returns\", \"debit notes raised\", \"vendor debits\", \"returns to suppliers\". FIDELITY: Render the returned scalar EXACTLY as provided. Do NOT back-cal…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_total_delivery_notes",
    "fn": "get_delivery_note_total",
    "description": "Returns a SINGLE number: total delivery note amount in a date range (goods dispatched to customers, not necessarily invoiced yet). Use for: \"goods dispatched\", \"delivery notes\", \"dispatch value\", \"DC value\". Do NOT confuse with sales invoices — delivery notes track physical movement, not billing. F…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_distinct_voucher_types",
    "fn": "get_distinct_voucher_types",
    "description": "Returns the list of distinct voucher_type_name values present in this company's Tally data. Use as a DISCOVERY/HELPER tool BEFORE asking the user which voucher type they mean, or before filtering another query by voucher type. Use for: \"what voucher types do we use\", \"list voucher types\". Do NOT us…",
    "inArgs": [
      "p_company_id"
    ]
  },
  {
    "tool": "query_employee_payments",
    "fn": "get_employee_payments",
    "description": "Fetch historical salary, payroll, and individual employee payments over a specific date range. Filters matching names dynamically against ledger names or payment voucher particulars.",
    "inArgs": [
      "p_company_id",
      "p_search_term",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_expense_breakdown",
    "fn": "get_expense_breakdown_by_ledger",
    "description": "Output JSON leads with summary.total_expense as the FIRST field — ALWAYS render it as the headline \"Total Expenses\" before the breakdown table. Returns expense data for the company/period as a single JSON object with: total_expense (overall total for the period across Direct + Indirect Expense ledg…",
    "inArgs": [
      "p_company_id",
      "start_date",
      "end_date"
    ]
  },
  {
    "tool": "query_expenses",
    "fn": "get_expenses_by_date_range",
    "description": "Returns a QUICK 2-row expense summary split into Direct Expenses and Indirect Expenses totals. Use for: \"total expenses\", \"expense summary\", \"direct vs indirect expenses\" when the user only wants the headline numbers and is OK with a fast approximate answer. WARNING: may undercount expenses booked…",
    "inArgs": [
      "start_date",
      "end_date",
      "p_company_id"
    ]
  },
  {
    "tool": "query_godown_stock",
    "fn": "get_godown_stock_balances",
    "description": "Godown-wise stock balances calculated from voucher inventory movement as of a user-supplied date. Use for \"godown-wise stock as of 31-Mar-2025\", warehouse stock, location-wise stock, or item-by-godown stock. Pass as_of_date as YYYY-MM-DD.",
    "inArgs": [
      "p_company_id",
      "p_as_of_date",
      "p_godown_name",
      "p_item_name",
      "p_limit"
    ]
  },
  {
    "tool": "query_gst_bifurcation",
    "fn": "get_gst_bifurcation",
    "description": "Get GST bifurcation (CGST/SGST/IGST and combined total) from vouchers for a company. Use for queries like \"GST bifurcation\", \"GST credit accumulation\", \"GST collected\", \"GST breakdown\", \"show GST for FY\" over a period (financial year, month, or custom range). Supports optional party (vendor/custome…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_party_name",
      "p_voucher_type"
    ]
  },
  {
    "tool": "get_invoice_details_by_party",
    "fn": "get_invoice_details_by_party",
    "description": "Use when the user asks for the details/breakdown/line items of a specific invoice for a specific party, e.g. \"details of invoice number 2 for Aabha Singh\", \"show invoice 1023 of ACME Ltd\", \"line items for bill number X from party Y\". Returns invoice metadata (date, number, voucher type, party, GSTI…",
    "inArgs": [
      "p_company_id",
      "p_invoice_number",
      "p_party_name"
    ]
  },
  {
    "tool": "get_journal_vouchers_by_date_range",
    "fn": "get_journal_vouchers_by_date_range",
    "description": "Use when the user asks for journal vouchers within a date range, e.g. 'show all journal vouchers between 1-Apr-2025 and 30-Apr-2025', 'list journal entries for April 2025', 'journals from 2025-04-01 to 2025-04-30'. Returns one row per ledger-entry line of every Journal voucher in the range: voucher…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_ledger_details",
    "fn": "get_ledger_details",
    "description": "Fetch ledger account details, overdue amounts, and closing balances for a specific company. Use this when the user asks about specific accounts, customer/vendor balances, or account group details (e.g., looking up \"Dhanuka\" balances).",
    "inArgs": [
      "p_company_id",
      "p_search_term"
    ]
  },
  {
    "tool": "query_ledger_payout_history",
    "fn": "get_ledger_payout_history",
    "description": "Fetch chronological debit/payout histories from specific ledgers (like specific employee salary accounts, e.g., \"Manu Seth Salary\") using Payment and Journal vouchers. Returns sequential details including date, type, entry accounts, and amounts.",
    "inArgs": [
      "p_company_id",
      "p_ledger_search",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_ledger_report",
    "fn": "get_ledger_report",
    "description": "Returns ledger-wise period movement for a named ledger/party, using fuzzy name matching and splitting similar ledgers separately. Use for ledger statements, account movement, and collection/payment questions like \"amount collected for Amazon in April 2023\". amount_collected comes from Receipt vouch…",
    "inArgs": [
      "p_company_id",
      "p_ledger_name",
      "start_date",
      "end_date"
    ]
  },
  {
    "tool": "query_monthly_sales_trend",
    "fn": "get_monthly_sales_trend",
    "description": "Fetch a month-by-month sales summary and growth metric breakdown for a specific date range. Evaluates core revenue streams, historical adjustments, and calculates Month-over-Month percentage shifts.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "get_monthly_sales_trend_fy",
    "fn": "get_monthly_sales_trend_fy",
    "description": "Monthly sales trend for a financial year. Returns month name, year, total sales amount and invoice count per month for Sales vouchers within [start_date, end_date]. Use for queries like \"Monthly sales trend for FY 2024-25\" (pass start_date=2024-04-01, end_date=2025-03-31).",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_party_collections",
    "fn": "get_party_collections",
    "description": "Fetch payment collections, historical customer receipts, and ledger credit clearing vouchers (Receipt and Journal transactions) for a particular party over a specific date range.",
    "inArgs": [
      "p_company_id",
      "p_search_term",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_party_wise_sold_stock",
    "fn": "get_party_wise_sold_stock",
    "description": "Party-wise sold stock item and quantity report for a date range. Use for questions like \"show party wise sold stock items and quantity from date A to date B\", \"which products did each customer buy this year\", or \"items sold to each party\". Returns one row per party + stock item, with quantity_sold,…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_party_name",
      "p_item_name",
      "p_limit",
      "p_exclude_returns",
      "p_items_per_party"
    ]
  },
  {
    "tool": "query_party_wise_sold_stock_items",
    "fn": "get_party_wise_sold_stock_items",
    "description": "Party-wise sold stock item and quantity report for a user-supplied date range. Shows each party ledger separately and groups sold stock by party, item, and godown. Supports optional party, item, stock group, godown filters and gross-vs-net return handling.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_party_name",
      "p_item_name",
      "p_stock_group",
      "p_godown_name",
      "p_exclude_returns",
      "p_limit"
    ]
  },
  {
    "tool": "query_total_payments",
    "fn": "get_payment_total",
    "description": "Returns a SINGLE number: total payment voucher amount (cash/bank outflows to vendors/parties) in a date range. Use for: \"payments made\", \"cash outflow\", \"money paid out\", \"how much have we paid vendors\". This is actual money paid — NOT purchase invoice value (use query_total_purchases) and NOT paya…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "compare_periods_sales_purchases_receipts",
    "fn": "get_period_comparison_spr",
    "description": "Compares totals for Sales (incl. Sales Invoice), Purchases and Receipts between a current period and a comparison period. Use for queries like \"Compare this April with last April\" (current=2026-04-01..2026-04-30, comparison=2025-04-01..2025-04-30). Returns per-type amounts for both periods, absolut…",
    "inArgs": [
      "p_company_id",
      "p_current_start",
      "p_current_end",
      "p_comparison_start",
      "p_comparison_end",
      "p_current_label",
      "p_comparison_label"
    ]
  },
  {
    "tool": "get_pnl_group_totals",
    "fn": "get_pnl_group_totals",
    "description": "Returns P&L rows: Sales, Purchase, Direct/Indirect Expenses & Incomes, plus SQL-computed Total Income, Total Expenses, and Net Profit/Loss. Net Profit excludes opening/closing stock adjustments (monthly stock snapshots not yet available in Supabase). Do NOT recompute any figure.",
    "inArgs": [
      "p_company_id",
      "p_from_date",
      "p_to_date"
    ]
  },
  {
    "tool": "query_product_gross_margin",
    "fn": "get_product_gross_margin",
    "description": "Calculate gross margin and profitability for products.",
    "inArgs": [
      "p_company_id",
      "p_party_name",
      "p_product_name",
      "p_start_date",
      "p_end_date",
      "p_min_margin_percentage",
      "p_limit"
    ]
  },
  {
    "tool": "query_total_purchase_orders",
    "fn": "get_purchase_order_total",
    "description": "Returns a SINGLE number: total purchase order amount in a date range (orders placed on vendors). Use for: \"purchase orders\", \"PO value\", \"orders placed\", \"committed spend\". This is order value, NOT actual purchases (use query_total_purchases) and NOT payments made (use query_total_payments). FIDELI…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_purchase_summary",
    "fn": "get_purchase_summary",
    "description": "Returns a purchase summary with THREE numbers: total purchase amount, total purchase voucher count, and count of unique suppliers — across ALL purchase voucher types. Use for: \"purchase summary\", \"how many suppliers did we buy from\", \"purchase voucher count\", \"how many purchase invoices\". Do NOT us…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_total_purchases",
    "fn": "get_purchase_total",
    "description": "Returns a SINGLE number: total purchase voucher amount for the company in a date range. Use for: \"total purchases\", \"how much did we purchase\", \"spend\", \"vendor outflow\", \"purchase value\". Use this when only the amount is needed. Do NOT use when the user also wants voucher count or supplier count —…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_total_receipt_notes",
    "fn": "get_receipt_note_total",
    "description": "Returns a SINGLE number: total receipt note amount in a date range (goods inwarded from vendors, not necessarily a purchase bill yet). Use for: \"goods received\", \"GRN value\", \"receipt notes\", \"inward stock value\". Do NOT confuse with cash receipts from customers (use query_total_receipts) or purcha…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_total_receipts",
    "fn": "get_receipt_total",
    "description": "Returns a SINGLE number: total receipt voucher amount (cash/bank inflows from customers) in a date range. Use for: \"collections\", \"money received\", \"receipts from customers\", \"cash inflow\", \"how much did we collect\". This is actual money received — NOT outstanding receivables (use query_receivables…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_salary_ledger_history",
    "fn": "get_salary_ledger_history",
    "description": "Fetch historical debit entries and transactional trends for specific salary accounts or staff compensation ledgers using a target keyword (e.g., \"Bhaskara\"). Returns records ordered from most recent to oldest.",
    "inArgs": [
      "p_company_id",
      "p_salary_ledger_keyword"
    ]
  },
  {
    "tool": "query_sales_group_summary",
    "fn": "get_sales_group_summary",
    "description": "Sales Accounts breakdown: lists every ledger group under 'Sales Accounts' (e.g. Sales A/c, Sales Group, salesperson-named groups) with its current closing balance, summed across all ledgers in that group via get_calculated_group_ledgers. Use for \"sales group wise data\", \"salesperson wise sales\", \"s…",
    "inArgs": [
      "p_company_id",
      "p_group_name"
    ]
  },
  {
    "tool": "query_sales_invoices_list",
    "fn": "get_sales_invoices_list",
    "description": "Fetch a list of active, non-cancelled sales invoices for a specific company. Returns invoice number, date, customer name, and total amount, ordered chronologically from newest to oldest.",
    "inArgs": [
      "p_company_id"
    ]
  },
  {
    "tool": "query_total_sales_orders",
    "fn": "get_sales_order_total",
    "description": "Returns a SINGLE number: total sales order amount in a date range (open + closed). Use for: \"sales orders\", \"SO value\", \"order book from customers\", \"orders received\". This is order value, NOT invoiced sales (use get_sales_total) and NOT cash collected (use query_total_receipts). FIDELITY: Render t…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "get_sales_summary_with_breakdown",
    "fn": "get_sales_summary_with_breakdown",
    "description": "Returns Sales voucher summary: total invoice count, total sales amount, average voucher value, and monthly breakdown (invoice_count/total_sales/average_voucher_value per month). Source: voucher table where voucher_type_name='Sales'; months grouped by invoice_date. Optional date range filter.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "get_sales_total",
    "fn": "get_sales_total",
    "description": "Returns a SINGLE number: total INVOICED sales (sales voucher amount) for the company in a date range. Use for: \"total sales\", \"revenue\", \"turnover\", \"how much did we sell\", \"sales value\". This is billed sales — NOT cash collected (use query_total_receipts), NOT orders received (use query_total_sale…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "get_sales_voucher_by_name",
    "fn": "get_sales_voucher_by_name",
    "description": "Use when the user asks to view/show/fetch a specific sales voucher by its name/number, e.g. 'show me sales voucher Riko1', 'get voucher INV-1023', 'details of voucher 5'. Returns voucher metadata (date, number, voucher type, party, GSTIN, place of supply, remarks), each line item (stock item, qty,…",
    "inArgs": [
      "p_company_id",
      "p_voucher_name"
    ]
  },
  {
    "tool": "query_slow_moving_stock",
    "fn": "get_slow_moving_stock",
    "description": "Find stock items with no inventory movement in a given period. Use for: slow-moving items, dead stock, no sales/purchases in last N days, no movement in a date range, items not ordered by a specific party, godown-specific dead stock. Supports filtering by movement direction (any/in/out), godown, pa…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_as_of_date",
      "p_inactivity_days",
      "p_direction",
      "p_item_name",
      "p_stock_group",
      "p_godown_name",
      "p_party_name",
      "p_only_in_stock",
      "p_min_closing_qty",
      "p_sort_by",
      "p_limit"
    ]
  },
  {
    "tool": "query_stock_item_ranking",
    "fn": "get_stock_item_ranking",
    "description": "Flexible stock item ranking. Use for top/bottom/best/worst/highest/lowest stock items or products over any user-supplied period. Supports any requested limit, direction asc/desc, and metrics: sales_value, quantity_sold, movement_qty, net_qty, quantity_as_of. Supports filtering by fuzzy party/custom…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_limit",
      "p_direction",
      "p_metric",
      "p_item_name",
      "p_stock_group",
      "p_godown_name",
      "p_as_of_date",
      "p_party_name",
      "p_state_name",
      "p_exclude_returns",
      "p_party_breakdown"
    ]
  },
  {
    "tool": "query_inventory",
    "fn": "get_stock_items_data",
    "description": "Returns stock item details: item name, closing quantity, stock value, unit of measure. Use for: \"stock on hand\", \"inventory levels\", \"how many units of X do we have\", \"stock value\", \"closing stock\". Pass item_name to filter to one item; omit it to get all stock items. Tally-only.",
    "inArgs": [
      "p_company_id"
    ]
  },
  {
    "tool": "query_stock_movement",
    "fn": "get_stock_movement",
    "description": "Stock item movement over a user-supplied period. Use for questions like \"movement of item X in FY 2024-25\", \"stock inward/outward last quarter\", or \"item movement from date A to date B\". Pass start_date/end_date as YYYY-MM-DD. If omitted, the RPC defaults to current FY-to-date.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_item_name",
      "p_godown_name",
      "p_limit"
    ]
  },
  {
    "tool": "query_stock_summary",
    "fn": "get_stock_summary",
    "description": "Voucher-derived stock summary for Tally stock items as of a user-supplied date. Use for \"stock summary\", \"inventory summary\", \"stock as of today\", and item/godown-filtered summaries. Pass as_of_date as normalized YYYY-MM-DD. Uses inventory movement rows for quantity and product accounting allocatio…",
    "inArgs": [
      "p_company_id",
      "p_as_of_date",
      "p_item_name",
      "p_godown_name",
      "p_limit"
    ]
  },
  {
    "tool": "query_stock_valuation_summary",
    "fn": "get_stock_valuation_summary",
    "description": "Fetch current stock items valuation summary for a company, including stock group categories, item names, closing quantities, unit of measurements (UOM), unit rates, and total closing values. Excludes items that have zero closing balance and zero closing value.",
    "inArgs": [
      "p_company_id"
    ]
  },
  {
    "tool": "query_supplier_performance",
    "fn": "get_supplier_purchase_summary",
    "description": "Get supplier performance metrics.",
    "inArgs": [
      "p_company_id",
      "start_date",
      "end_date",
      "p_limit"
    ]
  },
  {
    "tool": "get_tds_summary",
    "fn": "get_tds_summary",
    "description": "Returns all TDS ledgers (ledger_group ILIKE '%tds%' under primary_group 'Duties & Taxes') with opening_balance, total_debit, total_credit, and closing_balance computed as opening + credit - debit. Use for any TDS tax paid, TDS calculation, TDS liability, or TDS payable question. Pass start_date and…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "query_top_customers",
    "fn": "get_top_customers_by_sales",
    "description": "Returns top N customers ranked by sales revenue in a date range. Each row: customer/party name and total sales amount. Use for: \"top customers\", \"best customers by revenue\", \"biggest buyers\", \"who buys the most from us\". Default limit 10. Do NOT use for outstanding/receivables (those are query_rece…",
    "inArgs": [
      "p_company_id",
      "p_limit",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "get_top_expense_heads",
    "fn": "get_top_expense_heads",
    "description": "Use this for queries like \"top expense heads\", \"top N expenses\", \"biggest expense categories\", \"largest expense ledgers\", \"top expense ledgers for FY...\", \"highest spending categories\". Returns the top N ledgers under Direct Expenses + Indirect Expenses ranked by total spend (ABS(debit) - ABS(credi…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_limit"
    ]
  },
  {
    "tool": "query_upcoming_receivable_bills",
    "fn": "get_upcoming_receivable_bills",
    "description": "Finds receivable bills (Sundry Debtors) that are due within a specified number of days from today. Use when user asks what bills or invoices are due in the next X days.",
    "inArgs": [
      "p_company_id",
      "p_days_ahead",
      "p_party_name",
      "p_limit"
    ]
  },
  {
    "tool": "get_vouchers_by_date",
    "fn": "get_vouchers_by_date",
    "description": "Use when the user asks for all vouchers created/posted on a specific date, e.g. 'show all vouchers on 1-Apr-2025', 'list vouchers dated 15 March 2025', 'vouchers created on 2025-04-01'. Returns voucher number, voucher type, transaction date, party name, total amount, GST breakdown (CGST/SGST/IGST),…",
    "inArgs": [
      "p_company_id",
      "p_voucher_date"
    ]
  },
  {
    "tool": "get_yoy_revenue_growth",
    "fn": "get_yoy_revenue_growth",
    "description": "Year-on-year (YoY) revenue growth across all available calendar years. ALWAYS use this tool for queries containing: \"YoY\", \"year on year\", \"year-on-year\", \"year over year\", \"annual revenue growth\", \"revenue trend by year\", \"compare revenue across years\", \"yearly revenue comparison\". Returns one row…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ]
  },
  {
    "tool": "search_sales_vouchers",
    "fn": "search_sales_vouchers",
    "description": "Flexible search across SALES vouchers with optional filters: party name (ILIKE), invoice_number, reference_number, buyer_email, buyer_phone, GST number (party/buyer/consignee), amount range, and date range. Returns matching voucher rows (capped by p_limit) plus two aggregates repeated on every row:…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_name",
      "p_invoice_number",
      "p_reference_number",
      "p_buyer_email",
      "p_buyer_phone",
      "p_gst_number",
      "p_limit",
      "p_min_amount",
      "p_max_amount"
    ]
  }
];

/** Every RPC name exposed to the chat (for the server proxy allowlist). */
export const MANUAL_CHAT_RPC_NAMES: string[] = [
  "get_bank_balance_summary",
  "get_bank_book_by_ledger_date_range",
  "get_bank_statement_ledger",
  "get_calculated_group_ledgers_signed",
  "get_closing_stock_value",
  "get_cost_centre_summary",
  "get_credit_notes_by_party_date_range",
  "get_credit_note_total",
  "get_day_book",
  "get_debit_note_total",
  "get_delivery_note_total",
  "get_distinct_voucher_types",
  "get_employee_payments",
  "get_expense_breakdown_by_ledger",
  "get_expenses_by_date_range",
  "get_godown_stock_balances",
  "get_gst_bifurcation",
  "get_invoice_details_by_party",
  "get_journal_vouchers_by_date_range",
  "get_ledger_details",
  "get_ledger_payout_history",
  "get_ledger_report",
  "get_monthly_sales_trend",
  "get_monthly_sales_trend_fy",
  "get_party_collections",
  "get_party_wise_sold_stock",
  "get_party_wise_sold_stock_items",
  "get_payment_total",
  "get_period_comparison_spr",
  "get_pnl_group_totals",
  "get_product_gross_margin",
  "get_purchase_order_total",
  "get_purchase_summary",
  "get_purchase_total",
  "get_receipt_note_total",
  "get_receipt_total",
  "get_salary_ledger_history",
  "get_sales_group_summary",
  "get_sales_invoices_list",
  "get_sales_order_total",
  "get_sales_summary_with_breakdown",
  "get_sales_total",
  "get_sales_voucher_by_name",
  "get_slow_moving_stock",
  "get_stock_item_ranking",
  "get_stock_items_data",
  "get_stock_movement",
  "get_stock_summary",
  "get_stock_valuation_summary",
  "get_supplier_purchase_summary",
  "get_tds_summary",
  "get_top_customers_by_sales",
  "get_top_expense_heads",
  "get_upcoming_receivable_bills",
  "get_vouchers_by_date",
  "get_yoy_revenue_growth",
  "search_sales_vouchers"
];
