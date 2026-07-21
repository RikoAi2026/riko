/* AUTO-GENERATED — do not edit by hand.
 * Source: Riko Dev ai_tool_definitions WHERE is_manual_written = true AND is_active = true,
 * joined to each function's richest overload in pg_proc. Regenerate with
 * riko-aws-migration/aws-backend/gen-chat-tools.mjs (run through the dev-RDS SSH tunnel).
 * 123 tools.
 */
export interface ToolParamProp {
  type?: string;
  format?: string;
  enum?: string[];
  description?: string;
  default?: unknown;
  /** tolerate any other JSON-Schema keyword (minimum, items, …) */
  [k: string]: unknown;
}

export interface ToolParamSchema {
  type?: string;
  required?: string[];
  additionalProperties?: boolean;
  properties?: Record<string, ToolParamProp>;
  /** tolerate any other JSON-Schema keyword */
  [k: string]: unknown;
}

export interface ManualChatTool {
  /** chat tool name the planner selects */
  tool: string;
  /** Postgres function invoked via /api/riko/rpc/<fn> */
  fn: string;
  /** routing description shown to the LLM planner */
  description: string;
  /** real IN-arg names of the richest overload (generic arg builder maps onto these) */
  inArgs: string[];
  /** the original agent's JSON Schema for this tool's params — drives the
   *  schema-aware LLM planner so it can fill any param the function supports */
  inputSchema: ToolParamSchema;
  /** optional execution hints from ai_tool_definitions */
  executionNotes?: string | null;
  /** ai_tool_definitions.version — set only for a preferred successor (v2+). The
   *  riko-brain planner orders these first and tags them "[preferred]" so the LLM
   *  picks the newer tool when several cover the same aspect. Absent ⇒ legacy v1. */
  version?: number;
}

export const MANUAL_CHAT_TOOLS: ManualChatTool[] = [
  {
    "tool": "admin_user_purchased_credits",
    "fn": "admin_user_purchased_credits",
    "description": "Admin: total credits a user has ever purchased (sum of credit_transactions.amount where type=purchase), by user_id.",
    "inArgs": [
      "_user_id"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "_user_id"
      ],
      "properties": {
        "_user_id": {
          "type": "string",
          "description": "user uuid"
        }
      }
    },
    "executionNotes": "Admin-only, SECURITY DEFINER, returns scalar numeric."
  },
  {
    "tool": "get_average_customer_value",
    "fn": "get_average_customer_value",
    "description": "Average customer value — used by sales.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_bank_balance_summary",
    "fn": "get_bank_balance_summary",
    "description": "Returns every bank ledger (primary_group or ledger_group contains 'bank') with opening balance, total debit, total credit and computed closing balance (opening + debit − credit) plus a TOTAL row aggregating all bank ledgers. Use for any \"available bank balance\", \"cash in bank\", \"bank position\", or…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Optional. For current FY pass Indian FY end (Mar 31)."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Optional. Defaults to all-time. For current FY pass Indian FY start (Apr 1)."
        }
      }
    },
    "executionNotes": "Supported queries: \"What is the available balance in my bank?\", \"Show bank balances\", \"How much cash do we have across bank accounts?\", \"Bank balance as of <date>\", \"Bank-wise breakdown for FY 2025-26\". Returns rows with is_total=false per ledger plus one row where is_total=true and ledger_name='TOTAL'."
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
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "bank_account_name",
        "start_date",
        "end_date"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Period end date in YYYY-MM-DD."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Period start date in YYYY-MM-DD."
        },
        "bank_account_name": {
          "type": "string",
          "description": "Exact bank ledger name as it appears in Tally, e.g. HSBC BANK-OPERTAIONAL A/C 02. Matched case-insensitively via ILIKE."
        }
      }
    },
    "executionNotes": "p_company_id is injected from chat context (not user input). Output columns: group_id (1=Opening Balance, 2=Voucher row, 3=Current Totals, 4=Closing Balance), entry_date, particulars (label or comma-separated contra ledger names), vch_type, vch_no, debit, credit. Debit/credit are NULL on rows where they do not apply. Rows are pre-ordered by group_id then entry_date."
  },
  {
    "tool": "get_bank_ledgers",
    "fn": "get_bank_ledgers",
    "description": "Bank ledgers — used by settings.",
    "inArgs": [
      "p_company_id",
      "p_primary_group"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "query_bank_statement_ledger",
    "fn": "get_bank_statement_ledger",
    "description": "Generates an itemized chronological list of bank transactions (deposits/withdrawals) within a given date range for a specific company. Extracts details from Bank Accounts and Bank OD groups, showing contra parties, vouchers, narration, and localized debit/credit movements.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id",
        "start_date",
        "end_date"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "End date for the statement window (YYYY-MM-DD)."
        },
        "company_id": {
          "type": "integer",
          "description": "The unique system identifier for the company."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Start date for the statement window (YYYY-MM-DD)."
        }
      }
    },
    "executionNotes": "Call get_bank_statement_ledger(p_company_id, p_start_date, p_end_date). Uses an internal recursive CTE to crawl nested tree hierarchies beneath Bank Accounts/OD groups. Data values are pre-rounded to two decimal points and grouped sequentially by asset account name."
  },
  {
    "tool": "get_billwise_receivables",
    "fn": "get_billwise_receivables",
    "description": "Billwise receivables — used by chat.",
    "inArgs": [
      "p_company_id",
      "p_only_open"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "query_payables_calculated",
    "fn": "get_calculated_group_ledgers_signed",
    "description": "Returns per-party payables (Sundry Creditors with Cr balance, shown as negative calculated_balance). Headline total_balance is the absolute sum of only the negative balances; positive balances (supplier advances) are listed but excluded from the total. Use for: total payables, whom do I owe, top cr…",
    "inArgs": [
      "p_company_id",
      "p_group",
      "p_balance_side"
    ],
    "inputSchema": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    },
    "executionNotes": "Calls get_calculated_group_ledgers(p_company_id, p_group=Sundry Creditors). Filter calculated_balance < 0 for payables. Sum ABS(calculated_balance) of negative rows for total payables. Sort asc by calculated_balance (most negative first) for top creditors. Sample queries: What are my total payables?, Top 5 suppliers I owe, Show me outstanding payables."
  },
  {
    "tool": "query_receivables_calculated",
    "fn": "get_calculated_group_ledgers_signed",
    "description": "Returns per-party receivables (Sundry Debtors with Dr balance). Headline total_balance sums only positive balances; negative balances (customer advances) are listed but excluded from the total. Use for: total receivables, who owes me, top debtors, outstanding from customers.",
    "inArgs": [
      "p_company_id",
      "p_group",
      "p_balance_side"
    ],
    "inputSchema": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    },
    "executionNotes": "Calls get_calculated_group_ledgers(p_company_id, p_group=Sundry Debtors). Filter calculated_balance > 0 for receivables. Sum positive calculated_balance for total receivables. Sort desc by calculated_balance for top debtors. Sample queries: What are my total receivables?, Top 5 customers who owe me, Show me outstanding receivables."
  },
  {
    "tool": "get_cash_bank_breakdown",
    "fn": "get_cash_bank_breakdown",
    "description": "Cash bank breakdown — used by chat, dashboard, today, work.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_cash_flow_summary",
    "fn": "get_cash_flow_summary",
    "description": "Cash flow summary — used by chat, today, work.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "query_closing_stock_value",
    "fn": "get_closing_stock_value",
    "description": "Closing stock value as of a user-supplied date, calculated only from stock-in-hand voucher postings. Use for \"closing stock value as of 31-Mar-2025\" or \"inventory value as of date\". Pass as_of_date as normalized YYYY-MM-DD; if omitted, defaults to today.",
    "inArgs": [
      "p_company_id",
      "p_as_of_date"
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "as_of_date": {
          "type": "string",
          "format": "date",
          "description": "As-of date YYYY-MM-DD."
        }
      }
    },
    "executionNotes": "Call get_closing_stock_value(p_company_id, p_as_of_date). Render closing_stock_value exactly from the tool. It is based on voucher_accounting_allocations for product postings and voucher_ledger_entries for service/voucher-level postings; do not substitute item or ledger master closing values."
  },
  {
    "tool": "get_company_ledgers",
    "fn": "get_company_ledgers",
    "description": "Company ledgers — used by reports.",
    "inArgs": [
      "p_company_id",
      "p_search",
      "p_limit",
      "p_offset"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_company_profile",
    "fn": "get_company_profile",
    "description": "Fetch the company's own profile / letterhead by company_id — legal name, full address, city, state, pincode, country, phone, email, GSTIN, PAN, website and logo URL. Use to populate the seller/company block of an invoice (company GSTIN, address, state code, PAN). Company-scoped; takes no other argu…",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {
      "type": "object",
      "required": [],
      "properties": {}
    },
    "executionNotes": null
  },
  {
    "tool": "get_comprehensive_cash_flow",
    "fn": "get_comprehensive_cash_flow",
    "description": "Comprehensive cash flow — used by chat, dashboard.",
    "inArgs": [
      "p_company_id",
      "start_date",
      "end_date",
      "p_period"
    ],
    "inputSchema": {},
    "executionNotes": null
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
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "party_name",
        "start_date",
        "end_date"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Inclusive end date (YYYY-MM-DD), e.g. '2025-03-31' for FY 2024-25"
        },
        "party_name": {
          "type": "string",
          "description": "Party name (substring, case-insensitive), e.g. 'Amazon'"
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Inclusive start date (YYYY-MM-DD), e.g. '2024-04-01' for FY 2024-25"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "query_total_credit_notes",
    "fn": "get_credit_note_total",
    "description": "Returns a SINGLE number: total credit note amount in a date range. Credit notes represent sales returns or customer credits issued. Use for: \"sales returns\", \"credit notes issued\", \"customer credits\", \"returns from customers\". FIDELITY: Render the returned scalar EXACTLY as provided. Do NOT back-ca…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string",
          "format": "date"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_customer_sales_metrics",
    "fn": "get_customer_sales_metrics",
    "description": "Customer sales metrics — used by sales.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_limit"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_daily_sales_total",
    "fn": "get_daily_sales_total",
    "description": "Daily sales total — used by daybook.",
    "inArgs": [
      "p_company_id",
      "p_date"
    ],
    "inputSchema": {},
    "executionNotes": null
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
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "start_date",
        "end_date"
      ],
      "properties": {
        "limit": {
          "type": "integer",
          "description": "Maximum rows to return, default 200"
        },
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "End date inclusive, YYYY-MM-DD"
        },
        "party_name": {
          "type": "string",
          "description": "Optional particulars/ledger name contains filter"
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Start date inclusive, YYYY-MM-DD"
        },
        "voucher_type": {
          "type": "string",
          "description": "Optional voucher type filter, e.g. Sales, Purchase, Receipt, Payment, Journal"
        }
      }
    },
    "executionNotes": "Call get_day_book(p_company_id, p_start_date, p_end_date, p_voucher_type, p_party_name, p_limit). For Day Book responses, render every returned row when match_count is <= 100. Use party_name as the Particulars column. Do not invent missing rows."
  },
  {
    "tool": "query_total_debit_notes",
    "fn": "get_debit_note_total",
    "description": "Returns a SINGLE number: total debit note amount in a date range. Debit notes represent purchase returns or debits raised on vendors. Use for: \"purchase returns\", \"debit notes raised\", \"vendor debits\", \"returns to suppliers\". FIDELITY: Render the returned scalar EXACTLY as provided. Do NOT back-cal…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string",
          "format": "date"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "query_total_delivery_notes",
    "fn": "get_delivery_note_total",
    "description": "Returns a SINGLE number: total delivery note amount in a date range (goods dispatched to customers, not necessarily invoiced yet). Use for: \"goods dispatched\", \"delivery notes\", \"dispatch value\", \"DC value\". Do NOT confuse with sales invoices — delivery notes track physical movement, not billing. F…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string",
          "format": "date"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "query_distinct_voucher_types",
    "fn": "get_distinct_voucher_types",
    "description": "Returns the list of distinct voucher_type_name values present in this company's Tally data. Use as a DISCOVERY/HELPER tool BEFORE asking the user which voucher type they mean, or before filtering another query by voucher type. Use for: \"what voucher types do we use\", \"list voucher types\". Do NOT us…",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "company_id": {
          "type": "number"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_drill_cash_bank_accounts",
    "fn": "get_drill_cash_bank_accounts",
    "description": "Drill cash bank accounts — used by dashboard.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_drill_ledger_transactions",
    "fn": "get_drill_ledger_transactions",
    "description": "Drill ledger transactions — used by dashboard.",
    "inArgs": [
      "p_company_id",
      "p_ledger_name",
      "p_start_date",
      "p_end_date",
      "p_limit",
      "p_offset"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_drill_purchase_total",
    "fn": "get_drill_purchase_total",
    "description": "Drill purchase total — used by dashboard.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_drill_vouchers_by_type",
    "fn": "get_drill_vouchers_by_type",
    "description": "Drill vouchers by type — used by dashboard, daybook.",
    "inArgs": [
      "p_company_id",
      "p_voucher_type",
      "p_start_date",
      "p_end_date",
      "p_search",
      "p_limit",
      "p_offset"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "query_expense_breakdown",
    "fn": "get_expense_breakdown_by_ledger",
    "description": "Output JSON leads with summary.total_expense as the FIRST field — ALWAYS render it as the headline \"Total Expenses\" before the breakdown table. Returns expense data for the company/period as a single JSON object with: total_expense (overall total for the period across Direct + Indirect Expense ledg…",
    "inArgs": [
      "p_company_id",
      "start_date",
      "end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "end_date": {
          "type": "string"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string"
        },
        "expense_type": {
          "enum": [
            "all",
            "direct",
            "indirect"
          ],
          "type": "string"
        }
      }
    },
    "executionNotes": "Calls RPC get_expense_breakdown_by_ledger. Response shape: { summary: { total_expense, direct_expense, indirect_expense, ledger_count, ... }, breakdown: [...] } — total leads."
  },
  {
    "tool": "query_expenses",
    "fn": "get_expenses_by_date_range",
    "description": "Returns a QUICK 2-row expense summary split into Direct Expenses and Indirect Expenses totals. Use for: \"total expenses\", \"expense summary\", \"direct vs indirect expenses\" when the user only wants the headline numbers and is OK with a fast approximate answer. WARNING: may undercount expenses booked…",
    "inArgs": [
      "start_date",
      "end_date",
      "p_company_id"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "end_date": {
          "type": "string"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string"
        }
      }
    },
    "executionNotes": "Calls RPC get_expenses_by_date_range"
  },
  {
    "tool": "get_financial_snapshot_lines",
    "fn": "get_financial_snapshot_lines",
    "description": "Financial snapshot lines — used by reports.",
    "inArgs": [
      "p_company_id",
      "p_report_type",
      "p_period_key"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_financial_snapshots",
    "fn": "get_financial_snapshots",
    "description": "Financial snapshots — used by reports.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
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
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "limit": {
          "type": "integer",
          "description": "Maximum rows to return. Default 100."
        },
        "item_name": {
          "type": "string",
          "description": "Optional stock item name contains filter."
        },
        "as_of_date": {
          "type": "string",
          "format": "date",
          "description": "As-of date YYYY-MM-DD."
        },
        "godown_name": {
          "type": "string",
          "description": "Optional godown name contains filter."
        }
      }
    },
    "executionNotes": "Call get_godown_stock_balances(p_company_id, p_as_of_date, p_godown_name, p_item_name, p_limit). Quantity is net inventory movement up to as_of_date grouped by godown and item. Do not use stock_items closing fields."
  },
  {
    "tool": "get_group",
    "fn": "get_group",
    "description": "Per-party balances in one group (subtree resolved) + bill ageing. mode=detail lists parties; summary=one total.",
    "inArgs": [
      "p_company_id",
      "p_group_name",
      "p_from_date",
      "p_to_date",
      "p_party_name",
      "p_min_amount",
      "p_as_of",
      "p_limit",
      "p_mode",
      "p_max_amount",
      "p_min_days_overdue"
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "mode": {
          "enum": [
            "summary",
            "detail"
          ],
          "type": "string",
          "description": "detail=one row per party (use to LIST parties) | summary=single TOTAL (default)."
        },
        "as_of": {
          "type": "string",
          "description": "Ageing ref YYYY-MM-DD. Default today."
        },
        "limit": {
          "type": "integer",
          "description": "Max rows (detail), by |closing| desc."
        },
        "to_date": {
          "type": "string",
          "description": "Closing as-of YYYY-MM-DD. Default today."
        },
        "from_date": {
          "type": "string",
          "description": "Start YYYY-MM-DD. Default 1900-01-01."
        },
        "group_name": {
          "type": "string",
          "description": "Group name (primary/custom/nested; subtree resolved). Default 'Sundry Debtors'."
        },
        "max_amount": {
          "type": "number",
          "description": "Max |closing|."
        },
        "min_amount": {
          "type": "number",
          "description": "Min |closing|."
        },
        "party_name": {
          "type": "string",
          "description": "Fuzzy party-name filter."
        },
        "min_days_overdue": {
          "type": "integer",
          "description": "Only parties whose oldest open bill is overdue >= N days."
        }
      }
    },
    "executionNotes": "To list parties use mode=detail (summary=one TOTAL row). Debtors show Dr only, Creditors Cr only; opposite-sign in TOTAL label. One party's true balance: get_ledger.",
    "version": 6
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
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Period end YYYY-MM-DD. For Indian FY 2024-25 use 2025-03-31."
        },
        "party_name": {
          "type": "string",
          "description": "Optional vendor or customer name (partial match)."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Period start YYYY-MM-DD. For Indian FY 2024-25 use 2024-04-01."
        },
        "voucher_type": {
          "type": "string",
          "description": "Optional voucher type filter, e.g. Sales, Purchase, Credit Note."
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_gstr1_outward_detail",
    "fn": "get_gstr1_outward_detail",
    "description": "Gstr1 outward detail — used by gst.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_gstr2b_books_detail",
    "fn": "get_gstr2b_books_detail",
    "description": "Gstr2b books detail — used by gst.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_inventory_forecasting_data",
    "fn": "get_inventory_forecasting_data",
    "description": "Inventory forecasting data — used by chat, inventory.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_invoice_details_by_party",
    "fn": "get_invoice_details_by_party",
    "description": "Use when the user asks for the details/breakdown/line items of a specific invoice for a specific party, e.g. \"details of invoice number 2 for Aabha Singh\", \"show invoice 1023 of ACME Ltd\", \"line items for bill number X from party Y\". Returns invoice metadata (date, number, voucher type, party, GSTI…",
    "inArgs": [
      "p_company_id",
      "p_invoice_number",
      "p_party_name"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "invoice_number",
        "party_name"
      ],
      "properties": {
        "party_name": {
          "type": "string",
          "description": "Exact party (customer/supplier) name as recorded in Tally, e.g. 'Aabha Singh'"
        },
        "invoice_number": {
          "type": "string",
          "description": "Exact invoice/voucher number, e.g. '2' or 'INV-1023'"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_item_monthly_movement",
    "fn": "get_item_monthly_movement",
    "description": "Item monthly movement — used by inventory.",
    "inArgs": [
      "p_company_id",
      "p_item_tally_id",
      "p_months"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_item_overview",
    "fn": "get_item_overview",
    "description": "Item overview — used by inventory.",
    "inArgs": [
      "p_company_id",
      "p_item_tally_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_item_top_parties",
    "fn": "get_item_top_parties",
    "description": "Item top parties — used by inventory.",
    "inArgs": [
      "p_company_id",
      "p_item_tally_id",
      "p_limit"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_item_transactions",
    "fn": "get_item_transactions",
    "description": "Item transactions — used by inventory.",
    "inArgs": [
      "p_item_tally_id",
      "p_company_id",
      "p_limit"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_journal_vouchers_by_date_range",
    "fn": "get_journal_vouchers_by_date_range",
    "description": "Use when the user asks for journal vouchers within a date range, e.g. 'show all journal vouchers between 1-Apr-2025 and 30-Apr-2025', 'list journal entries for April 2025', 'journals from 2025-04-01 to 2025-04-30'. Returns one row per ledger-entry line of every Journal voucher in the range: voucher…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "start_date",
        "end_date"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Inclusive end date (YYYY-MM-DD), e.g. '2025-04-30'"
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Inclusive start date (YYYY-MM-DD), e.g. '2025-04-01'"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_last_sync_time",
    "fn": "get_last_sync_time",
    "description": "Last sync time — used by shared.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_ledger",
    "fn": "get_ledger",
    "description": "One account (fuzzy->one ledger): statement, summary, bills, or master.",
    "inArgs": [
      "p_company_id",
      "p_ledger_name",
      "p_group",
      "p_from_date",
      "p_to_date",
      "p_as_of",
      "p_mode",
      "p_only_open",
      "p_limit",
      "p_ledger_id",
      "p_offset",
      "p_text"
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "mode": {
          "enum": [
            "summary",
            "transactions",
            "billwise",
            "master",
            "list"
          ],
          "type": "string",
          "description": "summary=opening/closing+movement | transactions=statement+running bal | billwise=per-bill outstanding+overdue | master=ledger master | list=paginated browse. Default summary."
        },
        "text": {
          "type": "string",
          "description": "transactions: keep rows whose narration/reference contains this."
        },
        "as_of": {
          "type": "string",
          "description": "Ageing ref (billwise) YYYY-MM-DD. Default today."
        },
        "group": {
          "type": "string",
          "description": "Restrict to this group."
        },
        "limit": {
          "type": "integer",
          "description": "Max rows / page size."
        },
        "offset": {
          "type": "integer",
          "description": "Pagination offset. Default 0."
        },
        "to_date": {
          "type": "string",
          "description": "End YYYY-MM-DD. Default today."
        },
        "from_date": {
          "type": "string",
          "description": "Start YYYY-MM-DD. Default 1900-01-01."
        },
        "ledger_id": {
          "type": "integer",
          "description": "Exact tally_id; overrides name. Prefer when known."
        },
        "only_open": {
          "type": "boolean",
          "description": "billwise: open bills only. Default true."
        },
        "ledger_name": {
          "type": "string",
          "description": "Fuzzy ledger name; resolves to best match (see detail.other_matches for ties)."
        }
      }
    },
    "executionNotes": "Fuzzy name resolves to ONE ledger; detail.other_matches>0 = ambiguous, disambiguate. Prefer ledger_id.",
    "version": 6
  },
  {
    "tool": "query_ledger_details",
    "fn": "get_ledger_details",
    "description": "Fetch ledger account details, overdue amounts, and closing balances for a specific company. Use this when the user asks about specific accounts, customer/vendor balances, or account group details (e.g., looking up \"Dhanuka\" balances).",
    "inArgs": [
      "p_company_id",
      "p_search_term"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "company_id": {
          "type": "integer",
          "description": "The unique identifier for the company."
        },
        "search_term": {
          "type": "string",
          "description": "Optional partial or fuzzy name filter for the ledger (e.g., Dhanuka)."
        }
      }
    },
    "executionNotes": "Call get_ledger_details(p_company_id, p_search_term). If the user provides a partial ledger name, pass it to p_search_term. The outputs are pre-rounded to two decimal places. Balance Type will return Dr or Cr."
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
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "ledger_name"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Optional period end (YYYY-MM-DD)."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Optional period start (YYYY-MM-DD)."
        },
        "ledger_name": {
          "type": "string",
          "description": "Ledger/party name from the user prompt. Fuzzy match; similar ledgers are returned separately."
        }
      }
    },
    "executionNotes": "Calls get_ledger_report(p_company_id, p_ledger_name, start_date, end_date). For collection questions, read amount_collected exactly. For payment questions, read amount_paid exactly. Do not use ledger or ledger_groups closing-balance fields. If multiple ledgers match, present them separately and do not sum unless the user explicitly asks to combine."
  },
  {
    "tool": "get_ledger_transactions",
    "fn": "get_ledger_transactions",
    "description": "Ledger transactions — used by reports.",
    "inArgs": [
      "p_company_id",
      "p_ledger_tally_id",
      "p_from",
      "p_to"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_monthly_profit_breakdown",
    "fn": "get_monthly_profit_breakdown",
    "description": "Monthly profit breakdown — used by dashboard.",
    "inArgs": [
      "p_year",
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_monthly_revenue_breakdown",
    "fn": "get_monthly_revenue_breakdown",
    "description": "Monthly revenue breakdown — used by sales.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_monthly_sales_breakdown",
    "fn": "get_monthly_sales_breakdown",
    "description": "Monthly sales breakdown — used by chat, sales, work.",
    "inArgs": [
      "p_start_date",
      "p_end_date",
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_monthly_sales_data",
    "fn": "get_monthly_sales_data",
    "description": "Monthly sales data — used by dashboard, daybook, gst, inventory, outstanding, reports, sales, today, work.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "query_monthly_sales_trend",
    "fn": "get_monthly_sales_trend",
    "description": "Fetch a month-by-month sales summary and growth metric breakdown for a specific date range. Evaluates core revenue streams, historical adjustments, and calculates Month-over-Month percentage shifts.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id",
        "start_date",
        "end_date"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "End date for the chronological growth analysis (YYYY-MM-DD)."
        },
        "company_id": {
          "type": "integer",
          "description": "The unique system identifier for the company."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Start date for the chronological growth analysis (YYYY-MM-DD)."
        }
      }
    },
    "executionNotes": "Call get_monthly_sales_trend(p_company_id, p_start_date, p_end_date). Evaluates standard Sales vouchers while filtering out cancelled, deleted, or optional types. Utilizes window aggregation variables to determine comparative periods. Shift values return clean numeric percentages pre-rounded to 2 decimal places."
  },
  {
    "tool": "get_monthly_sales_trend_fy",
    "fn": "get_monthly_sales_trend_fy",
    "description": "Monthly sales trend for a financial year. Returns month name, year, total sales amount and invoice count per month for Sales vouchers within [start_date, end_date]. Use for queries like \"Monthly sales trend for FY 2024-25\" (pass start_date=2024-04-01, end_date=2025-03-31).",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "start_date",
        "end_date"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Financial year end date, e.g. 2025-03-31"
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Financial year start date, e.g. 2024-04-01"
        }
      }
    },
    "executionNotes": "company_id is injected by the chat runtime from the active company context. Dates must be explicit FY bounds (Apr 1 to Mar 31 for Indian FY)."
  },
  {
    "tool": "get_nature",
    "fn": "get_nature",
    "description": "Trial balance / P&L / Balance-Sheet engine: ledger balances rolled by nature at a chosen grain.",
    "inArgs": [
      "p_company_id",
      "p_from_date",
      "p_to_date",
      "p_nature",
      "p_grain",
      "p_mode"
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "mode": {
          "enum": [
            "balances",
            "tree"
          ],
          "type": "string",
          "description": "balances (default) | tree = group hierarchy."
        },
        "grain": {
          "enum": [
            "ledger",
            "primary_group",
            "nature",
            "bs_side"
          ],
          "type": "string",
          "description": "bs_side=Balance-Sheet totals that tie to Tally (sign-placed, stock-swapped, P&L folded). Default primary_group."
        },
        "nature": {
          "type": "string",
          "description": "A nature (Assets|Liabilities|Income|Expenses) or a group name; in bs_side the side (Assets|Liabilities). Null=all."
        },
        "to_date": {
          "type": "string",
          "description": "End / as-of YYYY-MM-DD. Default today."
        },
        "from_date": {
          "type": "string",
          "description": "Start YYYY-MM-DD. Default 1900-01-01; keep for point-in-time balances."
        }
      }
    },
    "executionNotes": "BS totals: grain=bs_side. Single party: use get_ledger. Income & Liabilities return negative closing; negate for magnitude."
  },
  {
    "tool": "get_ocr_drafts",
    "fn": "get_ocr_drafts",
    "description": "Ocr drafts — used by entries.",
    "inArgs": [
      "p_company_id",
      "p_conversation_id",
      "p_limit",
      "p_offset"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_order_gross_profit",
    "fn": "get_order_gross_profit",
    "description": "Order gross profit — used by sales.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_limit"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_party_average_payment_days",
    "fn": "get_party_average_payment_days",
    "description": "Party average payment days — used by outstanding.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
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
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id",
        "search_term",
        "start_date",
        "end_date"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "End date for the lookup window (YYYY-MM-DD)."
        },
        "company_id": {
          "type": "integer",
          "description": "The unique system identifier for the company."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Start date for the lookup window (YYYY-MM-DD)."
        },
        "search_term": {
          "type": "string",
          "description": "The customer or ledger name keyword to check collections for (e.g., Buy More)."
        }
      }
    },
    "executionNotes": "Call get_party_collections(p_company_id, p_search_term, p_start_date, p_end_date). Evaluates Receipts and Journal adjustments specifically tracking the credit leg of ledger movements. Excludes cancelled and deleted rows. Amounts are pre-rounded to 2 decimal places."
  },
  {
    "tool": "get_party_contacts",
    "fn": "get_party_contacts",
    "description": "Party contacts — used by outstanding.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_party_reminder_settings",
    "fn": "get_party_reminder_settings",
    "description": "Party reminder settings — used by outstanding.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_party_sales_by_month",
    "fn": "get_party_sales_by_month",
    "description": "Party sales by month — used by outstanding.",
    "inArgs": [
      "p_company_id",
      "p_party_name",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_party_wise_sales",
    "fn": "get_party_wise_sales",
    "description": "Party wise sales — used by sales.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_party_wise_sales_paginated",
    "fn": "get_party_wise_sales_paginated",
    "description": "Party wise sales paginated — used by chat, sales.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_search",
      "p_limit",
      "p_offset"
    ],
    "inputSchema": {},
    "executionNotes": null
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
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "limit": {
          "type": "integer",
          "description": "Maximum total rows (party + item rows) to return. Default 500."
        },
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Period end YYYY-MM-DD. For FY 2024-25 use 2025-03-31."
        },
        "item_name": {
          "type": "string",
          "description": "Optional fuzzy stock item name filter."
        },
        "party_name": {
          "type": "string",
          "description": "Optional fuzzy party/customer name filter. Omit to report all parties. If multiple ledgers match (e.g. Amazon and Amazon - Debtors) they are shown separately, never summed."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Period start YYYY-MM-DD. For FY 2024-25 use 2024-04-01."
        },
        "exclude_returns": {
          "type": "boolean",
          "description": "If true, excludes Credit Notes (sales returns) so quantities reflect gross sales. Default false (net of returns)."
        },
        "items_per_party": {
          "type": "integer",
          "description": "Optional cap on number of stock items returned per party (top items by sales value). Omit to return all items per party."
        }
      }
    },
    "executionNotes": "Call get_party_wise_sold_stock(p_company_id, p_start_date, p_end_date, p_party_name, p_item_name, p_limit, p_exclude_returns, p_items_per_party). Rows are grouped per party ledger then per stock item. party_rank ranks parties by total sales_value; item_rank_in_party ranks items within each party. quantity_sold and sales_value come from voucher_inventory_entries / voucher_batch_allocations / voucher_accounting_allocations; credit notes net out as returns unless p_exclude_returns=true. Never sum multiple party ledgers together; render each party as its own section using party_name. Do not use stock_items.closing_balance, stock_items.closing_rate, or ledger.closing_balance. Hide technical columns (company_id, tally_id, calculation_basis) from customer output. If no period is supplied, the RPC defaults to current FY-to-date; mention period_start/period_end. Journal vouchers carrying stock in Tally may lack item-level rows in Supabase, so quantities can be short vs Tally; flag this as a sync-data limitation, not a query error."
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
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "start_date",
        "end_date"
      ],
      "properties": {
        "limit": {
          "type": "integer",
          "description": "Maximum rows to return. Default 500."
        },
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Period end YYYY-MM-DD. Required."
        },
        "item_name": {
          "type": "string",
          "description": "Optional fuzzy stock item filter, e.g. niacinamide 15ml."
        },
        "party_name": {
          "type": "string",
          "description": "Optional fuzzy party/customer filter. Similar ledgers are returned separately, not grouped."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Period start YYYY-MM-DD. Required."
        },
        "godown_name": {
          "type": "string",
          "description": "Optional godown filter."
        },
        "stock_group": {
          "type": "string",
          "description": "Optional stock group/category filter."
        },
        "exclude_returns": {
          "type": "boolean",
          "description": "If true, excludes Credit Notes so quantity_sold and sales_value show gross sales. Defaults to false for net sales."
        }
      }
    },
    "executionNotes": "Call get_party_wise_sold_stock_items(p_company_id, p_start_date, p_end_date, p_party_name, p_item_name, p_stock_group, p_godown_name, p_exclude_returns, p_limit). Use for prompts like \"party wise sold stock item and quantity\", \"items sold by party\", \"customer wise sold products\", or \"stock sold to parties\" over a date range. The RPC returns separate party_name rows; do not merge similar ledgers. It nets Credit Notes by default unless exclude_returns=true. Quantities come from voucher_inventory_entries and voucher_batch_allocations. Sales values come from voucher_accounting_allocations. Do not use ledger or stock item closing balance/rate columns."
  },
  {
    "tool": "get_payables_from_ledger",
    "fn": "get_payables_from_ledger",
    "description": "Payables from ledger — used by chat, dashboard, outstanding, today, work.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "query_total_payments",
    "fn": "get_payment_total",
    "description": "Returns a SINGLE number: total payment voucher amount (cash/bank outflows to vendors/parties) in a date range. Use for: \"payments made\", \"cash outflow\", \"money paid out\", \"how much have we paid vendors\". This is actual money paid — NOT purchase invoice value (use query_total_purchases) and NOT paya…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string",
          "format": "date"
        }
      }
    },
    "executionNotes": null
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
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "current_start",
        "current_end",
        "comparison_start",
        "comparison_end"
      ],
      "properties": {
        "current_end": {
          "type": "string",
          "format": "date",
          "description": "Current period end, e.g. 2026-04-30"
        },
        "current_label": {
          "type": "string",
          "description": "Optional display label, e.g. April 2026"
        },
        "current_start": {
          "type": "string",
          "format": "date",
          "description": "Current period start, e.g. 2026-04-01"
        },
        "comparison_end": {
          "type": "string",
          "format": "date",
          "description": "Comparison period end, e.g. 2025-04-30"
        },
        "comparison_label": {
          "type": "string",
          "description": "Optional display label, e.g. April 2025"
        },
        "comparison_start": {
          "type": "string",
          "format": "date",
          "description": "Comparison period start, e.g. 2025-04-01"
        }
      }
    },
    "executionNotes": "company_id is injected from chat context. Both date ranges are inclusive. Labels are auto-derived from dates when omitted."
  },
  {
    "tool": "get_pnl_group_totals",
    "fn": "get_pnl_group_totals",
    "description": "Returns P&L rows: Sales, Purchase, Direct/Indirect Expenses & Incomes, plus SQL-computed Total Income, Total Expenses, and Net Profit/Loss. Net Profit excludes opening/closing stock adjustments (monthly stock snapshots not yet available in Supabase). Do NOT recompute any figure.",
    "inArgs": [
      "p_company_id",
      "p_from_date",
      "p_to_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "description": "YYYY-MM-DD; optional"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string",
          "description": "YYYY-MM-DD; optional"
        }
      }
    },
    "executionNotes": "All Derived rows (Total Income, Total Expenses, Net Profit/Loss) are pre-computed in SQL. Copy them verbatim. Net Profit does not include opening/closing stock adjustments. If the user asks specifically about stock or why profit differs from Tally, explain that stock value changes are not yet included."
  },
  {
    "tool": "get_prioritized_payables",
    "fn": "get_prioritized_payables",
    "description": "Prioritized payables — used by today.",
    "inArgs": [
      "p_company_id",
      "p_cash_buffer_percentage",
      "p_lookahead_days",
      "p_realization_rate"
    ],
    "inputSchema": {},
    "executionNotes": null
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
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "limit": {
          "type": "number",
          "default": 50
        },
        "end_date": {
          "type": "string"
        },
        "company_id": {
          "type": "number"
        },
        "party_name": {
          "type": "string"
        },
        "start_date": {
          "type": "string"
        },
        "product_name": {
          "type": "string"
        },
        "min_margin_percentage": {
          "type": "number"
        }
      }
    },
    "executionNotes": "Calls RPC get_product_gross_margin"
  },
  {
    "tool": "get_product_sales_metrics",
    "fn": "get_product_sales_metrics",
    "description": "Product sales metrics — used by sales.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_limit"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_profit_and_loss_statement",
    "fn": "get_profit_and_loss_statement",
    "description": "Profit and loss statement — used by chat, dashboard, work.",
    "inArgs": [
      "start_date",
      "end_date",
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "query_total_purchase_orders",
    "fn": "get_purchase_order_total",
    "description": "Returns a SINGLE number: total purchase order amount in a date range (orders placed on vendors). Use for: \"purchase orders\", \"PO value\", \"orders placed\", \"committed spend\". This is order value, NOT actual purchases (use query_total_purchases) and NOT payments made (use query_total_payments). FIDELI…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string",
          "format": "date"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "query_purchase_summary",
    "fn": "get_purchase_summary",
    "description": "Returns a purchase summary with THREE numbers: total purchase amount, total purchase voucher count, and count of unique suppliers — across ALL purchase voucher types. Use for: \"purchase summary\", \"how many suppliers did we buy from\", \"purchase voucher count\", \"how many purchase invoices\". Do NOT us…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "end_date": {
          "type": "string"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string"
        }
      }
    },
    "executionNotes": "Calls RPC get_purchase_summary"
  },
  {
    "tool": "query_total_purchases",
    "fn": "get_purchase_total",
    "description": "Returns a SINGLE number: total purchase voucher amount for the company in a date range. Use for: \"total purchases\", \"how much did we purchase\", \"spend\", \"vendor outflow\", \"purchase value\". Use this when only the amount is needed. Do NOT use when the user also wants voucher count or supplier count —…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string",
          "format": "date"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_purchase_with_inventory_details",
    "fn": "get_purchase_with_inventory_details",
    "description": "Purchase with inventory details — used by daybook.",
    "inArgs": [
      "p_company_id",
      "start_date",
      "end_date",
      "p_supplier_name",
      "p_product_name",
      "p_limit"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "query_total_receipt_notes",
    "fn": "get_receipt_note_total",
    "description": "Returns a SINGLE number: total receipt note amount in a date range (goods inwarded from vendors, not necessarily a purchase bill yet). Use for: \"goods received\", \"GRN value\", \"receipt notes\", \"inward stock value\". Do NOT confuse with cash receipts from customers (use query_total_receipts) or purcha…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string",
          "format": "date"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "query_total_receipts",
    "fn": "get_receipt_total",
    "description": "Returns a SINGLE number: total receipt voucher amount (cash/bank inflows from customers) in a date range. Use for: \"collections\", \"money received\", \"receipts from customers\", \"cash inflow\", \"how much did we collect\". This is actual money received — NOT outstanding receivables (use query_receivables…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string",
          "format": "date"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_receivables_from_ledger",
    "fn": "get_receivables_from_ledger",
    "description": "Receivables from ledger — used by chat, dashboard, outstanding, today, work.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_referral_stats",
    "fn": "get_referral_stats",
    "description": "Referral stats — used by credits.",
    "inArgs": [
      "_user_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_revenue_by_date_range",
    "fn": "get_revenue_by_date_range",
    "description": "Revenue by date range — used by outstanding, today.",
    "inArgs": [
      "start_date",
      "end_date",
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "query_salary_ledger_history",
    "fn": "get_salary_ledger_history",
    "description": "Fetch historical debit entries and transactional trends for specific salary accounts or staff compensation ledgers using a target keyword (e.g., \"Bhaskara\"). Returns records ordered from most recent to oldest.",
    "inArgs": [
      "p_company_id",
      "p_salary_ledger_keyword"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id",
        "salary_ledger_keyword"
      ],
      "properties": {
        "company_id": {
          "type": "integer",
          "description": "The unique system identifier for the company."
        },
        "salary_ledger_keyword": {
          "type": "string",
          "description": "The name or structural keyword of the salary account to check (e.g., Bhaskara)."
        }
      }
    },
    "executionNotes": "Call get_salary_ledger_history(p_company_id, p_salary_ledger_keyword). It dynamically wraps the incoming keyword with wildcards to find matched ledger names. Filters out non-debit lines, cancelled records, and deleted entries. Output values are rounded to 2 decimal places and listed in descending order by date."
  },
  {
    "tool": "get_sales_bills_data_paginated",
    "fn": "get_sales_bills_data_paginated",
    "description": "Sales bills data paginated — used by chat, daybook, sales.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date",
      "p_search",
      "p_limit",
      "p_offset"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "query_sales_group_summary",
    "fn": "get_sales_group_summary",
    "description": "Sales Accounts breakdown: lists every ledger group under 'Sales Accounts' (e.g. Sales A/c, Sales Group, salesperson-named groups) with its current closing balance, summed across all ledgers in that group via get_calculated_group_ledgers. Use for \"sales group wise data\", \"salesperson wise sales\", \"s…",
    "inArgs": [
      "p_company_id",
      "p_group_name"
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "group_name": {
          "type": "string",
          "description": "Optional ILIKE filter for a specific sub-group / salesperson group name"
        }
      }
    },
    "executionNotes": "Sample queries: \"Show salesperson data\", \"Show sales group data\", \"Sales accounts breakdown\". Returns one row per child group of Sales Accounts with closing_balance (signed) and abs_closing."
  },
  {
    "tool": "query_sales_invoices_list",
    "fn": "get_sales_invoices_list",
    "description": "Fetch a list of active, non-cancelled sales invoices for a specific company. Returns invoice number, date, customer name, and total amount, ordered chronologically from newest to oldest.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "company_id": {
          "type": "integer",
          "description": "The unique system identifier for the company."
        }
      }
    },
    "executionNotes": "Call get_sales_invoices_list(p_company_id). This lists historical sales entries but filters out cancelled or deleted vouchers automatically. Output values are pre-rounded to 2 decimal places."
  },
  {
    "tool": "query_total_sales_orders",
    "fn": "get_sales_order_total",
    "description": "Returns a SINGLE number: total sales order amount in a date range (open + closed). Use for: \"sales orders\", \"SO value\", \"order book from customers\", \"orders received\". This is order value, NOT invoiced sales (use get_sales_total) and NOT cash collected (use query_total_receipts). FIDELITY: Render t…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string",
          "format": "date"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_sales_summary_with_breakdown",
    "fn": "get_sales_summary_with_breakdown",
    "description": "Returns Sales voucher summary: total invoice count, total sales amount, average voucher value, and monthly breakdown (invoice_count/total_sales/average_voucher_value per month). Source: voucher table where voucher_type_name='Sales'; months grouped by invoice_date. Optional date range filter.",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Optional end date (YYYY-MM-DD)"
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Optional start date (YYYY-MM-DD)"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_sales_total",
    "fn": "get_sales_total",
    "description": "Returns a SINGLE number: total INVOICED sales (sales voucher amount) for the company in a date range. Use for: \"total sales\", \"revenue\", \"turnover\", \"how much did we sell\", \"sales value\". This is billed sales — NOT cash collected (use query_total_receipts), NOT orders received (use query_total_sale…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id",
        "start_date",
        "end_date"
      ],
      "properties": {
        "end_date": {
          "type": "string"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string"
        }
      }
    },
    "executionNotes": "Calls RPC get_sales_total"
  },
  {
    "tool": "get_sales_voucher_by_name",
    "fn": "get_sales_voucher_by_name",
    "description": "Use when the user asks to view/show/fetch a specific sales voucher by its name/number, e.g. 'show me sales voucher Riko1', 'get voucher INV-1023', 'details of voucher 5'. Returns voucher metadata (date, number, voucher type, party, GSTIN, place of supply, remarks), each line item (stock item, qty,…",
    "inArgs": [
      "p_company_id",
      "p_voucher_name"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "voucher_name"
      ],
      "properties": {
        "voucher_name": {
          "type": "string",
          "description": "Exact voucher/invoice number as stored in Tally, e.g. 'Riko1' or 'INV-1023'"
        }
      }
    },
    "executionNotes": null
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
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "limit": {
          "type": "integer",
          "description": "Max rows. Default 100."
        },
        "sort_by": {
          "enum": [
            "last_movement",
            "closing_qty",
            "item_name"
          ],
          "type": "string",
          "description": "Sort order. last_movement = oldest inactive items first (default). closing_qty = most stock first. item_name = alphabetical."
        },
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Date range mode end YYYY-MM-DD. Also used as as-of date for closing qty in date range mode."
        },
        "direction": {
          "enum": [
            "any",
            "in",
            "out"
          ],
          "type": "string",
          "description": "Movement direction to check. any = no movement at all. out = no outward/sales movement. in = no inward/purchase movement. Default any."
        },
        "item_name": {
          "type": "string",
          "description": "Optional fuzzy item name filter."
        },
        "as_of_date": {
          "type": "string",
          "format": "date",
          "description": "N-days mode: closing-qty as-of date. Defaults to today."
        },
        "party_name": {
          "type": "string",
          "description": "Optional party/customer/supplier filter. Only items with no movement from/to this party in the window."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Date range mode start YYYY-MM-DD. Use with end_date to check no movement within a specific range, e.g. no movement in FY 2022-23."
        },
        "godown_name": {
          "type": "string",
          "description": "Optional godown/warehouse filter."
        },
        "stock_group": {
          "type": "string",
          "description": "Optional stock group/category filter."
        },
        "only_in_stock": {
          "type": "boolean",
          "description": "If true, only return items with positive closing quantity as of period end. Use for dead stock with actual inventory."
        },
        "inactivity_days": {
          "type": "integer",
          "description": "N-days mode: number of days without movement. Cutoff = as_of_date minus this value. Default 90. Ignored when start_date and end_date are both provided."
        },
        "min_closing_qty": {
          "type": "number",
          "description": "Only return items with closing qty >= this value. Use for minimum stock threshold."
        }
      }
    },
    "executionNotes": "Call get_slow_moving_stock with the right mode:\r\nN-DAYS MODE (default): pass inactivity_days (and optionally as_of_date). Checks no movement in [as_of_date - N days, as_of_date].\r\nDATE RANGE MODE: pass both start_date and end_date. Checks no movement within that exact range. Takes priority over inactivity_days.\r\nDIRECTION: \"out\" for no sales, \"in\" for no purchases, \"any\" for no movement at all.\r\nPARTY FILTER: party_name fuzzy-matches ledger names; only items with no movement linked to that party.\r\nCLOSING QTY: quantity_as_of is net movement up to period_end; use only_in_stock=true for dead stock with actual inventory.\r\nOUTPUT: last_sale_date and last_purchase_date are all-time (not windowed); days_since_* are relative to period_end."
  },
  {
    "tool": "get_smart_followups",
    "fn": "get_smart_followups",
    "description": "Smart followups — used by outstanding.",
    "inArgs": [
      "p_company_id",
      "p_limit"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_stock",
    "fn": "get_stock",
    "description": "Inventory: closing stock value, item count, dead stock, top sellers/buyers, price, item list, negative-stock audit. Party & category dimensions on the ranking modes.",
    "inArgs": [
      "p_company_id",
      "p_from_date",
      "p_to_date",
      "p_mode",
      "p_limit",
      "p_item",
      "p_party_name",
      "p_group_by",
      "p_days",
      "p_stock_group"
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "days": {
          "type": "integer",
          "description": "dead mode: days-since-last-sale threshold. Default 180."
        },
        "item": {
          "type": "string",
          "description": "Item-name filter (all words must match); top_sold/top_purchased/price/list/negative."
        },
        "mode": {
          "enum": [
            "value",
            "count",
            "dead",
            "top_sold",
            "top_purchased",
            "price",
            "list",
            "negative"
          ],
          "type": "string",
          "description": "value=closing stock value (BS number) | count=item count | dead=unsold (see days) | top_sold=best sellers | top_purchased=best-bought (purchase side) | price=selling-price stats | list=browse items (qty+value) | negative=items with negative on-hand qty. Default value."
        },
        "limit": {
          "type": "integer",
          "description": "Max rows (list/negative default 20; others 10)."
        },
        "to_date": {
          "type": "string",
          "description": "As-of YYYY-MM-DD. Default today."
        },
        "group_by": {
          "enum": [
            "item",
            "party",
            "group"
          ],
          "type": "string",
          "description": "top_sold/top_purchased: 'item' (default) ranks products | 'party' ranks parties (+item = who buys/supplies IT most) | 'group' ranks stock-groups (categories)."
        },
        "from_date": {
          "type": "string",
          "description": "Start YYYY-MM-DD. Default 1900-01-01."
        },
        "party_name": {
          "type": "string",
          "description": "Fuzzy party filter — customer (top_sold/price) or supplier (top_purchased)."
        },
        "stock_group": {
          "type": "string",
          "description": "Stock-group (category) filter; list/negative/top_sold/top_purchased."
        }
      }
    },
    "executionNotes": "value returns source tier; source=none = no snapshot. Sales/purchases netted vs returns. \"Top products + their biggest customers\" = top_sold (rank items) then top_sold per item with group_by=party. top_purchased undercounts on companies that book purchases without item lines (ledger total is complete). item_id lives in detail for list/negative.",
    "version": 4
  },
  {
    "tool": "get_stock_in_hand_balances",
    "fn": "get_stock_in_hand_balances",
    "description": "Stock in hand balances — used by inventory.",
    "inArgs": [
      "p_company_id",
      "p_from_date",
      "p_to_date"
    ],
    "inputSchema": {},
    "executionNotes": null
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
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "limit": {
          "type": "integer",
          "description": "Any requested number of rows per ledger/result group. Default 10."
        },
        "metric": {
          "enum": [
            "sales_value",
            "quantity_sold",
            "movement_qty",
            "net_qty",
            "quantity_as_of"
          ],
          "type": "string",
          "description": "Ranking metric. Default sales_value."
        },
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Period end YYYY-MM-DD. For FY 2024-25 use 2025-03-31."
        },
        "direction": {
          "enum": [
            "desc",
            "asc"
          ],
          "type": "string",
          "description": "desc for top/best/highest, asc for bottom/worst/lowest."
        },
        "item_name": {
          "type": "string",
          "description": "Optional fuzzy item name filter."
        },
        "as_of_date": {
          "type": "string",
          "format": "date",
          "description": "As-of date for quantity_as_of metric. Defaults to end_date."
        },
        "party_name": {
          "type": "string",
          "description": "Optional fuzzy party/customer name filter. Use when the user asks about sales to a specific customer, e.g. sold to Amazon, sold to Nykaa."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Period start YYYY-MM-DD. For FY 2024-25 use 2024-04-01."
        },
        "state_name": {
          "type": "string",
          "description": "Optional state name filter. Use when the user asks about sales in a specific state or region, e.g. sold in Maharashtra."
        },
        "godown_name": {
          "type": "string",
          "description": "Optional godown name filter."
        },
        "stock_group": {
          "type": "string",
          "description": "Optional stock group/category filter."
        },
        "exclude_returns": {
          "type": "boolean",
          "description": "If true, excludes Credit Notes and Debit Notes so that sales_value and quantity_sold reflect gross sales before returns. Defaults to false (net sales)."
        },
        "party_breakdown": {
          "enum": [
            "auto",
            "ledger"
          ],
          "type": "string",
          "description": "Use ledger for customer-scoped stock ranking prompts such as products sold to Amazon, so Amazon and Amazon - Debtors are shown separately. Use auto only when the user explicitly names one exact ledger or does not ask for party/customer filtering."
        }
      }
    },
    "executionNotes": "Call get_stock_item_ranking(p_company_id, p_start_date, p_end_date, p_limit, p_direction, p_metric, p_item_name, p_stock_group, p_godown_name, p_as_of_date, p_party_name, p_state_name, p_exclude_returns, p_party_breakdown). For top/best/highest use desc. For bottom/worst/lowest use asc. Pass p_party_name for customer-scoped queries. For prompts like \"top products sold to Amazon\", \"sold to Nykaa\", or any broad customer/party name, pass p_party_breakdown=ledger so every active matching ledger is returned separately; do not group/sum ledgers. In ledger mode, rank_position is per party_name and the limit applies per ledger. If matched_party_count > 1, explicitly mention party_match_note and show party_name in the output. total_sales_value, total_quantity_sold, and total_metric_value are repeated on stock_ranking rows and represent the full filtered result set for that ledger/result group, not only the displayed limit. Product values come from voucher_accounting_allocations and item movement comes from voucher_inventory_entries/batch rows. quantity_as_of uses stock_items.opening_balance plus voucher movement; do not use stock_items closing_balance or closing_rate. Do not use ledger.closing_balance, ledger.closing_balance_type, stock_items.closing_balance, or stock_items.closing_rate. If no period is given, the RPC defaults to current FY-to-date; mention period_start/period_end."
  },
  {
    "tool": "query_inventory",
    "fn": "get_stock_items_data",
    "description": "Returns stock item details: item name, closing quantity, stock value, unit of measure. Use for: \"stock on hand\", \"inventory levels\", \"how many units of X do we have\", \"stock value\", \"closing stock\". Pass item_name to filter to one item; omit it to get all stock items. Tally-only.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "item_name": {
          "type": "string"
        },
        "company_id": {
          "type": "number"
        }
      }
    },
    "executionNotes": "Calls RPC get_stock_items_data"
  },
  {
    "tool": "get_stock_items_paginated",
    "fn": "get_stock_items_paginated",
    "description": "Stock items paginated — used by chat, inventory.",
    "inArgs": [
      "p_company_id",
      "p_search",
      "p_filter_status",
      "p_sort_field",
      "p_sort_direction",
      "p_limit",
      "p_offset"
    ],
    "inputSchema": {},
    "executionNotes": null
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
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "limit": {
          "type": "integer",
          "description": "Maximum rows to return. Default 100."
        },
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Period end YYYY-MM-DD. For FY 2024-25 use 2025-03-31."
        },
        "item_name": {
          "type": "string",
          "description": "Optional stock item name contains filter."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Period start YYYY-MM-DD. For FY 2024-25 use 2024-04-01."
        },
        "godown_name": {
          "type": "string",
          "description": "Optional godown name contains filter."
        }
      }
    },
    "executionNotes": "Call get_stock_movement(p_company_id, p_start_date, p_end_date, p_item_name, p_godown_name, p_limit). Quantities come from opening_balance plus inventory/batch movement rows; calculated_closing_qty is opening_qty + net_qty. Product values come from voucher_accounting_allocations. Do not use stock_items closing_balance or closing_rate."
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
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "limit": {
          "type": "integer",
          "description": "Maximum rows to return. Default 50."
        },
        "item_name": {
          "type": "string",
          "description": "Optional stock item name contains filter."
        },
        "as_of_date": {
          "type": "string",
          "format": "date",
          "description": "As-of date YYYY-MM-DD. Normalize exact dates, FY end dates, or today before calling."
        },
        "godown_name": {
          "type": "string",
          "description": "Optional godown name contains filter."
        }
      }
    },
    "executionNotes": "Call get_stock_summary(p_company_id, p_as_of_date, p_item_name, p_godown_name, p_limit). Quantities are calculated from voucher_inventory_entries/voucher_batch_allocations up to as_of_date. Values come from voucher_accounting_allocations; do not substitute stock_items closing fields."
  },
  {
    "tool": "query_stock_valuation_summary",
    "fn": "get_stock_valuation_summary",
    "description": "Fetch current stock items valuation summary for a company, including stock group categories, item names, closing quantities, unit of measurements (UOM), unit rates, and total closing values. Excludes items that have zero closing balance and zero closing value.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "company_id": {
          "type": "integer",
          "description": "The unique system identifier for the company."
        }
      }
    },
    "executionNotes": "Call get_stock_valuation_summary(p_company_id). This provides a complete breakdown ordered by stock group then item name. It filters out non-moving or completely empty stock entries automatically. Output figures are pre-rounded to 2 decimal places."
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
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "limit": {
          "type": "number",
          "default": 20
        },
        "end_date": {
          "type": "string"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string"
        }
      }
    },
    "executionNotes": "Calls RPC get_supplier_purchase_summary"
  },
  {
    "tool": "get_tds_summary",
    "fn": "get_tds_summary",
    "description": "Returns all TDS ledgers (ledger_group ILIKE '%tds%' under primary_group 'Duties & Taxes') with opening_balance, total_debit, total_credit, and closing_balance computed as opening + credit - debit. Use for any TDS tax paid, TDS calculation, TDS liability, or TDS payable question. Pass start_date and…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Optional period end. For current Indian FY pass YYYY-03-31."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Optional period start. For current Indian FY pass YYYY-04-01."
        }
      }
    },
    "executionNotes": null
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
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id"
      ],
      "properties": {
        "limit": {
          "type": "number",
          "default": 10
        },
        "end_date": {
          "type": "string"
        },
        "company_id": {
          "type": "number"
        },
        "start_date": {
          "type": "string"
        }
      }
    },
    "executionNotes": "Calls RPC get_top_customers_by_sales"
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
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "start_date",
        "end_date"
      ],
      "properties": {
        "limit": {
          "type": "integer",
          "default": 5,
          "description": "Number of top heads to return (default 5)"
        },
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "FY end date, e.g. 2025-03-31"
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "FY start date, e.g. 2024-04-01"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_total_customers",
    "fn": "get_total_customers",
    "description": "Total customers — used by sales.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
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
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "limit": {
          "type": "integer",
          "description": "Maximum number of records to return. Default 100."
        },
        "days_ahead": {
          "type": "integer",
          "description": "Number of days from today to look forward. Default is 30."
        },
        "party_name": {
          "type": "string",
          "description": "Optional fuzzy customer or party name to filter bills for a specific debtor."
        }
      }
    },
    "executionNotes": "Call get_upcoming_receivable_bills(p_company_id, p_days_ahead, p_party_name, p_limit). The RPC joins voucher_bill_allocations with voucher. Filters for due_date > CURRENT_DATE and <= CURRENT_DATE + INTERVAL p_days_ahead. Ensures v.is_cancelled IS NOT TRUE and v.is_deleted IS NOT TRUE."
  },
  {
    "tool": "get_user_companies",
    "fn": "get_user_companies",
    "description": "User companies — used by access, admin, chat, sales, shared, today.",
    "inArgs": [],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_user_credit_balance",
    "fn": "get_user_credit_balance",
    "description": "User credit balance — used by admin, credits.",
    "inArgs": [
      "_user_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_voucher",
    "fn": "get_voucher",
    "description": "Voucher money facts & documents: aggregate, list (day book), detail, cost_centre, types.",
    "inArgs": [
      "p_company_id",
      "p_voucher_type",
      "p_from_date",
      "p_to_date",
      "p_group_by",
      "p_party_name",
      "p_state_name",
      "p_mode",
      "p_limit",
      "p_ref",
      "p_offset",
      "p_min_amount",
      "p_max_amount",
      "p_text"
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "ref": {
          "type": "string",
          "description": "Lookup by invoice_number or reference."
        },
        "mode": {
          "enum": [
            "aggregate",
            "list",
            "detail",
            "cost_centre",
            "types"
          ],
          "type": "string",
          "description": "aggregate=grouped totals+GST | list=day book | detail=full voucher doc | cost_centre=net per CC | types=voucher-type census. Default aggregate."
        },
        "text": {
          "type": "string",
          "description": "Keep vouchers whose narration/party/number/reference contains this."
        },
        "limit": {
          "type": "integer",
          "description": "Max rows (list default 100)."
        },
        "offset": {
          "type": "integer",
          "description": "Pagination offset. Default 0."
        },
        "to_date": {
          "type": "string",
          "description": "End YYYY-MM-DD. Default today."
        },
        "group_by": {
          "enum": [
            "none",
            "party",
            "state",
            "type",
            "month",
            "quarter",
            "year"
          ],
          "type": "string",
          "description": "Aggregate grouping. Default none."
        },
        "from_date": {
          "type": "string",
          "description": "Start YYYY-MM-DD. Default 1900-01-01."
        },
        "max_amount": {
          "type": "number",
          "description": "Max voucher total (incl-tax)."
        },
        "min_amount": {
          "type": "number",
          "description": "Min voucher total (incl-tax)."
        },
        "party_name": {
          "type": "string",
          "description": "Fuzzy party filter."
        },
        "state_name": {
          "type": "string",
          "description": "Fuzzy state / place-of-supply filter."
        },
        "voucher_type": {
          "type": "string",
          "description": "Exact type, case-insensitive (e.g. Sales, Purchase, Payment); not substring. Use mode=types to discover names. Null=all accounting vouchers."
        }
      }
    },
    "executionNotes": "total_value is GST-INCLUSIVE (gst_amount separate); ex-tax revenue = get_group('Sales Accounts'). voucher_type is exact — use mode=types to learn names.",
    "version": 6
  },
  {
    "tool": "get_voucher_dispatch_details",
    "fn": "get_voucher_dispatch_details",
    "description": "Use when the user asks for the dispatch / shipping / order details of a specific voucher — e.g. \"how was invoice INV-1023 dispatched\", \"dispatch details for voucher 73007\", \"delivery note / destination / carrier for this bill\". Returns, for ONE voucher (company_id + tally_id): delivery note no & da…",
    "inArgs": [
      "p_company_id",
      "p_tally_id"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id",
        "tally_id"
      ],
      "properties": {
        "tally_id": {
          "type": "number",
          "description": "Tally voucher id (tally_id) of the specific voucher"
        },
        "company_id": {
          "type": "number",
          "description": "Company id"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_voucher_header",
    "fn": "get_voucher_header",
    "description": "Fetch the recorded header of ONE voucher/invoice by its numeric tally_id — the party's GSTIN, state and pincode, the reference number and the place of supply, exactly as entered in Tally. Also returns invoice number, date, party name, voucher type, total amount, consignee name/GSTIN/state, per-vouc…",
    "inArgs": [
      "p_company_id",
      "p_tally_id"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "tally_id"
      ],
      "properties": {
        "tally_id": {
          "type": "integer",
          "description": "Numeric Tally voucher id (tally_id), e.g. 73007"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_voucher_party_details",
    "fn": "get_voucher_party_details",
    "description": "Full party (buyer) master for a specific voucher — the party ledger's mailing address (street, city, state, pincode, country), GSTIN, PAN, contact and bank details. Use for the invoice buyer block or wherever the party's real address is needed. Requires company_id and tally_id.",
    "inArgs": [
      "p_company_id",
      "p_tally_id"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id",
        "tally_id"
      ],
      "properties": {
        "tally_id": {
          "type": "number",
          "description": "Tally voucher id (tally_id)"
        },
        "company_id": {
          "type": "number",
          "description": "Company id"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_vouchers_by_date",
    "fn": "get_vouchers_by_date",
    "description": "Use when the user asks for all vouchers created/posted on a specific date, e.g. 'show all vouchers on 1-Apr-2025', 'list vouchers dated 15 March 2025', 'vouchers created on 2025-04-01'. Returns voucher number, voucher type, transaction date, party name, total amount, GST breakdown (CGST/SGST/IGST),…",
    "inArgs": [
      "p_company_id",
      "p_voucher_date"
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "voucher_date"
      ],
      "properties": {
        "voucher_date": {
          "type": "string",
          "format": "date",
          "description": "Exact voucher/transaction date in YYYY-MM-DD format, e.g. '2025-04-01'"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "get_voucher_total_amount",
    "fn": "get_voucher_total_amount",
    "description": "Voucher total amount — used by chat, dashboard, daybook, reports.",
    "inArgs": [
      "p_company_id",
      "p_voucher_type",
      "p_search",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_voucher_types_data",
    "fn": "get_voucher_types_data",
    "description": "Voucher types data — used by daybook.",
    "inArgs": [
      "p_company_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "get_yoy_revenue_growth",
    "fn": "get_yoy_revenue_growth",
    "description": "Year-on-year (YoY) revenue growth across all available calendar years. ALWAYS use this tool for queries containing: \"YoY\", \"year on year\", \"year-on-year\", \"year over year\", \"annual revenue growth\", \"revenue trend by year\", \"compare revenue across years\", \"yearly revenue comparison\". Returns one row…",
    "inArgs": [
      "p_company_id",
      "p_start_date",
      "p_end_date"
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "end_date": {
          "type": "string",
          "description": "Optional upper bound (YYYY-MM-DD) to restrict years considered"
        },
        "start_date": {
          "type": "string",
          "description": "Optional lower bound (YYYY-MM-DD) to restrict years considered"
        }
      }
    },
    "executionNotes": null
  },
  {
    "tool": "log_receivable_followup",
    "fn": "log_receivable_followup",
    "description": "Receivable followup — used by outstanding.",
    "inArgs": [
      "p_company_id",
      "p_party_name",
      "p_invoice_id",
      "p_contact_number",
      "p_amount",
      "p_days_overdue",
      "p_message",
      "p_followup_type"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "redeem_referral_code",
    "fn": "redeem_referral_code",
    "description": "Referral code — used by credits.",
    "inArgs": [
      "_user_id",
      "_code"
    ],
    "inputSchema": {},
    "executionNotes": null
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
    ],
    "inputSchema": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "description": "Party / customer name (partial ILIKE match on party_name)."
        },
        "limit": {
          "type": "integer",
          "description": "Max rows to return (default 50)."
        },
        "end_date": {
          "type": "string",
          "format": "date",
          "description": "Period end (YYYY-MM-DD). For Indian FY 2024-25 use 2025-03-31."
        },
        "gst_number": {
          "type": "string",
          "description": "GSTIN searched across party, buyer, and consignee GSTIN (partial match)."
        },
        "max_amount": {
          "type": "number",
          "description": "Maximum voucher total_amount, inclusive. Use for queries like sales below/under/less than an amount."
        },
        "min_amount": {
          "type": "number",
          "description": "Minimum voucher total_amount, inclusive. Use for queries like sales above/over/more than an amount."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Period start (YYYY-MM-DD). For Indian FY 2024-25 use 2024-04-01."
        },
        "buyer_email": {
          "type": "string",
          "description": "Buyer email (partial match)."
        },
        "buyer_phone": {
          "type": "string",
          "description": "Buyer phone / mobile (partial match on buyer_mobile)."
        },
        "invoice_number": {
          "type": "string",
          "description": "Invoice number (partial match)."
        },
        "reference_number": {
          "type": "string",
          "description": "Reference / order reference (partial match on reference)."
        }
      }
    },
    "executionNotes": "Returns columns: voucher_id, invoice_date, voucher_type_name, invoice_number, reference, party_name, party_gstin, buyer_email, buyer_mobile, total_amount, match_count, total_sum. match_count and total_sum reflect the FULL filtered set, including min_amount/max_amount, not just the p_limit window. For amount-threshold questions, call this RPC with min_amount/max_amount and render only returned rows; do not post-filter or recalculate rows in prose."
  },
  {
    "tool": "upsert_party_contact",
    "fn": "upsert_party_contact",
    "description": "Party contact — used by outstanding.",
    "inArgs": [
      "p_company_id",
      "p_party_name",
      "p_email",
      "p_phone"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "upsert_party_reminder_settings",
    "fn": "upsert_party_reminder_settings",
    "description": "Party reminder settings — used by outstanding.",
    "inArgs": [
      "p_company_id",
      "p_party_name",
      "p_enabled",
      "p_channels",
      "p_first_reminder_offset_days",
      "p_reminder_frequency_days"
    ],
    "inputSchema": {},
    "executionNotes": null
  },
  {
    "tool": "use_credits",
    "fn": "use_credits",
    "description": "Credits — used by credits.",
    "inArgs": [
      "_user_id",
      "_amount",
      "_feature",
      "_session_id"
    ],
    "inputSchema": {},
    "executionNotes": null
  }
];

/** Every RPC name exposed to the chat (for the server proxy allowlist). */
export const MANUAL_CHAT_RPC_NAMES: string[] = [
  "admin_user_purchased_credits",
  "get_average_customer_value",
  "get_bank_balance_summary",
  "get_bank_book_by_ledger_date_range",
  "get_bank_ledgers",
  "get_bank_statement_ledger",
  "get_billwise_receivables",
  "get_calculated_group_ledgers_signed",
  "get_cash_bank_breakdown",
  "get_cash_flow_summary",
  "get_closing_stock_value",
  "get_company_ledgers",
  "get_company_profile",
  "get_comprehensive_cash_flow",
  "get_credit_notes_by_party_date_range",
  "get_credit_note_total",
  "get_customer_sales_metrics",
  "get_daily_sales_total",
  "get_day_book",
  "get_debit_note_total",
  "get_delivery_note_total",
  "get_distinct_voucher_types",
  "get_drill_cash_bank_accounts",
  "get_drill_ledger_transactions",
  "get_drill_purchase_total",
  "get_drill_vouchers_by_type",
  "get_expense_breakdown_by_ledger",
  "get_expenses_by_date_range",
  "get_financial_snapshot_lines",
  "get_financial_snapshots",
  "get_godown_stock_balances",
  "get_group",
  "get_gst_bifurcation",
  "get_gstr1_outward_detail",
  "get_gstr2b_books_detail",
  "get_inventory_forecasting_data",
  "get_invoice_details_by_party",
  "get_item_monthly_movement",
  "get_item_overview",
  "get_item_top_parties",
  "get_item_transactions",
  "get_journal_vouchers_by_date_range",
  "get_last_sync_time",
  "get_ledger",
  "get_ledger_details",
  "get_ledger_report",
  "get_ledger_transactions",
  "get_monthly_profit_breakdown",
  "get_monthly_revenue_breakdown",
  "get_monthly_sales_breakdown",
  "get_monthly_sales_data",
  "get_monthly_sales_trend",
  "get_monthly_sales_trend_fy",
  "get_nature",
  "get_ocr_drafts",
  "get_order_gross_profit",
  "get_party_average_payment_days",
  "get_party_collections",
  "get_party_contacts",
  "get_party_reminder_settings",
  "get_party_sales_by_month",
  "get_party_wise_sales",
  "get_party_wise_sales_paginated",
  "get_party_wise_sold_stock",
  "get_party_wise_sold_stock_items",
  "get_payables_from_ledger",
  "get_payment_total",
  "get_period_comparison_spr",
  "get_pnl_group_totals",
  "get_prioritized_payables",
  "get_product_gross_margin",
  "get_product_sales_metrics",
  "get_profit_and_loss_statement",
  "get_purchase_order_total",
  "get_purchase_summary",
  "get_purchase_total",
  "get_purchase_with_inventory_details",
  "get_receipt_note_total",
  "get_receipt_total",
  "get_receivables_from_ledger",
  "get_referral_stats",
  "get_revenue_by_date_range",
  "get_salary_ledger_history",
  "get_sales_bills_data_paginated",
  "get_sales_group_summary",
  "get_sales_invoices_list",
  "get_sales_order_total",
  "get_sales_summary_with_breakdown",
  "get_sales_total",
  "get_sales_voucher_by_name",
  "get_slow_moving_stock",
  "get_smart_followups",
  "get_stock",
  "get_stock_in_hand_balances",
  "get_stock_item_ranking",
  "get_stock_items_data",
  "get_stock_items_paginated",
  "get_stock_movement",
  "get_stock_summary",
  "get_stock_valuation_summary",
  "get_supplier_purchase_summary",
  "get_tds_summary",
  "get_top_customers_by_sales",
  "get_top_expense_heads",
  "get_total_customers",
  "get_upcoming_receivable_bills",
  "get_user_companies",
  "get_user_credit_balance",
  "get_voucher",
  "get_voucher_dispatch_details",
  "get_voucher_header",
  "get_voucher_party_details",
  "get_vouchers_by_date",
  "get_voucher_total_amount",
  "get_voucher_types_data",
  "get_yoy_revenue_growth",
  "log_receivable_followup",
  "redeem_referral_code",
  "search_sales_vouchers",
  "upsert_party_contact",
  "upsert_party_reminder_settings",
  "use_credits"
];
