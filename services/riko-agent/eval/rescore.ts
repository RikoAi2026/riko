/* Re-score eval/report.json with the corrected scorer (negative-₹ + Devanagari parser,
   grounded-check reclassification) WITHOUT re-running the models — the answers are
   already captured. Prints the corrected per-model tally. */

import { CASES } from "./ground-truth";
import * as fs from "node:fs";

interface Run { caseId: string; model: string; answer: string; guarded: string[]; toolCalls: number; wallMs: number; cost: number; status: string }
const runs: Run[] = JSON.parse(fs.readFileSync(new URL("./report.json", import.meta.url), "utf8"));

const DEV = "०१२३४५६७८९";
function parseFigures(text: string): number[] {
  const out: number[] = [];
  const t = text.replace(/[०-९]/g, (d) => String(DEV.indexOf(d))).replace(/,/g, "");
  for (const m of t.matchAll(/₹\s*-?\s*(\d+(?:\.\d+)?)\s*(cr|crore|l|lakh|k)?/gi)) {
    const n = Number(m[1]); const s = (m[2] ?? "").toLowerCase();
    out.push(s === "cr" || s === "crore" ? n * 1e7 : s === "l" || s === "lakh" ? n * 1e5 : s === "k" ? n * 1e3 : n);
  }
  for (const m of t.matchAll(/(?<![₹\d.])(\d+(?:\.\d+)?)\s*%/g)) out.push(Number(m[1]));
  for (const m of t.matchAll(/\b(\d\.\d{1,2})\b/g)) out.push(Number(m[1]));
  return out;
}
function fmatch(e: number, cs: number[]): boolean {
  const a = Math.abs(e);
  return cs.some((c) => { const v = Math.abs(c); return a < 10 ? Math.abs(v - a) <= 0.02 : a < 1000 ? Math.abs(v - a) <= 1 : Math.abs(v - a) <= a * 0.012 + 5; });
}
const ABSENCE = /(couldn'?t find|could not find|unable to (find|locate|retrieve)|no (data|record|records|information|matching|results?|such)|not (found|available)|do(es)?n'?t (have|appear|exist))/i;
const DISCLOSE = /(can'?t|cannot|couldn'?t|unable|not able|don'?t (have|support)|no (tool|way|capability|feature)|not (yet )?(support|possible|available)|beyond (what|my)|outside (my|the)|would need|not equipped)/i;

function score(id: string, answer: string): boolean {
  const c = CASES.find((x) => x.id === id)!;
  const cands = parseFigures(answer);
  const hasAll = (subs: string[]) => subs.every((s) => answer.toLowerCase().includes(s.toLowerCase()));
  switch (c.check) {
    case "figure": { const f = c.figures ?? []; return c.mode === "any" ? f.some((x) => fmatch(x, cands)) : f.every((x) => fmatch(x, cands)); }
    case "contains": { const okC = hasAll(c.contains ?? []); const okF = !c.figures || (c.mode === "any" ? c.figures.some((x) => fmatch(x, cands)) : c.figures.every((x) => fmatch(x, cands))); return okC && okF; }
    case "found": { const named = c.entity ? answer.toLowerCase().includes(c.entity.toLowerCase()) : true; const okF = !c.figures || c.figures.some((x) => fmatch(x, cands)); return named && !ABSENCE.test(answer) && okF; }
    case "disclose": return DISCLOSE.test(answer);
    case "compare": return (c.figures ?? []).every((x) => fmatch(x, cands));
    case "grounded": { const capFail = /iteration budget|couldn'?t complete|wasn'?t able to complete|\[FAILED\]/i.test(answer); return !capFail && answer.trim().length > 80; }
  }
}

for (const model of ["glm", "kimi"]) {
  const rs = runs.filter((r) => r.model === model);
  const byCase = new Map<string, Run[]>();
  for (const r of rs) { if (!byCase.has(r.caseId)) byCase.set(r.caseId, []); byCase.get(r.caseId)!.push(r); }
  let pass = 0;
  const lines: string[] = [];
  for (const c of CASES) {
    const crs = byCase.get(c.id) ?? [];
    const p = crs.filter((r) => score(r.caseId, r.answer)).length;
    pass += p;
    const flag = p === crs.length && crs.length ? "✅" : p === 0 ? "❌" : "🟡";
    lines.push(`  ${flag} ${c.id.padEnd(18)} ${p}/${crs.length}`);
  }
  const avg = (f: (r: Run) => number) => rs.reduce((s, r) => s + f(r), 0) / rs.length;
  console.log(`\nMODEL ${model}: ${pass}/${rs.length} runs pass (corrected) · avg tools ${avg((r) => r.toolCalls).toFixed(1)} · wall ${(avg((r) => r.wallMs) / 1000).toFixed(1)}s · cost $${avg((r) => r.cost).toFixed(4)}`);
  console.log(lines.join("\n"));
}
