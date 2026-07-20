"use client";

/* /debug/agent — P3 harness for the agentic chat. Submit a question and watch the
   AgentRunCard stream the run's journal live (steps → answer → provenance). This is
   the dev seam that exercises the new agent path BEFORE chat.tsx is flipped to it at
   P6; hidden by /debug/layout.tsx in client mode. */

import { useState } from "react";
import { AgentRunCard } from "@/components/agent/agent-run-card";

const SAMPLES = [
  "How is my business doing as of 31 March 2026?",
  "What's my current ratio as of 31 March 2026?",
  "Who are my top 3 debtors and their overdue bills, as of 31 March 2026?",
  "What were my monthly sales in FY 2024-25?",
  "Show me the details of invoice BSPL/00838/23-24.",
];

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

  return (
    <div style={{ maxWidth: 820, margin: "0 auto", padding: 24, fontFamily: "var(--font-sans, system-ui)" }}>
      <h1 style={{ fontSize: 20, fontWeight: 700, marginBottom: 4 }}>Agent chat — debug harness</h1>
      <p style={{ color: "var(--text-3,#8a8f98)", fontSize: 13, marginBottom: 16 }}>
        Drives the riko-agent service (P3). Each ask streams its journal live below.
      </p>

      <div style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}>
        <label style={{ fontSize: 12.5, color: "var(--text-3,#8a8f98)" }}>Company</label>
        <input
          type="number" value={company} onChange={(e) => setCompany(Number(e.target.value))}
          style={{ width: 80, padding: "6px 8px", borderRadius: 6, border: "1px solid var(--border,#2a2d33)", background: "var(--bg-1,#0e0f12)", color: "inherit" }}
        />
      </div>

      <form onSubmit={(e) => { e.preventDefault(); ask(draft); }} style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        <input
          value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Ask a question…"
          style={{ flex: 1, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border,#2a2d33)", background: "var(--bg-1,#0e0f12)", color: "inherit", fontSize: 13.5 }}
        />
        <button type="submit" style={{ padding: "8px 16px", borderRadius: 8, border: "none", background: "var(--accent,#6b8afd)", color: "#fff", fontWeight: 600, cursor: "pointer" }}>Ask</button>
      </form>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 20 }}>
        {SAMPLES.map((s) => (
          <button key={s} onClick={() => ask(s)} style={{ fontSize: 11.5, padding: "4px 8px", borderRadius: 6, border: "1px solid var(--border,#2a2d33)", background: "var(--bg-2,#16181c)", color: "var(--text-2,#a8adb5)", cursor: "pointer" }}>
            {s.length > 42 ? s.slice(0, 42) + "…" : s}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        {runs.map((r) => (
          <AgentRunCard key={r.id} question={r.q} companyId={r.company} />
        ))}
      </div>
    </div>
  );
}
