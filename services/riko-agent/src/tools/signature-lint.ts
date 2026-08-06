/* Boot-time reconciliation of the tool surface against the deployed SQL — report and ADAPT,
   never refuse to start.

   Why this exists: the input schemas in primitives.ts and the ARG_MAP in db.ts are a hand-kept
   mirror of five Postgres function signatures that are deployed SEPARATELY (riko-aws-migration,
   applied per-environment). Nothing tied the two together, and they drifted badly — an audit on
   2026-08-05 found 15 live parameters and 4 live modes the agent could not reach, while the code's
   comments described the signatures as of 2026-07-20. Prod has lagged dev before (34/122 chat RPC
   bodies stale at one audit), so a release WILL sometimes meet an older signature.

   The two directions of drift are not symmetric:

     • we forward a param the function LACKS → that call errors. mapCall uses named-param notation
       (`p_x => $n`), so Postgres rejects the whole call rather than ignoring the argument. So the
       param is PRUNED here at boot: dropped from the tool schema the model is shown and from the
       ARG_MAP that would forward it. The tool keeps working without that one capability instead of
       failing every time the model reaches for it.
     • the function has a param we do not expose → a capability is merely unreachable. Reported.

   This deliberately does NOT throw, and an earlier draft that did was wrong. `remote-deploy-agent.sh`
   health-gates the swap and self-rolls-back, and the prod pipeline then smokes a real run — so a
   fatal check turns "one capability degrades" into "the whole release rolls back", including
   unrelated changes in it. The bounded outcome is better: executeTool already returns a failed tool
   call to the model as a result it can route around, so drift costs some questions, not the chat.
   Even a FAILURE OF THIS CHECK ITSELF (no pg_catalog access, a dead pool) must not stop boot.

   Loudness is the point instead: a banner in the boot log, and `drift` in /health so monitoring
   sees it without reading logs. Note the schema-property-with-no-ARG_MAP-entry case is NOT checked
   here — it cannot vary by environment, so it is a unit test (primitive-surface.test.ts), not a
   runtime concern.

   Runs as `agent_svc`, which can read pg_catalog (SELECT on pg_proc/pg_namespace is granted to
   PUBLIC) while still having no table access on `public` — verified on dev 2026-08-06. */

import type pg from "pg";
import { CORE_TOOL_SPECS, type ToolSpec } from "./primitives";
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

/** What the environment could not support, after pruning — the shape /health exposes. */
export interface ToolDrift {
  checked: boolean;              // false when the check itself could not run
  reason?: string;               // why it could not run
  /** agent arg names dropped per tool because the deployed function has no such param. */
  pruned: { tool: string; args: string[] }[];
  /** live params this build does not offer (informational — a capability gap, not a fault). */
  unexposed: { tool: string; params: string[] }[];
  absent: string[];
}

/** Drop every arg the deployed function cannot accept, from BOTH the schema the model is shown and
 *  the ARG_MAP that forwards it. Mutates the surface in place on purpose: it is the single definition
 *  of what the agent can do, and a parallel "effective surface" would be one more thing to drift.
 *  `specs`/`argMap` are injectable so a test can prune copies instead of the live singletons.
 *  Returns what was removed, per tool, using the agent-facing arg names. */
export function pruneMissing(
  missing: SignatureReport["missing"],
  specs: ToolSpec[] = CORE_TOOL_SPECS,
  argMap: Record<string, Record<string, string>> = ARG_MAP,
): { tool: string; args: string[] }[] {
  const pruned: { tool: string; args: string[] }[] = [];
  for (const { tool, params } of missing) {
    const map = argMap[tool];
    if (!map) continue;
    const spec = specs.find((s) => s.name === tool);
    const dead = new Set(params);
    const args = Object.keys(map).filter((arg) => dead.has(map[arg]));
    for (const arg of args) {
      delete map[arg];
      const json = spec?.inputSchema.json as
        { properties?: Record<string, unknown>; required?: string[] } | undefined;
      if (json?.properties) delete json.properties[arg];
      // A pruned arg must not stay REQUIRED, or the model cannot form a legal call at all.
      if (json?.required) json.required = json.required.filter((r) => r !== arg);
    }
    if (args.length) pruned.push({ tool, args });
  }
  return pruned;
}

/** Reconcile the tool surface with the deployed SQL. Never throws; returns what it had to give up. */
export async function reconcileToolSignatures(pool: pg.Pool): Promise<ToolDrift> {
  let report: SignatureReport;
  try {
    report = compareSignatures(await readLiveSignatures(pool));
  } catch (e) {
    // No pg_catalog access, no pool, anything: boot anyway with the shipped surface. Booting with an
    // unverified surface costs at worst some failed tool calls; not booting costs the whole chat.
    const reason = (e as Error).message;
    console.error(
      `[tools] ⚠ could not verify the primitive signatures against the database (${reason}). ` +
      `Continuing with the shipped tool surface — if this environment's RPC bodies are older, ` +
      `calls naming a newer parameter will fail individually.`,
    );
    return { checked: false, reason, pruned: [], unexposed: [], absent: [] };
  }

  for (const { tool, params } of report.unexposed) {
    console.log(`[tools] ${tool}: ${params.length} live param(s) not exposed to the model: ${params.join(", ")}`);
  }

  const pruned = pruneMissing(report.missing);
  if (pruned.length || report.absent.length) {
    /* LOUD, and phrased for whoever reads it at 2am: what the environment is missing, what the agent
       gave up as a result, and the one action that fixes it. This is the notification that replaces
       the old fatal throw — the release still ships. */
    console.error("[tools] ⚠⚠ SIGNATURE DRIFT — this environment's RPC bodies are older than this build.");
    for (const t of report.absent) {
      console.error(`[tools]   ${t}: FUNCTION NOT FOUND in schema 'public' — every call to it will fail.`);
    }
    for (const { tool, args } of pruned) {
      console.error(`[tools]   ${tool}: dropped ${args.join(", ")} from the tool surface (not in the deployed function).`);
    }
    console.error(
      "[tools] The agent is running with a REDUCED surface: those questions degrade, the rest work. " +
      "Fix by deploying the current RPC bodies to this environment (docs/architecture/rpc-semantics.md " +
      "§Signatures), then restart riko-agent. Drift is also reported at /health.",
    );
  } else {
    console.log(`[tools] ${CORE_TOOL_SPECS.length} primitive signature(s) match the deployed SQL`);
  }
  return { checked: true, pruned, unexposed: report.unexposed, absent: report.absent };
}
