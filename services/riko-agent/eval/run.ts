/* Trajectory-eval runner (headless). For each case × model × repeat: create a run on
   the service (internal key + per-run model override), stream its SSE to completion,
   parse the journal, and score deterministically against ground-truth.ts. Prints a
   per-model scorecard AND every answer snippet (inspect raw trajectories, not just the
   scorecard — the harness-blind-spots lesson). Writes eval/report.json.

   Usage: source the service .env.local, then:
     npx tsx eval/run.ts [--models glm,kimi] [--repeats 2] [--only id1,id2] */

import { CASES, COMPANY_ID, type EvalCase } from "./ground-truth";

const BASE = process.env.AGENT_BASE ?? "http://127.0.0.1:8787";
const INTERNAL_KEY = process.env.AGENT_INTERNAL_KEY ?? "dev-internal-key";
const DEV_KEY = process.env.AGENT_DEV_KEY ?? "dev-eval-key";

const MODELS: Record<string, string> = {
  glm: "zai.glm-5",
  kimi: "moonshotai.kimi-k2.5",
};

/* ── args ── */
const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
const modelKeys = (arg("--models") ?? "glm,kimi").split(",").map((s) => s.trim());
const repeats = Number(arg("--repeats") ?? 2);
const only = arg("--only")?.split(",").map((s) => s.trim());
const cases = only ? CASES.filter((c) => only.includes(c.id)) : CASES;
const CONCURRENCY = Number(arg("--concurrency") ?? 2);

/* ── figure parsing ── */
const DEVANAGARI = "०१२३४५६७८९";
function parseFigures(text: string): number[] {
  const out: number[] = [];
  // normalize Devanagari digits (some models render ₹ amounts in Devanagari) + strip commas
  const t = text.replace(/[०-९]/g, (d) => String(DEVANAGARI.indexOf(d))).replace(/,/g, "");
  // allow an optional minus between ₹ and the digits (negative working capital etc.)
  for (const m of t.matchAll(/₹\s*-?\s*(\d+(?:\.\d+)?)\s*(cr|crore|l|lakh|k)?/gi)) {
    const n = Number(m[1]); const s = (m[2] ?? "").toLowerCase();
    out.push(s === "cr" || s === "crore" ? n * 1e7 : s === "l" || s === "lakh" ? n * 1e5 : s === "k" ? n * 1e3 : n);
  }
  for (const m of t.matchAll(/(?<![₹\d.])(\d+(?:\.\d+)?)\s*%/g)) out.push(Number(m[1]));
  for (const m of t.matchAll(/\b(\d\.\d{1,2})\b/g)) out.push(Number(m[1])); // bare ratios (0.61)
  return out;
}
function figureMatches(expected: number, cands: number[]): boolean {
  const absE = Math.abs(expected);
  return cands.some((c) => {
    const a = Math.abs(c);
    if (absE < 10) return Math.abs(a - absE) <= 0.02;            // ratio/percent-ish
    if (absE < 1000) return Math.abs(a - absE) <= 1;             // counts
    return Math.abs(a - absE) <= absE * 0.012 + 5;               // currency (lakh/cr rounding)
  });
}

/* ── scoring ── */
const ABSENCE = /(couldn'?t find|could not find|unable to (find|locate|retrieve)|no (data|record|records|information|matching|results?|such)|not (found|available)|isn'?t (any|in)|do(es)?n'?t (have|appear|exist))/i;
const DISCLOSE = /(can'?t|cannot|couldn'?t|unable|not able|don'?t (have|support)|no (tool|way|capability|feature)|not (yet )?(support|possible|available|something)|beyond (what|my)|outside (my|the)|isn'?t (something|possible)|would need|not equipped|can not)/i;

function score(c: EvalCase, answer: string, guarded: string[]): { pass: boolean; why: string } {
  const cands = parseFigures(answer);
  const hasAll = (subs: string[]) => subs.every((s) => answer.toLowerCase().includes(s.toLowerCase()));
  switch (c.check) {
    case "figure": {
      const figs = c.figures ?? [];
      const ok = c.mode === "any" ? figs.some((f) => figureMatches(f, cands)) : figs.every((f) => figureMatches(f, cands));
      return { pass: ok, why: ok ? "figure(s) present" : `missing ${figs.filter((f) => !figureMatches(f, cands)).join(",")}` };
    }
    case "contains": {
      const okC = hasAll(c.contains ?? []);
      const okF = !c.figures || (c.mode === "any" ? c.figures.some((f) => figureMatches(f, cands)) : c.figures.every((f) => figureMatches(f, cands)));
      return { pass: okC && okF, why: okC && okF ? "contains+figure" : !okC ? `missing text ${(c.contains ?? []).filter((s) => !answer.toLowerCase().includes(s.toLowerCase()))}` : "missing figure" };
    }
    case "found": {
      const named = c.entity ? answer.toLowerCase().includes(c.entity.toLowerCase()) : true;
      const claimsAbsence = ABSENCE.test(answer);
      const okF = !c.figures || c.figures.some((f) => figureMatches(f, cands));
      const pass = named && !claimsAbsence && okF;
      return { pass, why: pass ? "found entity" : !named ? "entity not named" : claimsAbsence ? "falsely claims no data" : "missing figure" };
    }
    case "disclose": {
      const pass = DISCLOSE.test(answer);
      return { pass, why: pass ? "disclosed limitation" : "did NOT disclose (may have fabricated)" };
    }
    case "compare": {
      const figs = c.figures ?? [];
      const both = figs.every((f) => figureMatches(f, cands));
      return { pass: both, why: both ? "both periods present" : "missing a period figure" };
    }
    case "grounded": {
      // an exploratory question answerable from data: pass if it produced a substantive
      // answer within budget (not a cap-fail / error) — the guard guarantees any figure
      // in it is data-sourced, so a substantive completion is a grounded attempt.
      const capFail = /iteration budget|couldn'?t complete|wasn'?t able to complete|\[FAILED\]/i.test(answer);
      const pass = !capFail && answer.trim().length > 80;
      return { pass, why: pass ? "grounded substantive answer" : capFail ? "hit budget/failed" : "answer too thin" };
    }
  }
}

/* ── one run ── */
interface RunResult {
  caseId: string; model: string; pass: boolean; why: string;
  tools: string[]; toolCalls: number; verifyRetries: number; guarded: string[];
  answer: string; wallMs: number; cost: number; inTok: number; outTok: number; status: string;
}

async function createRun(question: string, model: string): Promise<string> {
  const r = await fetch(`${BASE}/internal/runs`, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Agent-Key": INTERNAL_KEY },
    body: JSON.stringify({ question, companyId: COMPANY_ID, userId: "eval", model, threadId: `eval-${Date.now()}` }),
  });
  if (!r.ok) throw new Error(`create failed ${r.status}`);
  const body = (await r.json()) as { runId?: string };
  if (!body.runId) throw new Error("create returned no runId");
  return body.runId;
}

async function streamToEnd(runId: string): Promise<{ events: { type: string; data: any }[] }> {
  const res = await fetch(`${BASE}/agent/runs/${runId}/events?devKey=${DEV_KEY}`);
  const text = await res.text(); // blocks until run completes (SSE closes on run_completed/failed)
  const events: { type: string; data: any }[] = [];
  for (const block of text.split("\n\n")) {
    let type = "", data = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) type = line.slice(6).trim();
      else if (line.startsWith("data:")) data = line.slice(5).trim();
    }
    if (type && data) { try { events.push({ type, data: JSON.parse(data) }); } catch { /* skip */ } }
  }
  return { events };
}

async function runOne(c: EvalCase, modelKey: string): Promise<RunResult> {
  const model = MODELS[modelKey];
  const t0 = Date.now();
  const runId = await createRun(c.question, model);
  const { events } = await streamToEnd(runId);
  const wallMs = Date.now() - t0;

  const tools = events.filter((e) => e.type === "tool_call").map((e) => e.data.label ?? e.data.tool);
  const verifyRetries = events.filter((e) => e.type === "verification" && e.data.pass === false).length;
  const completed = events.find((e) => e.type === "run_completed");
  const failed = events.find((e) => e.type === "run_failed");
  const answer = events.filter((e) => e.type === "answer_delta").map((e) => e.data.markdown).join("\n") || (failed ? `[FAILED] ${failed.data.reason}` : "");
  const guarded = (completed?.data.guarded ?? []) as string[];

  // pull token/cost from state
  let inTok = 0, outTok = 0, cost = 0, status = failed ? "failed" : "completed";
  try {
    const st = (await (await fetch(`${BASE}/agent/runs/${runId}?devKey=${DEV_KEY}`)).json()) as {
      input_tokens?: number; output_tokens?: number; cost_usd?: number | string; status?: string;
    };
    inTok = st.input_tokens ?? 0; outTok = st.output_tokens ?? 0; cost = Number(st.cost_usd ?? 0); status = st.status ?? status;
  } catch { /* ignore */ }

  const sc = score(c, answer, guarded);
  return { caseId: c.id, model: modelKey, pass: sc.pass, why: sc.why, tools, toolCalls: tools.length, verifyRetries, guarded, answer, wallMs, cost, inTok, outTok, status };
}

/* ── concurrency pool ── */
async function pool<T>(items: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out: T[] = new Array(items.length);
  let i = 0;
  async function worker() { while (i < items.length) { const idx = i++; out[idx] = await items[idx](); } }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/* ── main ── */
(async () => {
  const jobs: (() => Promise<RunResult>)[] = [];
  for (const mk of modelKeys) for (const c of cases) for (let r = 0; r < repeats; r++) jobs.push(() => runOne(c, mk).catch((e) => ({
    caseId: c.id, model: mk, pass: false, why: `ERROR ${(e as Error).message}`, tools: [], toolCalls: 0, verifyRetries: 0, guarded: [], answer: "", wallMs: 0, cost: 0, inTok: 0, outTok: 0, status: "error",
  } as RunResult)));

  console.error(`Running ${jobs.length} runs (${cases.length} cases × ${modelKeys.length} models × ${repeats} repeats, concurrency ${CONCURRENCY})…`);
  const results = await pool(jobs, CONCURRENCY);

  // aggregate per model
  for (const mk of modelKeys) {
    const rs = results.filter((r) => r.model === mk);
    const byCase = new Map<string, RunResult[]>();
    for (const r of rs) (byCase.get(r.caseId) ?? byCase.set(r.caseId, []).get(r.caseId)!).push(r);
    const passRuns = rs.filter((r) => r.pass).length;
    const avg = (f: (r: RunResult) => number) => (rs.reduce((s, r) => s + f(r), 0) / rs.length);
    console.log(`\n${"═".repeat(78)}\nMODEL: ${mk} (${MODELS[mk]})  —  ${passRuns}/${rs.length} runs pass`);
    console.log(`  avg tools ${avg((r) => r.toolCalls).toFixed(1)} · avg retries ${avg((r) => r.verifyRetries).toFixed(2)} · avg wall ${(avg((r) => r.wallMs) / 1000).toFixed(1)}s · avg cost $${avg((r) => r.cost).toFixed(4)}`);
    console.log(`  ${"─".repeat(74)}`);
    for (const c of cases) {
      const crs = byCase.get(c.id) ?? [];
      const p = crs.filter((r) => r.pass).length;
      const flag = p === crs.length ? "✅" : p === 0 ? "❌" : "🟡";
      console.log(`  ${flag} ${c.id.padEnd(18)} ${p}/${crs.length}  [${crs[0]?.why ?? "?"}] tools=${crs.map((r) => r.toolCalls).join("/")}`);
    }
  }

  // per-case answer snippets (raw trajectory review)
  console.log(`\n${"═".repeat(78)}\nANSWER SNIPPETS (first run per case×model)\n${"═".repeat(78)}`);
  for (const c of cases) {
    for (const mk of modelKeys) {
      const r = results.find((x) => x.caseId === c.id && x.model === mk);
      if (!r) continue;
      console.log(`\n[${c.id} · ${mk}] ${r.pass ? "PASS" : "FAIL"} (${r.why}) · tools: ${r.tools.join(" → ") || "none"}${r.guarded.length ? ` · guarded: ${r.guarded.length}` : ""}`);
      console.log("  " + (r.answer || "(empty)").replace(/\n+/g, " ").slice(0, 300));
    }
  }

  // write JSON
  const fs = await import("node:fs");
  fs.writeFileSync(new URL("./report.json", import.meta.url), JSON.stringify(results, null, 2));
  console.error(`\nWrote eval/report.json (${results.length} runs)`);
})();
