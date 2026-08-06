/* Postgres access for the 5 Tier-0 primitives.

   The orchestrator calls tools with clean agent-facing arg names (nature/grain/
   from_date/…). This layer maps them to the RPCs' positional/named params and — the
   security-critical part — FORCES p_company_id from the run (never from the model;
   company_id is absent from every tool schema). SQL uses named-param notation so we
   pass only the provided args and let the RPC defaults cover the rest. */

import pg from "pg";
import type { CoreToolName, PrimitiveRow } from "./tools/types";
import type { RunTool } from "./recipes/evaluate";

/** agent arg name → RPC param name, per tool. Only these keys are ever forwarded;
 *  anything else the model sends is dropped (allowlist). p_company_id is NOT here —
 *  it is injected separately and can never be model-supplied. */
export const ARG_MAP: Record<CoreToolName, Record<string, string>> = {
  get_nature: {
    nature: "p_nature", grain: "p_grain", mode: "p_mode",
    from_date: "p_from_date", to_date: "p_to_date",
  },
  get_group: {
    group_name: "p_group_name", party_name: "p_party_name", min_amount: "p_min_amount",
    max_amount: "p_max_amount", min_days_overdue: "p_min_days_overdue",
    as_of: "p_as_of", limit: "p_limit", mode: "p_mode",
    from_date: "p_from_date", to_date: "p_to_date",
  },
  get_ledger: {
    ledger_name: "p_ledger_name", group: "p_group", mode: "p_mode", only_open: "p_only_open",
    text: "p_text", limit: "p_limit", offset: "p_offset", ledger_id: "p_ledger_id", as_of: "p_as_of",
    from_date: "p_from_date", to_date: "p_to_date",
  },
  get_voucher: {
    voucher_type: "p_voucher_type", group_by: "p_group_by", party_name: "p_party_name",
    state_name: "p_state_name", mode: "p_mode", ref: "p_ref", text: "p_text",
    min_amount: "p_min_amount", max_amount: "p_max_amount", limit: "p_limit",
    offset: "p_offset", from_date: "p_from_date", to_date: "p_to_date",
  },
  get_stock: {
    mode: "p_mode", item: "p_item", party_name: "p_party_name", stock_group: "p_stock_group",
    group_by: "p_group_by", days: "p_days", limit: "p_limit",
    from_date: "p_from_date", to_date: "p_to_date",
  },
};

export interface MappedCall {
  sql: string;
  values: unknown[];
}

/** Pure: agent args → parameterized `select * from fn(...)` with company_id forced.
 *  Unit-tested without a DB. Throws on an unknown tool. */
export function mapCall(
  tool: CoreToolName,
  agentArgs: Record<string, unknown>,
  companyId: number,
): MappedCall {
  const map = ARG_MAP[tool];
  if (!map) throw new Error(`unknown tool ${tool}`);
  // company_id is always $1, forced from the run.
  const parts = ["p_company_id => $1"];
  const values: unknown[] = [companyId];
  for (const [agentKey, rpcParam] of Object.entries(map)) {
    const v = agentArgs[agentKey];
    if (v === undefined || v === null) continue;
    values.push(v);
    parts.push(`${rpcParam} => $${values.length}`);
  }
  return { sql: `select * from ${tool}(${parts.join(", ")})`, values };
}

export function makePool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    ssl: { rejectUnauthorized: false }, // RDS requires SSL; dev cert not pinned (P5: pin CA)
    max: 8,
    statement_timeout: 15_000,
    idleTimeoutMillis: 30_000,
  });
  return pool;
}

/* ── the tenant's own name for its books ──────────────────────────────────────
   Display only: it is the header of every statement the agent builds ("Bandra Soap Pvt Ltd" rather
   than "company 77"). Not a tool and not reachable by the model — `companies` is outside the
   5-primitive surface, and this reads exactly one column of exactly the run's own row.

   A lookup failure degrades to the id: a header is never worth failing a run over. Cached per
   process because a company is not renamed mid-run, and this would otherwise be a query per turn. */
const nameCache = new Map<number, string>();

/** The company's name, or `company <id>` when it cannot be read. Never throws. */
export async function companyLabel(pool: pg.Pool, companyId: number): Promise<string> {
  const cached = nameCache.get(companyId);
  if (cached) return cached;
  try {
    const res = await pool.query<{ name: string | null }>(
      "select name from companies where id = $1",
      [companyId],
    );
    const name = res.rows[0]?.name?.trim();
    if (name) {
      nameCache.set(companyId, name);
      return name;
    }
  } catch (e) {
    console.error(`[db] could not read the name of company ${companyId}: ${(e as Error).message}`);
  }
  return `company ${companyId}`;
}

/** A pg-backed RunTool bound to one tenant's company_id. */
export function makeRunTool(pool: pg.Pool, companyId: number): RunTool {
  return async (tool: CoreToolName, args: Record<string, unknown>): Promise<PrimitiveRow[]> => {
    const { sql, values } = mapCall(tool, args, companyId);
    const res = await pool.query(sql, values);
    return res.rows as PrimitiveRow[];
  };
}
