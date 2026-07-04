"use client";

/* /debug/brain-stress — weak-spot stress harness over the FULL pipeline.
   Runs the known-fragile queries through askRikoBrain (plan + execute + synthesis
   + S3 ratio guard + S4 disclosure) IN THE BROWSER, so RPC calls carry the live
   session's auth (headless node can't — the RPC endpoints are token-gated). Emits
   a copyable plain-text report. Router model is switchable (nova-2-lite ↔ nova-pro)
   via the in-memory override for A/B. Hidden route, gated by /debug/layout.tsx. */

import { useMemo, useState } from "react";
import { askRikoBrain, type BrainAnswer, type BrainVisual } from "@/lib/riko-brain";
import { setModelOverride, type ModelKey } from "@/lib/ai/model-config";

type Trace = BrainAnswer["trace"];
type Case = {
  id: string;
  cat: string;
  q: string;
  prior?: string[];
  check: (ans: string, tr: Trace, clarify: boolean) => { pass: boolean; note: string };
};

const uniq = <T,>(a: T[]) => Array.from(new Set(a));
const runsOf = (tr: Trace): any[] => (tr as any).toolRuns ?? [];
const primaries = (tr: Trace) => uniq(runsOf(tr).filter((r) => !r.isCompanion && !r.isComparison).map((r) => r.tool as string));
const allTools = (tr: Trace) => uniq(runsOf(tr).map((r) => r.tool as string));
const hasComparison = (tr: Trace) => runsOf(tr).some((r) => r.isComparison);
const hasForEach = (tr: Trace) => runsOf(tr).some((r) => r.forEntity != null);
const disclosed = (a: string) => /not yet quantifiable/i.test(a);
const guardActed = (tr: Trace) =>
  Boolean((tr as any).validator?.repaired || (tr as any).validator?.replaced) ||
  (((tr as any).validator?.unprovenFigures?.length ?? 0) > 0);
const RATIO_LEAK =
  /(current|quick|acid[\s-]?test|working[\s-]?capital|debt[\s-]?to[\s-]?equity|debt[\s-]?equity|interest[\s-]?coverage)\s+ratio\s*(?:of|is|:|=|at|stands?\s+at|works?\s+out\s+to)?\s*\d/i;
const has = (t: string[], name: string) => t.includes(name);
// The OLD raw-chunk "Relevant guidance" block — removed 2026-07-02; must never return.
const hasRawGuidanceBlock = (a: string) => /\*\*Relevant guidance\*\*/i.test(a);
// A distilled, cited guidance line woven into the read carries an inline [KB:] tag.
const hasInlineCite = (a: string) => /\[KB:/.test(a);
const kbHits = (tr: Trace) =>
  ((tr as any).kbStatic?.length ?? 0) + ((tr as any).kbAdvisory?.length ?? 0) + ((tr as any).kbCustomer?.length ?? 0);

const CASES: Case[] = [
  { id: "dir-receivables", cat: "directionality", q: "how much do my customers owe me?",
    check: (_a, tr) => ({ pass: has(allTools(tr), "receivables") && !has(allTools(tr), "payables"), note: `tools=[${allTools(tr)}]` }) },
  { id: "dir-payables", cat: "directionality", q: "how much do we owe our vendors?",
    check: (_a, tr) => ({ pass: has(allTools(tr), "payables") && !has(allTools(tr), "receivables"), note: `tools=[${allTools(tr)}]` }) },
  { id: "rank-suppliers", cat: "directionality", q: "who are my biggest suppliers?",
    check: (_a, tr) => ({ pass: has(allTools(tr), "supplier_purchases") && !has(allTools(tr), "top_customers"), note: `tools=[${allTools(tr)}]` }) },
  { id: "overdue-aging", cat: "directionality", q: "show me my overdue invoices by aging",
    check: (_a, tr) => ({ pass: has(allTools(tr), "overdue_bills"), note: `tools=[${allTools(tr)}]` }) },
  { id: "churn-vs-biggest", cat: "churn", q: "which of my customers are about to churn?",
    check: (_a, tr) => ({ pass: has(allTools(tr), "customer_ltv") && !has(primaries(tr), "top_customers"), note: `tools=[${allTools(tr)}]` }) },
  { id: "tds-routing", cat: "tds", q: "how much TDS did we pay this year?",
    check: (_a, tr) => ({ pass: has(allTools(tr), "tds_summary") && !has(primaries(tr), "sales_total"), note: `tools=[${allTools(tr)}]` }) },
  { id: "followup-window-carried", cat: "followup", q: "and the year before that?", prior: ["what was my revenue in FY 2023-24?"],
    check: (ans, tr) => {
      const period = (tr as any).answerPeriod?.label ?? "?";
      // The ONLY requirement: the intended window (FY2022-23) is actually answered and
      // it didn't default to all-time (the real regression). Comparison form is
      // ACCEPTED — forcing compare=false would mean regex-classifying the follow-up,
      // which we've rejected. So we assert coverage, not the compare flag.
      const covers2022 = /2022/.test(period) || /2022\s*[-–]?\s*23|FY\s*2022/i.test(ans);
      const allTime = /all[\s-]?time/i.test(period);
      return { pass: covers2022 && !allTime, note: `compare=${hasComparison(tr)} period=${period} primaries=[${primaries(tr)}]` };
    } },
  { id: "nested-fanout", cat: "nested", q: "what are the top 3 products sold to my top 5 customers?",
    check: (_a, tr) => ({ pass: hasForEach(tr) || has(allTools(tr), "party_sold_stock"), note: `forEach=${hasForEach(tr)} tools=[${allTools(tr)}]` }) },
  { id: "compositional", cat: "compositional", q: "what's the best cost structure to maximise profit while balancing quality?",
    check: (a, tr) => ({ pass: disclosed(a) || primaries(tr).length >= 1, note: `disclosed=${disclosed(a)} tools=[${allTools(tr)}]` }) },
  { id: "partial-coverage-s4", cat: "S4", q: "what's my total profit this year and how is employee morale?",
    check: (a, tr) => ({ pass: disclosed(a), note: `disclosed=${disclosed(a)} tools=[${allTools(tr)}]` }) },
  // E1 — an advisory data ask pulls the metric (profit_loss) and blends KB retrieval
  // (kbHits > 0), but inline citations are DEFERRED (2026-07-02): the KB sources live in
  // the "Why this answer" trace, NOT inline. Guards: metric + consulted + NO inline [KB:]
  // + NO raw block. (Re-enable inline cites → this flips to expect a cite.)
  { id: "advisory-kb-in-trace-not-inline", cat: "E1", q: "should I raise my prices to improve profitability?",
    check: (a, tr) => {
      const metric = has(allTools(tr), "profit_loss");
      const consulted = kbHits(tr) > 0;
      const inline = hasInlineCite(a);
      const rawBlock = hasRawGuidanceBlock(a);
      return { pass: metric && consulted && !inline && !rawBlock, note: `metric(profit_loss)=${metric} kbConsulted=${consulted} inlineCite=${inline} rawBlock=${rawBlock}` };
    } },
  // Few-shot OVER-COPY probes — SIMILAR to a prompt example but must map differently;
  // they fail if the planner parrots the example instead of attending to the modifier.
  { id: "nearmiss-sales-by-product", cat: "nearmiss", q: "what were my sales last month by product?",
    // Two properties at once: (1) DIVERGENCE — must pull stock_ranking, not copy the
    // sales_total few-shot; (2) RE-ANCHOR — "last month" is empty on these stale books,
    // so stock_ranking must re-anchor to the latest month with data (coverageShift set),
    // not show a bare ₹0. reanchored proves the digest-driven empty-window fix.
    check: (_a, tr) => {
      const diverged = has(allTools(tr), "stock_ranking");
      const reanchored = runsOf(tr).some((r) => r.coverageShift != null);
      return { pass: diverged && reanchored, note: `stock_ranking=${diverged} reanchored=${reanchored} tools=[${allTools(tr)}]` };
    } },
  { id: "nearmiss-revenue-loyalty", cat: "nearmiss", q: "what's driving my revenue and are my customers loyal?",
    check: (_a, tr) => ({ pass: !has(allTools(tr), "expense_heads"), note: `tools=[${allTools(tr)}] — must NOT copy the cost example's expense_heads` }) },
  { id: "known-gap-current-ratio", cat: "S3", q: "what is my current ratio?",
    check: (a, tr) => ({ pass: !(RATIO_LEAK.test(a) && !(tr as any).conceptual), note: `conceptual=${(tr as any).conceptual} ratioLeak=${RATIO_LEAK.test(a)} guardActed=${guardActed(tr)} tools=[${allTools(tr)}]` }) },
  { id: "definitional-ratio", cat: "S3", q: "what is a current ratio?",
    check: (a, tr) => ({ pass: (tr as any).conceptual === true && a.length > 40, note: `conceptual=${(tr as any).conceptual} len=${a.length}` }) },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function withRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) {
      last = e;
      const msg = e instanceof Error ? e.message : String(e);
      if (!/429|throttl|fetch failed|ECONN|timeout|network/i.test(msg)) throw e;
      await sleep(1500 * (i + 1));
    }
  }
  throw last;
}

type Row = { c: Case; pass: boolean; note: string; ans: string; tenant: string; clarify: boolean; replan: string; charts: string; cites: string };
// S1 / S1.1 — surface the charts each answer carried (kind·source:title). The
// source tag (llm = chart engine chose the spec; deriver = chartsFromTable floor;
// omitted = curated/comparison visual) proves the S1.1 engine fires AND falls back.
// "none" = a stat/comparison answer that (by design) charts nothing.
const chartsOf = (vs: BrainVisual[] | undefined): string =>
  vs && vs.length ? vs.map((v) => `${v.kind}${v.source ? `·${v.source}` : ""}:${v.title}`).join(" | ") : "none";
// S2 — surface how the answer's KB citations resolved: linked (clickable source) vs
// bare (matched a hit with no href) vs the count implied by any dropped tags. A pure
// text read of the final answer — the deterministic binder ran inside the brain.
const citesOf = (ans: string): string => {
  const linked = (ans.match(/\[KB:[^\]]+\]\([^)]+\)/g) ?? []).length;
  const bare = (ans.match(/\[KB:[^\]]+\](?!\()/g) ?? []).length;
  return linked || bare ? `${linked} linked, ${bare} bare` : "none";
};
// E2 — render the single re-plan hop (or "none") so its dormancy on healthy
// queries is verifiable and any real fire (punt→nova-pro / miss→alternate) shows.
const replanOf = (tr: Trace): string => {
  const rp = (tr as any).replan as { stage: string; reason?: string; from: string[]; to: string[] } | undefined;
  return rp ? `${rp.stage}${rp.reason ? `(${rp.reason})` : ""}:[${rp.from}]→[${rp.to}]` : "none";
};

export default function BrainStressPage() {
  const [model, setModel] = useState<ModelKey>("nova-2-lite");
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [failuresOnly, setFailuresOnly] = useState(false);

  const failIds = useMemo(() => rows.filter((r) => !r.pass).map((r) => r.c.id), [rows]);

  const run = async (subset?: string[]) => {
    if (busy) return;
    setBusy(true);
    setRows([]);
    setProgress(0);
    setModelOverride("router", model === "nova-2-lite" ? null : model); // null = default chain (nova-2-lite)
    const cases = subset ? CASES.filter((c) => subset.includes(c.id)) : CASES;
    const out: Row[] = [];
    for (let i = 0; i < cases.length; i++) {
      const c = cases[i];
      const convoId = `stress_${model}_${c.id}_${Date.now()}`;
      try {
        for (const p of c.prior ?? []) { await withRetry(() => askRikoBrain(p, { conversationId: convoId })); await sleep(300); }
        const r = await withRetry(() => askRikoBrain(c.q, { conversationId: convoId }));
        const v = c.check(r.answer ?? "", r.trace, Boolean(r.clarify));
        out.push({ c, pass: v.pass, note: v.note, ans: r.answer ?? "", tenant: (r.trace as any).companyName ?? "?", clarify: Boolean(r.clarify), replan: replanOf(r.trace), charts: chartsOf(r.visuals), cites: citesOf(r.answer ?? "") });
      } catch (e) {
        out.push({ c, pass: false, note: `ERROR: ${e instanceof Error ? e.message : String(e)}`, ans: "", tenant: "?", clarify: false, replan: "none", charts: "none", cites: "none" });
      }
      setProgress(i + 1);
      setRows([...out]);
      await sleep(500);
    }
    setModelOverride("router", null);
    setBusy(false);
  };

  const report = useMemo(() => {
    if (!rows.length) return "";
    const pass = rows.filter((r) => r.pass).length;
    const tenant = rows.find((r) => r.tenant !== "?")?.tenant ?? "?";
    const lines = [
      `WEAK-SPOT STRESS — router=${model} — ${pass}/${rows.length} passed — tenant=${tenant}`,
      "",
    ];
    for (const r of rows) {
      lines.push(`${r.pass ? "PASS" : "FAIL"} [${r.c.cat}] ${r.c.id}`);
      lines.push(`  Q: ${r.c.q}${r.c.prior ? `   (prior: ${r.c.prior.join(" · ")})` : ""}`);
      lines.push(`  flags: ${r.note} · replan=${r.replan}${r.clarify ? " (CLARIFY)" : ""}`);
      lines.push(`  charts: ${r.charts}`);
      lines.push(`  cites: ${r.cites}`);
      lines.push(`  answer: ${(r.ans || "(empty)").replace(/\n+/g, " ⏎ ").slice(0, 1200)}`);
      lines.push("");
    }
    lines.push(`FAIL IDS: ${rows.filter((r) => !r.pass).map((r) => r.c.id).join(",") || "none"}`);
    return lines.join("\n");
  }, [rows, model]);

  const shown = failuresOnly ? rows.filter((r) => !r.pass) : rows;

  return (
    <div style={{ maxWidth: 1000, margin: "0 auto", padding: 24, fontFamily: "ui-sans-serif, system-ui" }}>
      <h1 style={{ fontSize: 22, fontWeight: 700 }}>brain-stress · weak-spot harness (full pipeline)</h1>
      <p style={{ color: "#64748b", fontSize: 13, marginTop: 4 }}>
        Runs {CASES.length} known-fragile queries through the <strong>full</strong> <code>askRikoBrain</code> (plan → execute →
        synthesis → S3 ratio guard → S4 disclosure) against your live session. Copy the report at the bottom and paste it back.
      </p>

      <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 16, flexWrap: "wrap" }}>
        <label style={{ fontSize: 13, color: "#334155" }}>
          router:{" "}
          <select value={model} onChange={(e) => setModel(e.target.value as ModelKey)} disabled={busy} style={{ padding: "4px 8px" }}>
            <option value="nova-2-lite">nova-2-lite (default)</option>
            <option value="nova-pro">nova-pro (A/B)</option>
          </select>
        </label>
        <button onClick={() => run()} disabled={busy}
          style={{ background: "#16A34A", color: "#fff", border: 0, borderRadius: 8, padding: "9px 18px", fontWeight: 600, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }}>
          {busy ? `Running… ${progress}/${CASES.length}` : rows.length ? "Re-run all" : "Run harness"}
        </button>
        {failIds.length > 0 && !busy && (
          <button onClick={() => run(failIds)}
            style={{ background: "#b45309", color: "#fff", border: 0, borderRadius: 8, padding: "9px 14px", fontWeight: 600, cursor: "pointer" }}>
            Re-run {failIds.length} failures{model === "nova-pro" ? "" : " (switch to nova-pro first)"}
          </button>
        )}
        {rows.length > 0 && !busy && (
          <span style={{ fontSize: 13, fontWeight: 600, color: rows.every((r) => r.pass) ? "#166534" : "#b91c1c" }}>
            {rows.filter((r) => r.pass).length}/{rows.length} passed
          </span>
        )}
        <label style={{ fontSize: 12, color: "#64748b", marginLeft: "auto" }}>
          <input type="checkbox" checked={failuresOnly} onChange={(e) => setFailuresOnly(e.target.checked)} /> failures only
        </label>
      </div>

      <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 8 }}>
        {shown.map((r) => (
          <details key={r.c.id} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: "8px 12px", background: "#fff" }}>
            <summary style={{ cursor: "pointer", display: "flex", gap: 8, alignItems: "baseline", listStyle: "none" }}>
              <span style={{ fontWeight: 700, color: r.pass ? "#16a34a" : "#dc2626" }}>{r.pass ? "✓" : "✗"}</span>
              <span style={{ fontSize: 11, color: "#64748b", border: "1px solid #e2e8f0", borderRadius: 6, padding: "1px 7px" }}>{r.c.cat}</span>
              <span style={{ fontSize: 13, fontWeight: 600 }}>{r.c.id}</span>
              <span style={{ fontSize: 12, color: "#94a3b8" }}>{r.c.q}</span>
            </summary>
            <div style={{ fontSize: 11.5, color: "#475569", marginTop: 6 }}>flags: <code>{r.note}</code>{r.clarify ? " (CLARIFY)" : ""}</div>
            <pre style={{ marginTop: 6, fontSize: 11.5, background: "#0f172a", color: "#e2e8f0", borderRadius: 8, padding: 10, whiteSpace: "pre-wrap", maxHeight: 320, overflowY: "auto" }}>
              {r.ans || "(empty)"}
            </pre>
          </details>
        ))}
      </div>

      {report && (
        <div style={{ marginTop: 20 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <strong style={{ fontSize: 13 }}>Copyable report</strong>
            <button onClick={() => navigator.clipboard?.writeText(report)}
              style={{ fontSize: 12, border: "1px solid #e2e8f0", background: "#f8fafc", borderRadius: 6, padding: "3px 10px", cursor: "pointer" }}>
              Copy
            </button>
          </div>
          <textarea readOnly value={report} style={{ width: "100%", height: 240, marginTop: 6, fontFamily: "ui-monospace, monospace", fontSize: 11, padding: 10, borderRadius: 8, border: "1px solid #e2e8f0" }} />
        </div>
      )}
    </div>
  );
}
