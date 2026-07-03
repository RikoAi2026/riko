"use client";

/* /debug/brain-eval — the LIVE §5 P0 golden-harness runner.
   Runs GOLDEN_CASES through the REAL planner (planQuestion → /api/* in the
   browser, against the dev server + live model) and scores them, so we can
   confirm P1 parity-or-better against the actual model before moving on.
   Hidden route, gated dev-only by /debug/layout.tsx (same as /debug/brain). */

import { useMemo, useState } from "react";
import { planQuestion, type PlanView } from "@/lib/riko-brain";
import { GOLDEN_CASES } from "@/lib/brain-eval/cases";
import { runEval } from "@/lib/brain-eval/run";
import type { Scorecard, DimVerdict, GoldenCase } from "@/lib/brain-eval/types";

const VERDICT_STYLE: Record<DimVerdict, { bg: string; fg: string }> = {
  pass: { bg: "#dcfce7", fg: "#166534" },
  fail: { bg: "#fee2e2", fg: "#b91c1c" },
  na: { bg: "#f1f5f9", fg: "#64748b" },
};

function StatChip({ label, value, tone }: { label: string; value: number | string; tone: string }) {
  return (
    <div style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: "8px 14px", minWidth: 88 }}>
      <div style={{ fontSize: 20, fontWeight: 700, color: tone }}>{value}</div>
      <div style={{ fontSize: 11, color: "#64748b", textTransform: "uppercase", letterSpacing: 0.4 }}>{label}</div>
    </div>
  );
}

export default function BrainEvalPage() {
  const [card, setCard] = useState<Scorecard | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [ranAt, setRanAt] = useState<string>("");
  // Per-case live PlanView, fetched on demand by the "inspect" button.
  const [inspected, setInspected] = useState<Record<string, PlanView | { error: string } | "loading">>({});

  const total = GOLDEN_CASES.length;
  const caseById = useMemo(() => {
    const m = new Map<string, GoldenCase>();
    for (const c of GOLDEN_CASES) m.set(c.id, c);
    return m;
  }, []);

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setCard(null);
    setDone(0);
    setInspected({});
    let n = 0;
    const result = await runEval({
      cases: GOLDEN_CASES,
      getPlan: async (c) => {
        const v = await planQuestion(c.question, c.priorQuestions ?? []);
        setDone(++n); // approximate (cases plan concurrently)
        return v;
      },
    });
    setCard(result);
    setRanAt(new Date().toLocaleTimeString());
    setBusy(false);
  };

  const inspect = async (c: GoldenCase) => {
    setInspected((p) => ({ ...p, [c.id]: "loading" }));
    try {
      const v = await planQuestion(c.question, c.priorQuestions ?? []);
      setInspected((p) => ({ ...p, [c.id]: v }));
    } catch (e) {
      setInspected((p) => ({ ...p, [c.id]: { error: e instanceof Error ? e.message : String(e) } }));
    }
  };

  return (
    <div style={{ maxWidth: 960, margin: "0 auto", padding: 24, fontFamily: "ui-sans-serif, system-ui" }}>
      <h1 style={{ fontSize: 22, fontWeight: 700 }}>brain-eval · §5 P0 golden harness</h1>
      <p style={{ color: "#64748b", fontSize: 13, marginTop: 4 }}>
        Runs the {total} golden cases through the <strong>live</strong> planner (<code>planQuestion</code> → real model).
        Plan-level + P1 dims (tools/args/standalone/aspects/uncovered/kbQuery) score now; E/S dims show{" "}
        <span style={{ ...badge(VERDICT_STYLE.na) }}>na</span> until those phases land.
      </p>

      <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 16 }}>
        <button
          onClick={run}
          disabled={busy}
          style={{ background: "#16A34A", color: "#fff", border: 0, borderRadius: 8, padding: "10px 20px", fontWeight: 600, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }}
        >
          {busy ? `Planning… ${done}/${total}` : card ? "Re-run" : "Run harness"}
        </button>
        {ranAt && !busy && <span style={{ fontSize: 12, color: "#94a3b8" }}>last run {ranAt}</span>}
      </div>

      {card && (
        <>
          <div style={{ display: "flex", gap: 10, marginTop: 20, flexWrap: "wrap" }}>
            <StatChip label="passed" value={`${card.passed}/${card.total}`} tone="#166534" />
            <StatChip label="failed" value={card.failed} tone={card.failed ? "#b91c1c" : "#166534"} />
            <StatChip label="errored" value={card.errored} tone={card.errored ? "#b45309" : "#64748b"} />
            <StatChip label="na dims" value={card.notYetEvaluable} tone="#64748b" />
          </div>

          <div style={{ display: "flex", gap: 6, marginTop: 14, flexWrap: "wrap" }}>
            {Object.entries(card.byPath).sort().map(([path, b]) => (
              <span
                key={path}
                style={{ fontSize: 11.5, border: "1px solid #e2e8f0", borderRadius: 999, padding: "3px 10px", color: b.pass === b.total ? "#166534" : "#b91c1c", background: b.pass === b.total ? "#f0fdf4" : "#fef2f2" }}
              >
                {path} {b.pass}/{b.total}
              </span>
            ))}
          </div>

          <div style={{ marginTop: 18, display: "flex", flexDirection: "column", gap: 8 }}>
            {card.cases.map((cs) => {
              const gc = caseById.get(cs.id);
              const ins = inspected[cs.id];
              const glyph = cs.error ? "‼" : cs.pass ? "✓" : "✗";
              const glyphColor = cs.error ? "#b45309" : cs.pass ? "#16a34a" : "#dc2626";
              return (
                <div key={cs.id} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: "10px 14px", background: "#fff" }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                    <span style={{ fontSize: 16, fontWeight: 700, color: glyphColor }}>{glyph}</span>
                    <span style={{ fontSize: 11, color: "#64748b", border: "1px solid #e2e8f0", borderRadius: 6, padding: "1px 7px" }}>{cs.path}</span>
                    <span style={{ fontSize: 13, fontWeight: 600, color: "#0f172a" }}>{cs.id}</span>
                    <button
                      onClick={() => gc && inspect(gc)}
                      style={{ marginLeft: "auto", fontSize: 11, border: "1px solid #e2e8f0", background: "#f8fafc", borderRadius: 6, padding: "2px 9px", cursor: "pointer", color: "#334155" }}
                    >
                      {ins === "loading" ? "planning…" : "inspect plan"}
                    </button>
                  </div>

                  {gc && <div style={{ fontSize: 12.5, color: "#475569", marginTop: 4 }}>{gc.priorQuestions?.length ? `[${gc.priorQuestions.join(" · ")}] → ` : ""}{gc.question}</div>}

                  <div style={{ display: "flex", gap: 5, marginTop: 6, flexWrap: "wrap" }}>
                    {Object.entries(cs.dims).map(([dim, v]) => (
                      <span key={dim} style={{ ...badge(VERDICT_STYLE[v]) }}>{dim}</span>
                    ))}
                  </div>

                  {cs.failures.length > 0 && (
                    <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 11.5, color: "#b91c1c" }}>
                      {cs.failures.map((f, i) => <li key={i}>{f}</li>)}
                    </ul>
                  )}

                  {ins && ins !== "loading" && (
                    <pre style={{ marginTop: 8, fontSize: 11, background: "#0f172a", color: "#a5f3fc", borderRadius: 8, padding: 10, overflowX: "auto", maxHeight: 280 }}>
                      {JSON.stringify(ins, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {!card && !busy && (
        <p style={{ marginTop: 24, fontSize: 12.5, color: "#94a3b8" }}>
          Each run makes one router call per case (some need a retry / re-plan). Needs the dev server + a live session so{" "}
          <code>/api/*</code> resolves. Run against the Bandra 77 baseline.
        </p>
      )}
    </div>
  );
}

function badge(s: { bg: string; fg: string }) {
  return { fontSize: 10.5, fontWeight: 600, background: s.bg, color: s.fg, borderRadius: 5, padding: "1px 7px" } as const;
}
