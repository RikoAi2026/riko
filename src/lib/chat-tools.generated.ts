/* AUTO-GENERATED — do not edit by hand.
 * Source: Riko Dev ai_tool_definitions WHERE is_manual_written = true AND is_active = true,
 * joined to each function's richest overload in pg_proc, with each tool's input_schema.
 * Regenerate with riko-aws-migration/aws-backend/gen-chat-tools.mjs (run through the dev-RDS SSH tunnel).
 * 58 tools.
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
}

export const MANUAL_CHAT_TOOLS: ManualChatTool[] = [
  {
    "tool": "get_bank_balance_summary",
    "fn": "get_bank_balance_summary",
    "description": "Returns every bank ledger (primary_group or ledger_group contains 'bank') with opening balance, total debit, total credit and computed closing balance (opening + debit − credit) plus a TOTAL row aggregating all bank ledgers. Use for any \"available bank balance\", \"cash in bank\", \"bank position\", or …",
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
        },
        "cost_centre": {
          "type": "string",
          "description": "Optional cost centre name (ILIKE match, use % for wildcards)"
        },
        "voucher_type": {
          "type": "string",
          "description": "Optional voucher type name (ILIKE match)"
        }
      }
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
          "description": "End date for the payment lookup window (YYYY-MM-DD)."
        },
        "company_id": {
          "type": "integer",
          "description": "The unique system identifier for the company."
        },
        "start_date": {
          "type": "string",
          "format": "date",
          "description": "Start date for the payment lookup window (YYYY-MM-DD)."
        },
        "search_term": {
          "type": "string",
          "description": "The name or keyword of the employee to search for (e.g., Sachin)."
        }
      }
    }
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
    }
  },
  {
    "tool": "query_expenses",
    "fn": "get_expenses_by_date_range",
    "description": "Returns a QUICK 2-row expense summary split into Direct Expenses and Indirect Expenses totals. Use for: \"total expenses\", \"expense summary\", \"direct vs indirect expenses\" when the user only wants the headline numbers and is OK with a fast approximate answer. WARNING: may undercount expenses booked …",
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    ],
    "inputSchema": {
      "type": "object",
      "required": [
        "company_id",
        "ledger_search",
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
        "ledger_search": {
          "type": "string",
          "description": "The target ledger or account name to look up payouts for (e.g., Manu Seth Salary)."
        }
      }
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
  },
  {
    "tool": "get_pnl_group_totals",
    "fn": "get_pnl_group_totals",
    "description": "Returns P&L rows: Sales, Purchase, Direct/Indirect Expenses & Incomes, plus SQL-computed Total Income, Total Expenses, and Net Profit/Loss. Net Profit excludes opening/closing stock adjustments (monthly stock snapshots not yet available in Supabase). Do NOT recompute any figure. COMPANION TOOLS: al…",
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
  },
  {
    "tool": "get_sales_voucher_by_name",
    "fn": "get_sales_voucher_by_name",
    "description": "Use when the user asks to view/show/fetch a specific sales voucher by its name/number, e.g. 'show me sales voucher Riko1', 'get voucher INV-1023', 'details of voucher 5'. Returns voucher metadata (date, number, voucher type, party, GSTIN, place of supply, remarks), each line item (stock item, qty, …",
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
    }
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
  "get_credit_note_total",
  "get_credit_notes_by_party_date_range",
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
