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
      "Never hand-add the detail rows — use mode='summary', compute_metric, or get_nature for a total.",
    inputSchema: {
      json: {
        type: "object",
        properties: {
          group_name: { type: "string", description: "Group to expand, e.g. 'Sundry Debtors', 'Current Liabilities'." },
          party_name: { type: "string", description: "Optional: restrict to one party (substring match)." },
          min_amount: { type: "number", description: "Optional: only parties with |closing| ≥ this." },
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
      "A single account, multi-mode — the DRILL-DOWN primitive. USE FOR: account statement (mode='transactions'), a party's open bills (mode='billwise', only_open=true), a ledger's closing balance (mode='summary'), master/KYC (mode='master'), paginated browse (mode='list'). total_count drives pagination via limit/offset.",
    inputSchema: {
      json: {
        type: "object",
        properties: {
          ledger_name: { type: "string" },
          group: { type: "string", description: "Optional group filter for mode='list'." },
          mode: { type: "string", enum: ["summary", "transactions", "billwise", "master", "list"] },
          only_open: { type: "boolean", description: "billwise: only unsettled bills (default true)." },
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
      "The transaction/document stream. USE FOR: sales/purchase REGISTERS, day book, monthly/quarterly TRENDS (group_by), GST on sales (mode='aggregate' → gst_amount, which is header cgst+sgst+igst), invoice lookup (ref), cost-centre splits (mode='cost_centre').\n" +
      "• group_by ∈ none|party|state|type|month|quarter|year — trends & breakdowns.\n" +
      "• Omit voucher_type for all ACCOUNTING vouchers (Orders/Notes excluded, no double-count).\n" +
      "⚠️ total_value is TRANSACTION value, NOT P&L revenue — for revenue use compute_metric('net_sales') or get_group('Sales Accounts', mode='summary').",
    inputSchema: {
      json: {
        type: "object",
        properties: {
          voucher_type: { type: "string", description: "e.g. 'Sales', 'Purchase'. Omit for all accounting vouchers." },
          group_by: { type: "string", enum: ["none", "party", "state", "type", "month", "quarter", "year"] },
          party_name: { type: "string" },
          state_name: { type: "string" },
          mode: { type: "string", enum: ["aggregate", "list", "detail", "cost_centre"] },
          ref: { type: "string", description: "Invoice/voucher number for a single-document lookup." },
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
      "Inventory-computed closing stock — the value Tally's BS/P&L use (not the stale Stock-in-Hand ledger). USE FOR: closing stock, item valuation, COGS/gross-profit stock terms. mode='value' (default) returns closing_stock (always ≥ 0); item/mode support item-level valuation and dead/top-sold/price analysis. Read closing_stock; source names which valuation tier was used.",
    inputSchema: {
      json: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["value", "count", "dead", "top_sold", "price"] },
          item: { type: "string", description: "Optional: restrict to a stock item." },
          limit: { type: "integer" },
          from_date: DATE,
          to_date: DATE,
        },
        required: [],
      },
    },
  },
];

export const CORE_TOOL_NAMES = CORE_TOOL_SPECS.map((t) => t.name);
