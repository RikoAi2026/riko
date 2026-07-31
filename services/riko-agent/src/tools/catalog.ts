/* The full tool catalog the orchestrator sees = 5 primitives + compute_metric +
   search_knowledge + ask_user + final_answer, assembled into a Bedrock Converse
   toolConfig. company_id is in NO schema (injected server-side). */

import { CORE_TOOL_SPECS, type ToolSpec } from "./primitives";
import { recipeNames } from "../recipes/registry";
import { reportNames } from "../reports/registry";
import { DERIVE_OPS } from "../derive";

const DATE = { type: "string", description: "date, YYYY-MM-DD" };

export const COMPUTE_METRIC_SPEC: ToolSpec = {
  name: "compute_metric",
  description:
    "Compute a named CFO metric DETERMINISTICALLY (ratios, margins, totals derived by composing the 5 primitives). The arithmetic runs in code — you SELECT the metric, you never compute the number yourself. Use `as_of` for point-in-time metrics (ratios, balances, stock); `from_date`+`to_date` for period metrics (sales, profit, margins).",
  inputSchema: {
    json: {
      type: "object",
      properties: {
        name: { type: "string", enum: recipeNames(), description: "The metric to compute." },
        as_of: DATE,
        from_date: DATE,
        to_date: DATE,
      },
      required: ["name"],
    },
  },
};

export const DERIVE_SPEC: ToolSpec = {
  name: "derive",
  description:
    "Do last-mile arithmetic DETERMINISTICALLY over numbers you have ALREADY fetched. You give the operation and the `cell` ids of the inputs — the arithmetic runs in code and returns a NEW cell you can then cite. You NEVER type the resulting number yourself, and every operand MUST be a reference — you cannot pass a raw number. Two kinds are legal: a CELL id ('c3', from a compute_metric result or a previous derive), and a TABLE REF to a row you were shown (that row's 'row_ref' field plus the column, e.g. 't3.r7.amount') — use table refs to do arithmetic over individual rows instead of adding them up yourself. Use this for figures that aren't a named metric: EBITDA/EBIT/PBT (subtract), custom ratios (divide), a margin or share (percent_of), growth vs a prior period (pct_change), an average like avg debtors (average), or a collection/payment period (days_period). Chain calls for multi-step formulas (EBITDA → subtract depreciation → EBIT). Constants (×100 for %, 365 for day-counts, ÷count for averages) are built in — do not supply them.\n" +
    "• add: a+b+…  • subtract: a−b−… (ordered)  • multiply: a×b×…  • divide: a÷b  • percent_of: a as % of b  • pct_change: operands=[old,new] → % change  • average: mean  • min/max  • days_period: 365÷turnover  • per_month: an ANNUAL figure ÷ 12 (one operand) — use this for a monthly run-rate or burn rate; do NOT try to divide by 12 with 'divide', which needs two cells.\n" +
    "The `label` you give MUST describe the operation you chose. 'net of'/'less'/'minus' means op='subtract' — labelling an 'add' that way is rejected. Every result comes back with a `formula` showing the arithmetic actually performed: read it, and if it isn't what you meant, redo the call correctly rather than explaining around it.",
  inputSchema: {
    json: {
      type: "object",
      properties: {
        op: { type: "string", enum: DERIVE_OPS, description: "The arithmetic operation." },
        operands: {
          type: "array",
          items: { type: "string" },
          description: "References to the inputs — cell ids (e.g. ['c3','c5']) or table refs (e.g. ['t3.r7.amount','t3.r2.amount']). Never raw numbers. Order matters for subtract/divide/pct_change.",
        },
        label: { type: "string", description: "Human label for the result, e.g. 'EBITDA' or 'Debt-to-Equity'." },
      },
      required: ["op", "operands", "label"],
    },
  },
};

export const BUILD_REPORT_SPEC: ToolSpec = {
  name: "build_report",
  description:
    "Build a STATEMENT the user can read, download or send on — a ledger account with its voucher trail, opening balance, movement and closing. Use this when they want a party's HISTORY or a document, not a single number (a single number is compute_metric).\n" +
    "You choose the report and its COLUMNS; the figures are assembled in code from the books, so you never type a cell. Pick columns FROM THE REQUEST:\n" +
    "• Say nothing about columns and you get the conventional statement — Date, Voucher, Vch #, Debit, Credit. That is the right default and covers most asks.\n" +
    "• `add_columns` to keep that default and ADD to it — the usual case. Overdue money or collection → add due_date and days_overdue. Reconciling or tying to a closing figure → add running_balance. A statement spanning a whole GROUP rather than one party → add party_name.\n" +
    "• `columns` only when the user wants a DIFFERENT view rather than a fuller one — it replaces the default list entirely.\n" +
    "Name the party in `ledger_name` (or a group like 'Sundry Debtors' in `group`). Pass `from_date`/`to_date` when the user names a period; omit them and you get the report's natural span — for a ledger account that is the FULL history, which is what a statement usually means, and the document says so. The report appears in the side panel; in your narrative, describe what it shows and quote only figures you can cite — do not re-type the table.",
  inputSchema: {
    json: {
      type: "object",
      properties: {
        report: { type: "string", enum: reportNames(), description: "The report to build." },
        ledger_name: { type: "string", description: "The party/ledger for a single-account statement." },
        group: { type: "string", description: "A group (e.g. 'Sundry Debtors') for a statement spanning it." },
        from_date: DATE,
        to_date: DATE,
        add_columns: {
          type: "array", items: { type: "string" },
          description: "Extra columns ON TOP of the default statement. Prefer this over `columns`.",
        },
        columns: {
          type: "array", items: { type: "string" },
          description: "Replace the default column list entirely. Only when the user wants a different view.",
        },
        title: { type: "string", description: "Optional heading, e.g. 'Buy More — ledger with running balance'." },
      },
      required: ["report"],
    },
  },
};

export const SEARCH_KNOWLEDGE_SPEC: ToolSpec = {
  name: "search_knowledge",
  description:
    "Retrieve finance domain knowledge (definitions, ratio benchmarks, best practice) when the answer would be strengthened by it. Returns source passages; cite nothing you did not retrieve.",
  inputSchema: {
    json: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  },
};

export const ASK_USER_SPEC: ToolSpec = {
  name: "ask_user",
  description:
    "Ask the user ONE clarifying question, ONLY when a party/entity/period is genuinely ambiguous and you cannot resolve it from context. Pauses the run until they reply. Prefer answering from the data when you reasonably can.",
  inputSchema: {
    json: {
      type: "object",
      properties: {
        question: { type: "string" },
        options: { type: "array", items: { type: "string" } },
      },
      required: ["question"],
    },
  },
};

export const FINAL_ANSWER_SPEC: ToolSpec = {
  name: "final_answer",
  description:
    "Submit the final answer. This is the ONLY way to finish. Break the question into its aspects; mark each answered or not. For every ₹/%/ratio you state, add it to that aspect's `figures` list with the `cell` id you saw (never invent a number). Write `narrative` as clean user-facing prose: quote the numbers verbatim but do NOT print cell ids (c1, c2…) in the text — the binding lives in `figures`, not the prose. Disclose anything you could not answer in `uncovered`.",
  inputSchema: {
    json: {
      type: "object",
      properties: {
        aspects: {
          type: "array",
          items: {
            type: "object",
            properties: {
              part: { type: "string" },
              answered: { type: "boolean" },
              figures: {
                type: "array",
                items: {
                  type: "object",
                  properties: { cell: { type: "string" }, statement: { type: "string" } },
                },
              },
            },
            required: ["part", "answered"],
          },
        },
        narrative: { type: "string", description: "The user-facing answer, markdown. Clean prose only — never print cell ids (c1, c2…) in the text; the figure→cell binding lives in `figures`." },
        observation: { type: "string", description: "OPTIONAL: one genuinely useful thing you noticed in the data that the user did NOT ask about (e.g. a slowing payer, a concentration risk) — one sentence, grounded in figures you retrieved. Omit if nothing stands out; never pad." },
        follow_ups: { type: "array", items: { type: "string" }, description: "OPTIONAL: up to 3 natural next questions grounded in what you found this turn (e.g. 'Age these receivables?'). Omit if none are obviously useful." },
        charts: {
          type: "array",
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["bars", "line", "donut"] },
              dimension: { type: "string" },
              measure: { type: "string" },
              table: { type: "string" },
            },
          },
        },
        uncovered: { type: "array", items: { type: "string" } },
      },
      required: ["narrative"],
    },
  },
};

export const ALL_TOOL_SPECS: ToolSpec[] = [
  ...CORE_TOOL_SPECS,
  COMPUTE_METRIC_SPEC,
  DERIVE_SPEC,
  BUILD_REPORT_SPEC,
  SEARCH_KNOWLEDGE_SPEC,
  ASK_USER_SPEC,
  FINAL_ANSWER_SPEC,
];

/**
 * Bedrock Converse toolConfig shape.
 *
 * `descriptions` overrides the steering text per tool, from agent.registry — so an admin can
 * retune what the model is told about a tool WITHOUT a redeploy. The input SCHEMAS are never
 * overridable: they mirror deployed SQL signatures, and a registry row claiming a parameter
 * the function does not have would produce failed runs rather than a bad label.
 *
 * An unknown tool name in the override map is ignored, and a blank description falls through
 * to the shipped text — an admin cannot accidentally strip a tool of its steering.
 */
export function buildToolConfig(descriptions?: Record<string, string>, metricNames?: string[], reportNamesLive?: string[]) {
  // A registry-added recipe is unusable unless it appears in compute_metric's enum.
  const metrics = metricNames?.length ? metricNames : recipeNames();
  // Same reasoning as metrics: a registry-added REPORT is unusable unless it appears in
  // build_report's enum, so the live list has to reach the schema.
  const reports = reportNamesLive?.length ? reportNamesLive : reportNames();
  return {
    tools: ALL_TOOL_SPECS.map((t) => {
      const override = descriptions?.[t.name];
      const schema =
        t.name === "compute_metric" ? withEnum(t.inputSchema, "name", metrics)
        : t.name === "build_report" ? withEnum(t.inputSchema, "report", reports)
        : t.inputSchema;
      return {
        toolSpec: {
          name: t.name,
          description: typeof override === "string" && override.trim() ? override : t.description,
          inputSchema: schema,
        },
      };
    }),
  };
}

/** Swap one enum property for the live list (code + registry) — metrics or reports. */
function withEnum(schema: ToolSpec["inputSchema"], prop: string, values: string[]): ToolSpec["inputSchema"] {
  const j = schema.json as { properties?: Record<string, Record<string, unknown>> };
  if (!j?.properties?.[prop]) return schema;
  return { json: { ...j, properties: { ...j.properties, [prop]: { ...j.properties[prop], enum: values } } } } as ToolSpec["inputSchema"];
}

export const CORE_TOOL_NAME_SET = new Set(CORE_TOOL_SPECS.map((t) => t.name));
