/* Boot-time check that the tool surface matches the deployed SQL.

   Why this exists: the input schemas in primitives.ts and the ARG_MAP in db.ts are a hand-kept
   mirror of five Postgres function signatures that are deployed SEPARATELY (riko-aws-migration,
   applied per-environment). Nothing tied the two together, and they drifted badly — an audit on
   2026-08-05 found 15 live parameters and 4 live modes the agent could not reach, while the code's
   comments described the signatures as of 2026-07-20.

   Both directions of drift matter, and they are NOT symmetric:

     • schema/ARG_MAP claims a param the function LACKS → every call naming it FAILS. mapCall uses
       named-param notation (`p_x => $n`), so Postgres rejects the whole call rather than ignoring
       the argument. A tool that 500s on its own advertised parameter is worse than one that never
       offered it, and on a stale environment (prod's RPC bodies have lagged dev before) this is
       exactly what a deploy would produce. → FATAL.
     • the function has a param we do not expose → a capability is merely unreachable, which is
       the state this whole change set is correcting. → WARN, so the gap is visible in the boot log
       instead of needing another audit to find.

   Runs as `agent_svc`, which can read pg_catalog (SELECT on pg_proc/pg_namespace is granted to
   PUBLIC) while still having no table access on `public` — verified on dev 2026-08-06. */

import type pg from "pg";
import { CORE_TOOL_SPECS } from "./primitives";
import { ARG_MAP } from "../db";
import type { CoreToolName } from "./types";

export interface SignatureReport {
  /** ARG_MAP forwards these to params the live function does not have. Fatal (the call errors). */
  missing: { tool: string; params: string[] }[];
  /** Schema properties with no ARG_MAP entry: offered to the model, silently dropped. Fatal. */
  unwired: { tool: string; props: string[] }[];
  /** Live params the agent never offers — an unreachable capability. Informational. */
  unexposed: { tool: string; params: string[] }[];
  /** Tools whose function could not be found at all. Fatal. */
  absent: string[];
}

/** Parse `pg_get_function_arguments` output into bare parameter names.
 *  Input looks like: `p_company_id bigint, p_group_name text DEFAULT 'x'::text, …` —
 *  split on top-level commas only, since a DEFAULT can itself contain one. */
export function parseParamNames(args: string): string[] {
  const names: string[] = [];
  let depth = 0;
  let start = 0;
  let inQuote = false;
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === "'") inQuote = !inQuote;
    else if (!inQuote && (c === "(" || c === "[")) depth++;
    else if (!inQuote && (c === ")" || c === "]")) depth--;
    else if (c === "," && depth === 0 && !inQuote) {
      names.push(args.slice(start, i));
      start = i + 1;
    }
  }
  names.push(args.slice(start));
  return names
    // first token of each chunk, minus any INOUT/VARIADIC mode prefix
    .map((chunk) => chunk.trim().replace(/^(in|out|inout|variadic)\s+/i, "").split(/\s+/)[0])
    .filter(Boolean);
}

/** Compare the shipped tool surface against the live signatures. Pure, given the live map. */
export function compareSignatures(live: Map<string, string[]>): SignatureReport {
  const report: SignatureReport = { missing: [], unwired: [], unexposed: [], absent: [] };

  for (const spec of CORE_TOOL_SPECS) {
    const tool = spec.name as CoreToolName;
    const liveParams = live.get(tool);
    if (!liveParams) {
      report.absent.push(tool);
      continue;
    }
    const map = ARG_MAP[tool] ?? {};
    const schemaProps = Object.keys(
      (spec.inputSchema.json as { properties?: Record<string, unknown> }).properties ?? {},
    );
    const liveSet = new Set(liveParams);
    const forwarded = Object.values(map);

    const missing = forwarded.filter((p) => !liveSet.has(p));
    if (missing.length) report.missing.push({ tool, params: [...new Set(missing)].sort() });

    // Offered to the model but absent from ARG_MAP, so mapCall drops it: the model is invited to
    // pass something that cannot take effect, and gets a plausible answer to a different question.
    const unwired = schemaProps.filter((prop) => !(prop in map));
    if (unwired.length) report.unwired.push({ tool, props: unwired.sort() });

    // p_company_id is injected by mapCall from the run and is deliberately never exposed.
    const forwardedSet = new Set(forwarded);
    const unexposed = liveParams.filter((p) => p !== "p_company_id" && !forwardedSet.has(p));
    if (unexposed.length) report.unexposed.push({ tool, params: unexposed });
  }
  return report;
}

/** Read the live signatures of the 5 primitives. Picks the richest overload per name, matching
 *  how the backend's own catalog generator resolves overloads. */
export async function readLiveSignatures(pool: pg.Pool): Promise<Map<string, string[]>> {
  const names = CORE_TOOL_SPECS.map((s) => s.name);
  const res = await pool.query<{ proname: string; args: string }>(
    `select p.proname, pg_get_function_arguments(p.oid) as args
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = any($1::text[])`,
    [names],
  );
  const live = new Map<string, string[]>();
  for (const row of res.rows) {
    const params = parseParamNames(row.args);
    const seen = live.get(row.proname);
    if (!seen || params.length > seen.length) live.set(row.proname, params);
  }
  return live;
}

/** Boot gate. Throws when the agent advertises a parameter the deployed SQL cannot accept. */
export async function assertToolSignatures(pool: pg.Pool): Promise<SignatureReport> {
  const report = compareSignatures(await readLiveSignatures(pool));

  for (const { tool, params } of report.unexposed) {
    console.log(`[tools] ${tool}: ${params.length} live param(s) not exposed to the model: ${params.join(", ")}`);
  }
  if (report.absent.length || report.missing.length || report.unwired.length) {
    const lines = [
      ...report.absent.map((t) => `  ${t}: function not found in schema 'public'`),
      ...report.missing.map(({ tool, params }) =>
        `  ${tool}: ARG_MAP forwards ${params.join(", ")} — not in the deployed signature`),
      ...report.unwired.map(({ tool, props }) =>
        `  ${tool}: schema offers ${props.join(", ")} — no ARG_MAP entry, so it would be dropped`),
    ];
    throw new Error(
      `the tool surface does not match the deployed SQL:\n${lines.join("\n")}\n` +
        `Either deploy the current RPC bodies to this environment, or correct ` +
        `primitives.ts / db.ts ARG_MAP.`,
    );
  }
  console.log(`[tools] ${CORE_TOOL_SPECS.length} primitive signature(s) match the deployed SQL`);
  return report;
}
