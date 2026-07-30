/* The code → registry seed.

   These are the values the service ships with. On first boot they are INSERTed into
   agent.registry (ON CONFLICT DO NOTHING, so an admin edit is never clobbered by a redeploy).
   After that the DB is authoritative and the admin console owns them.

   Read the header of registry-store.ts for why these are a SEED and never a FALLBACK. */

import { CORE_TOOL_SPECS } from "./tools/primitives";
import { COMPUTE_METRIC_SPEC, DERIVE_SPEC, BUILD_REPORT_SPEC, SEARCH_KNOWLEDGE_SPEC, ASK_USER_SPEC, FINAL_ANSWER_SPEC } from "./tools/catalog";
import { PRICING } from "./pricing";
import { DEFAULT_BUDGETS } from "./loop";
import { METRIC_RECIPES } from "./recipes/registry";
import { REPORT_SPECS } from "./reports/registry";
import type { SeedItem } from "./registry-store";

/** Loop/runtime tunables an operator may legitimately want to change without a release.
 *  Bounds are advisory metadata for the admin UI — the service also clamps on read. */
export const CONFIG_SEED: Array<{ key: string; value: number; label: string; min: number; max: number; help: string }> = [
  { key: "max_iters", value: DEFAULT_BUDGETS.maxIters, label: "Max loop iterations", min: 4, max: 40,
    help: "Tool-use rounds before the run gives an honest partial. Raising this is the LAST lever — first remove the waste." },
  { key: "wall_clock_ms", value: DEFAULT_BUDGETS.wallClockMs, label: "Wall-clock budget (ms)", min: 30_000, max: 600_000,
    help: "Hard time limit for one run." },
  { key: "max_tokens_per_call", value: DEFAULT_BUDGETS.maxTokensPerCall, label: "Max tokens per model call", min: 512, max: 8192,
    help: "Per-turn output cap." },
  { key: "digest_max_rows", value: 12, label: "Rows shown to the model per tool result", min: 3, max: 50,
    help: "More rows = better reasoning, more tokens. The FULL result still reaches the UI." },
  { key: "kb_top_k", value: 5, label: "Knowledge-base results", min: 1, max: 20,
    help: "Passages retrieved per search_knowledge call." },
  { key: "history_turns", value: 4, label: "Conversation turns replayed", min: 0, max: 12,
    help: "Prior (question, answer) pairs seeded into a follow-up. 0 disables follow-up context." },
  { key: "journal_max_detail_rows", value: 200, label: "Rows kept per journaled tool result", min: 20, max: 1000,
    help: "MUST stay >= the card's table slice (200) or replayed runs lose visible rows." },
];

/** Everything the registry ships with, derived from the code that is live today. */
export function buildSeed(systemPromptTemplate: string): SeedItem[] {
  const items: SeedItem[] = [];

  // ── the system prompt ────────────────────────────────────────────────────
  // Stored with its ${today} / ${booksThrough} placeholders intact; the service interpolates
  // per run. An admin editing this is editing the agent's whole persona and rules, so the
  // admin UI must say so loudly.
  items.push({
    kind: "prompt", key: "system",
    value: { text: systemPromptTemplate },
    notes: "Seeded from prompt.ts. Placeholders {{today}} / {{booksThrough}} are substituted per run.",
  });

  // ── tool DESCRIPTIONS (the steering) ─────────────────────────────────────
  // Only the prose. Input schemas stay in code: they mirror deployed SQL signatures, and a DB
  // row claiming a parameter the function does not have means failed runs, not a bad label.
  for (const spec of [...CORE_TOOL_SPECS, COMPUTE_METRIC_SPEC, DERIVE_SPEC, BUILD_REPORT_SPEC, SEARCH_KNOWLEDGE_SPEC, ASK_USER_SPEC, FINAL_ANSWER_SPEC]) {
    items.push({
      kind: "tool", key: spec.name,
      value: { description: spec.description },
      notes: "Steering text only — the input schema stays in code (it mirrors the SQL signature).",
    });
  }

  // ── model pricing ────────────────────────────────────────────────────────
  for (const [modelId, rate] of Object.entries(PRICING)) {
    items.push({
      kind: "pricing", key: modelId,
      value: { input: rate.input, output: rate.output, region: "ap-south-1", verified_at: "2026-07-20" },
      notes: "USD per 1M tokens, ap-south-1 on-demand. Re-check when AWS changes prices — a stale rate is silent.",
    });
  }

  // ── metric recipes ───────────────────────────────────────────────────────
  // Fully declarative since 2026-07-28, so each one serialises as-is. Seeding them means the
  // DB is the single place a recipe is read from, and the code copy becomes the starting point
  // rather than a parallel source of truth.
  for (const r of METRIC_RECIPES) {
    items.push({
      kind: "recipe", key: r.name,
      value: r as unknown as Record<string, unknown>,
      notes: "Seeded from code. Edits are validated AND computed against real data before saving.",
    });
  }

  // ── report specs ─────────────────────────────────────────────────────────
  // Declarative, so they serialise as-is. A report of the "one primitive → projected columns →
  // optional totals" shape can then be added or retuned from the admin console with no redeploy;
  // statements needing computed subtotals still need a code builder (REPORTS-ARCHITECTURE R3).
  for (const r of REPORT_SPECS) {
    items.push({
      kind: "report", key: r.name,
      value: r as unknown as Record<string, unknown>,
      notes: "Seeded from code. Column choices are validated against reports/columns.ts, and a spec is built against real data before saving.",
    });
  }

  // ── tunables ─────────────────────────────────────────────────────────────
  for (const c of CONFIG_SEED) {
    items.push({
      kind: "config", key: c.key,
      value: { value: c.value, type: "int", min: c.min, max: c.max, label: c.label, help: c.help },
      notes: c.help,
    });
  }

  return items;
}
