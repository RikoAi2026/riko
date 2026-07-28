"use client";

/* /debug/agent — P3 harness for the agentic chat. Submit a question and watch the
   AgentRunCard stream the run's journal live (steps → answer → provenance). This is
   the dev seam that exercises the new agent path BEFORE chat.tsx is flipped to it at
   P6; hidden by /debug/layout.tsx in client mode.

   Explicit self-contained dark surface (no app CSS vars) so it's legible regardless of
   the app's light/dark theme — matching the AgentRunCard. */

import { useState } from "react";
import { AgentRunCard } from "@/components/agent/agent-run-card";

const SAMPLES = [
  "What's my current ratio as of 31 March 2026?",
  "Who owes me the most as of 31 March 2026?",
  "Who is Smitha Das?",
  "Show me transactions from Amazon only.",
  "What was my best month of sale in FY 2020-21?",
  "How is my business doing as of 31 March 2026?",
  "Show me the details of invoice BSPL/00838/23-24.",
  "Show me a cash flow forecast for 2025.",
];

// explicit palette — never inherits app theme vars (the P3 contrast-bug fix)
const C = {
  bg: "#0e0f12", surface: "#16181c", border: "#2a2d33",
  text: "#e6e8eb", dim: "#a8adb5", faint: "#8a8f98", accent: "#6b8afd",
};

export default function DebugAgentPage() {
  const [company, setCompany] = useState(77);
  const [draft, setDraft] = useState(SAMPLES[0]);
  const [runs, setRuns] = useState<{ id: number; q: string; company: number }[]>([]);
  const [seq, setSeq] = useState(0);

  function ask(q: string) {
    if (!q.trim()) return;
    const id = seq + 1;
    setSeq(id);
    setRuns((prev) => [{ id, q: q.trim(), company }, ...prev]);
  }

  const inputStyle: React.CSSProperties = {
    padding: "8px 10px", borderRadius: 8, border: `1px solid ${C.border}`,
    background: C.surface, color: C.text, fontSize: 13.5, outline: "none",
  };

  return (
    <div style={{ minHeight: "100dvh", background: C.bg, color: C.text }}>
      <div style={{ maxWidth: 820, margin: "0 auto", padding: 24, fontFamily: "system-ui, sans-serif" }}>
        <h1 style={{ fontSize: 20, fontWeight: 700, marginBottom: 4, color: C.text }}>Agent chat — debug harness</h1>
        <p style={{ color: C.faint, fontSize: 13, marginBottom: 16 }}>
          Drives the riko-agent service (P3). Each ask streams its journal live below. Company 77 (Bandra) dev data.
        </p>

        <div style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}>
          <label style={{ fontSize: 12.5, color: C.dim }}>Company</label>
          <input
            type="number" value={company} onChange={(e) => setCompany(Number(e.target.value))}
            style={{ ...inputStyle, width: 90 }}
          />
        </div>

        <form onSubmit={(e) => { e.preventDefault(); ask(draft); }} style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          <input
            value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Ask a question…"
            style={{ ...inputStyle, flex: 1 }}
          />
          <button type="submit" style={{ padding: "8px 18px", borderRadius: 8, border: "none", background: C.accent, color: "#fff", fontWeight: 600, cursor: "pointer", fontSize: 13.5 }}>Ask</button>
        </form>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 22 }}>
          {SAMPLES.map((s) => (
            <button
              key={s} onClick={() => ask(s)} title={s}
              style={{ fontSize: 11.5, padding: "5px 10px", borderRadius: 6, border: `1px solid ${C.border}`, background: C.surface, color: C.dim, cursor: "pointer" }}
            >
              {s.length > 44 ? s.slice(0, 44) + "…" : s}
            </button>
          ))}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {runs.length === 0 && (
            <p style={{ color: C.faint, fontSize: 13 }}>Ask a question above to see the agent work through it step by step.</p>
          )}
          {runs.map((r) => (
            <AgentRunCard key={r.id} question={r.q} companyId={r.company} />
          ))}
        </div>
      </div>
    </div>
  );
}
