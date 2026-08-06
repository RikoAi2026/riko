/* The 5 Tier-0 primitive tool specs, as Bedrock Converse toolSpecs the orchestrator
   sees (docs/architecture/tool-substrate.md). Corrected to the live signatures + body semantics
   (docs/architecture/rpc-semantics.md).

   ⚠️ p_company_id is deliberately ABSENT from every schema — it is injected
   server-side from the session (docs/architecture/agent-loop.md). The model can never
   supply it, so cross-tenant access is structurally impossible.

   Agent-facing arg names (nature/grain/mode/group_name/from_date/…) are mapped to the
   RPC's positional params (p_nature/p_grain/…) by the executor's arg-mapper (P1). */

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: { json: Record<string, unknown> };
}

const DATE = { type: "string", description: "date, YYYY-MM-DD" };

export const CORE_TOOL_SPECS: ToolSpec[] = [
  {
    name: "get_nature",
    description:
      "Trial-balance / P&L / Balance-Sheet engine. Returns signed, pre-aggregated balances for a group/nature/side at a chosen grain. USE FOR: balance sheet, trial balance, P&L totals, revenue, expense heads, group/side totals.\n" +
      "• grain='bs_side' is THE grain that ties to Tally's Balance Sheet (rolls up by true top-level ancestry, places each group by the sign of its balance, swaps in computed closing stock, adds the P&L A/c line). ⚠️ At grain='bs_side', `nature` is the SIDE — pass 'Assets' or 'Liabilities' (NOT a group name like 'Current Assets'); then read the row whose primary_group is the group you want. Assets-side rows are +Dr, Liabilities-side rows are −Cr.\n" +
      "• grain='nature' = one signed total per Nature (Income/Expenses/Assets/Liabilities) — the clean single-value source for P&L totals.\n" +
      "• REVENUE is NOT read here: 'Sales Accounts' is a GROUP, and this tool resolves a group only by its NAME text, so it can miss ledgers whose group is set by id. Use compute_metric('net_sales'), or get_group('Sales Accounts', mode='summary') for the raw total (Cr → revenue is −closing). NEVER use get_voucher('Sales') for revenue (that is ~10× smaller transaction value).\n" +
      "• For a whole-group total prefer this (a single value) over summing get_group leaf rows.",
    inputSchema: {
      json: {
        type: "object",
        properties: {
          nature: { type: "string", description: "A side ('Assets'/'Liabilities') at grain='bs_side'; otherwise a Nature, primary group, or ledger group name. Omit for all." },
          grain: { type: "string", enum: ["ledger", "primary_group", "nature", "bs_side"], description: "Aggregation grain. 'bs_side' for balance-sheet figures/ratios; 'nature' for P&L totals." },
          mode: { type: "string", enum: ["balances", "tree"], description: "'balances' (default) for figures; 'tree' for the group hierarchy." },
          from_date: DATE,
          to_date: DATE,
        },
        required: ["grain"],
      },
    },
  },
  {
    name: "get_group",
    description:
      "One group's subtree, with balances + ageing (open_bills, max_days_overdue, total_open, on_account).\n" +
      "• mode='detail' → the PER-PARTY leaf rows, one per ledger, ordered by balance (respects `limit`). USE THIS for receivables/payables LISTS ('who owes me money', 'top N debtors' → group_name='Sundry Debtors', mode='detail'), supplier balances, any per-ledger breakdown.\n" +
      "• mode='summary' (default) → a SINGLE synthesized TOTAL row for the whole group (Dr-only for Sundry Debtors / Cr-only for Sundry Creditors; opposite-sign parties are excluded and noted in party_name). Use for a quick group total; for a clean single total value prefer compute_metric. This is also the tool for a P&L group total such as REVENUE — get_group('Sales Accounts', mode='summary'), whose closing is Cr, so revenue is −closing.\n" +
      "• The FILTERS apply in BOTH modes — including the summary TOTAL, which is computed over exactly the parties that passed them. So 'how much is owed by parties more than 60 days overdue' is ONE call: min_days_overdue=60 with mode='summary'. Filter in the call; never fetch a list and sieve it yourself.\n" +
      "Never hand-add the detail rows — use mode='summary', compute_metric, or get_nature for a total.",
    inputSchema: {
      json: {
        type: "object",
        properties: {
          group_name: { type: "string", description: "Group to expand, e.g. 'Sundry Debtors', 'Current Liabilities'." },
          party_name: { type: "string", description: "Optional: restrict to one party (substring match)." },
          min_amount: { type: "number", description: "Optional: only parties with |closing| ≥ this." },
          max_amount: { type: "number", description: "Optional: only parties with |closing| ≤ this — e.g. small balances worth writing off." },
          min_days_overdue: { type: "integer", description: "Optional: only parties whose oldest open bill is at least this many days overdue (ageing filter, e.g. 60)." },
          as_of: DATE,
          limit: { type: "integer", description: "Top-N by balance (detail mode only)." },
          mode: { type: "string", enum: ["detail", "summary"], description: "'detail' = per-party rows (for lists); 'summary' = one total row." },
          from_date: DATE,
          to_date: DATE,
        },
        required: ["group_name", "mode"],
      },
    },
  },
  {
    name: "get_ledger",
    description:
      "A single account, multi-mode — the DRILL-DOWN primitive. USE FOR: account statement (mode='transactions'), a party's open bills (mode='billwise', only_open=true), a ledger's closing balance (mode='summary'), master/KYC (mode='master'), paginated browse (mode='list'). total_count drives pagination via limit/offset.\n" +
      "• mode='bill_summary' → bill COUNTS and values per bill_type × ageing bucket (0-90 / 91-180 / 181-365 / 365+), for one account or a whole `group`. This is the ONE call that answers 'age my receivables/payables into buckets' or 'how many bills are on account' — do NOT loop billwise over every party for that.\n" +
      "  ⚠️ Bill types are Tally's own: 'New Ref' raises a bill, 'Agst Ref' settles one, 'On Account'/'Advance' is money not tied to a bill; outstanding = New Ref − Agst Ref. Bills Tally sent with NO type appear as '(untyped)' and contribute 0 to every outstanding figure — report those as MISSING BILL TYPING, never as settled or cleared.\n" +
      "• `text` searches WITHIN one account's transactions (narration/reference substring) — e.g. 'payments mentioning advance'. It applies to mode='transactions' only; to find a DOCUMENT anywhere in the books use get_voucher's `text` instead.",
    inputSchema: {
      json: {
        type: "object",
        properties: {
          ledger_name: { type: "string", description: "The account. Fuzzy-resolved; in mode='list' it acts as a name search." },
          ledger_id: { type: "integer", description: "Optional: the ledger's Tally id, when you have it from a previous result — exact, no fuzzy resolution." },
          group: { type: "string", description: "Optional group filter for mode='list', or the scope for mode='bill_summary'." },
          mode: { type: "string", enum: ["summary", "transactions", "billwise", "bill_summary", "master", "list"] },
          only_open: { type: "boolean", description: "billwise/bill_summary: only unsettled bills (default true)." },
          text: { type: "string", description: "mode='transactions' only: substring match on a voucher's narration or reference." },
          limit: { type: "integer" },
          offset: { type: "integer" },
          as_of: DATE,
          from_date: DATE,
          to_date: DATE,
        },
        required: ["mode"],
      },
    },
  },
  {
    name: "get_voucher",
    description:
      "The transaction/document stream. USE FOR: sales/purchase REGISTERS, day book, weekly/monthly/quarterly TRENDS (group_by), GST on sales (mode='aggregate' → gst_amount, which is header cgst+sgst+igst), invoice lookup (ref), cost-centre splits (mode='cost_centre'), a census of which voucher types the books use (mode='types').\n" +
      "• group_by ∈ none|party|state|type|week|month|quarter|year — trends & breakdowns. ONE call covers any span.\n" +
      "• Omit voucher_type for all ACCOUNTING vouchers (Orders/Notes excluded, no double-count). voucher_type matches the type name EXACTLY (case-insensitive) — pass Tally's own name ('Sales', not 'sales invoice'); mode='types' lists the names this company actually uses if you need to check.\n" +
      "• min_amount / max_amount bound a voucher's total value — 'invoices above ₹1 lakh' is min_amount=100000, not a fetch-and-sieve.\n" +
      "• `text` is the NEEDLE: give it any string a document might carry — invoice or reference number, IRN, ack no, delivery/dispatch note, order ref, GSTIN, e-mail, mobile, party/buyer/consignee name, narration, cost centre, batch or stock-item name. Exact/prefix hits win over contains. In mode='list' each row's `matched_on` names WHICH field matched and how well, so you can tell the user what the string actually was. Use `ref` when you know the value IS a voucher number; use `text` when you don't.\n" +
      "  ⚠️ A `text` search in mode='list' deliberately ALSO surfaces Delivery Notes / Receipt Notes / Orders so a document can be found. Those rows carry counts_in_totals=false — never add them into a sales or purchase total.\n" +
      "⚠️ total_value is TRANSACTION value, NOT P&L revenue — for revenue use compute_metric('net_sales') or get_group('Sales Accounts', mode='summary').",
    inputSchema: {
      json: {
        type: "object",
        properties: {
          voucher_type: { type: "string", description: "Tally's exact type name, e.g. 'Sales', 'Purchase'. Omit for all accounting vouchers." },
          group_by: { type: "string", enum: ["none", "party", "state", "type", "week", "month", "quarter", "year"] },
          party_name: { type: "string" },
          state_name: { type: "string" },
          mode: { type: "string", enum: ["aggregate", "list", "detail", "cost_centre", "types"] },
          ref: { type: "string", description: "Invoice/voucher number for a single-document lookup." },
          text: { type: "string", description: "Search the document stream for any identifier or phrase (see description). Returns matched_on explaining the hit." },
          min_amount: { type: "number", description: "Only vouchers whose total value is ≥ this." },
          max_amount: { type: "number", description: "Only vouchers whose total value is ≤ this." },
          limit: { type: "integer" },
          offset: { type: "integer" },
          from_date: DATE,
          to_date: DATE,
        },
        required: ["mode"],
      },
    },
  },
  {
    name: "get_stock",
    description:
      "Inventory — the closing-stock value Tally's BS/P&L use (not the stale Stock-in-Hand ledger), plus item-level analysis. Every mode except 'value' returns ONE ROW PER ITEM (or per party/stock group) NAMING it, so this is the tool for any 'which items…' question.\n" +
      "• mode='value' (default) → the single company-wide closing_stock (always ≥ 0); `source` names which of the 5 valuation tiers produced it. This is the figure for BS/COGS/gross-profit.\n" +
      "• mode='top_sold' → best-selling items in from_date..to_date, ranked by sales VALUE, with item, qty_sold, value_sold and avg_rate. 'Top 10 items sold' is limit=10 here.\n" +
      "• mode='top_purchased' → the same on the purchase side (qty_purchased, value_purchased).\n" +
      "• mode='dead' → items still on hand that have NOT sold in `days` (default 180), with last_sold and days_since_sold.\n" +
      "• mode='list' → browse items with closing_qty + closing_value; mode='negative' → only items whose on-hand qty is NEGATIVE (a data/stock audit).\n" +
      "• mode='price' → selling-price stats for the item(s) matching `item`: standard/avg/last/min/max rate, master MRP, units sold.\n" +
      "• mode='count' → how many stock items the master holds.\n" +
      "• DIMENSIONS on the ranking modes: group_by='party' ranks WHO bought/sold (top_sold/top_purchased), group_by='group' ranks by stock category; party_name restricts to one party's lines; stock_group restricts to one category.\n" +
      "⚠️ 'value' is the only mode that answers a valuation question — do not sum item rows from 'list' to get closing stock.",
    inputSchema: {
      json: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["value", "count", "list", "negative", "dead", "top_sold", "top_purchased", "price"] },
          item: { type: "string", description: "Optional: restrict to a stock item (substring match)." },
          party_name: { type: "string", description: "Optional: only lines traded with this party (top_sold / top_purchased / price)." },
          stock_group: { type: "string", description: "Optional: restrict to one stock group / category." },
          group_by: { type: "string", enum: ["item", "party", "group"], description: "What a ranking row represents — default 'item'. 'party' = who bought/sold, 'group' = which category." },
          days: { type: "integer", description: "mode='dead': not sold in at least this many days (default 180)." },
          limit: { type: "integer", description: "Top-N (default 10)." },
          from_date: DATE,
          to_date: DATE,
        },
        required: [],
      },
    },
  },
];

export const CORE_TOOL_NAMES = CORE_TOOL_SPECS.map((t) => t.name);
