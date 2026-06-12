"use client";

/* /debug/brain — standalone harness for the riko-brain orchestrator.
   Hidden route (not in nav), same convention as /debug/ocr: prove the
   pipeline (plan → tools → RAG → synthesis → provenance guard) against
   live data BEFORE the chat module is wired to it. */

import { useState } from "react";
import { askRikoBrain, saveToCustomerKb, type BrainAnswer } from "@/lib/riko-brain";

const SAMPLE_QUESTIONS = [
  "What were my sales this month?",
  "Who owes me money right now?",
  "Show my P&L for last month",
  "When is GSTR-2B generated and why does it matter?",
  "A customer broke their promise to pay twice — what should I do?",
  "How quickly does SAUKHYAM usually pay?",
  "What's my cash position?",
];

export default function BrainDebugPage() {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BrainAnswer | null>(null);
  const [showTrace, setShowTrace] = useState(false);
  const [kbTitle, setKbTitle] = useState("");
  const [kbText, setKbText] = useState("");
  const [kbStatus, setKbStatus] = useState("");

  const ask = async (question: string) => {
    if (!question.trim() || busy) return;
    setBusy(true);
    setResult(null);
    try {
      setResult(await askRikoBrain(question.trim()));
    } finally {
      setBusy(false);
    }
  };

  const saveNote = async () => {
    if (!kbTitle.trim() || kbText.trim().length < 40) {
      setKbStatus("Title + at least 40 chars of text needed.");
      return;
    }
    setKbStatus("Saving…");
    const ok = await saveToCustomerKb(kbTitle.trim(), kbText.trim());
    setKbStatus(ok ? "Saved to customer KB ✓" : "Save failed");
    if (ok) {
      setKbTitle("");
      setKbText("");
    }
  };

  return (
    <div style={{ maxWidth: 880, margin: "0 auto", padding: 24, fontFamily: "ui-sans-serif, system-ui" }}>
      <h1 style={{ fontSize: 22, fontWeight: 700 }}>riko-brain harness</h1>
      <p style={{ color: "#64748b", fontSize: 13, marginTop: 4 }}>
        plan → tools → RAG (static + customer, kept separate) → deterministic/synthesis → provenance guard → trace
      </p>

      <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && ask(q)}
          placeholder="Ask about the business or about GST/TDS/Tally rules…"
          style={{ flex: 1, border: "1px solid #cbd5e1", borderRadius: 8, padding: "10px 12px", fontSize: 14 }}
        />
        <button
          onClick={() => ask(q)}
          disabled={busy}
          style={{ background: "#16A34A", color: "#fff", border: 0, borderRadius: 8, padding: "10px 18px", fontWeight: 600, cursor: "pointer", opacity: busy ? 0.6 : 1 }}
        >
          {busy ? "Thinking…" : "Ask"}
        </button>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
        {SAMPLE_QUESTIONS.map((s) => (
          <button
            key={s}
            onClick={() => { setQ(s); ask(s); }}
            disabled={busy}
            style={{ fontSize: 12, border: "1px solid #e2e8f0", background: "#f8fafc", borderRadius: 999, padding: "4px 10px", cursor: "pointer", color: "#334155" }}
          >
            {s}
          </button>
        ))}
      </div>

      {result && (
        <div style={{ marginTop: 20 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 999, background: result.deterministic ? "#dcfce7" : "#fef3c7", color: result.deterministic ? "#166534" : "#92400e" }}>
              {result.deterministic ? "DETERMINISTIC" : "SYNTHESIZED"}
            </span>
            <span style={{ fontSize: 11, color: "#64748b" }}>{result.trace.totalMs}ms · planner: {result.trace.planner} · tools: {result.trace.plannedTools.join(", ") || "none"}</span>
            {result.trace.validator.unprovenFigures.length > 0 && (
              <span style={{ fontSize: 11, fontWeight: 700, color: "#b91c1c" }}>
                ⚠ {result.trace.validator.unprovenFigures.length} unproven · {result.trace.validator.replaced ? "replaced" : "repaired"}
              </span>
            )}
          </div>

          <div style={{ border: "1px solid #e2e8f0", borderRadius: 12, padding: 16, whiteSpace: "pre-wrap", fontSize: 14, lineHeight: 1.6, background: "#fff" }}>
            {result.answer}
          </div>

          <button
            onClick={() => setShowTrace(!showTrace)}
            style={{ marginTop: 8, fontSize: 12, border: "1px solid #e2e8f0", background: "#f8fafc", borderRadius: 6, padding: "4px 10px", cursor: "pointer", color: "#334155" }}
          >
            {showTrace ? "Hide" : "Show"} riko-trace
          </button>
          {showTrace && (
            <pre style={{ marginTop: 8, fontSize: 11, background: "#0f172a", color: "#a5f3fc", borderRadius: 8, padding: 12, overflowX: "auto", maxHeight: 420 }}>
              {JSON.stringify(result.trace, null, 2)}
            </pre>
          )}
        </div>
      )}

      <div style={{ marginTop: 32, borderTop: "1px solid #e2e8f0", paddingTop: 16 }}>
        <h2 style={{ fontSize: 15, fontWeight: 700 }}>Teach Riko (customer KB)</h2>
        <p style={{ color: "#64748b", fontSize: 12, marginTop: 2 }}>
          Saves a note to THIS company's private knowledge scope. It never mixes with the static accounting KB.
        </p>
        <input
          value={kbTitle}
          onChange={(e) => setKbTitle(e.target.value)}
          placeholder="Note title (e.g. 'How we handle Amazon settlements')"
          style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 8, padding: "8px 12px", fontSize: 13, marginTop: 8 }}
        />
        <textarea
          value={kbText}
          onChange={(e) => setKbText(e.target.value)}
          placeholder="The note (min 40 chars)…"
          rows={3}
          style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 8, padding: "8px 12px", fontSize: 13, marginTop: 6, fontFamily: "inherit" }}
        />
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
          <button
            onClick={saveNote}
            style={{ background: "#0f172a", color: "#fff", border: 0, borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
          >
            Save note
          </button>
          <span style={{ fontSize: 12, color: "#64748b" }}>{kbStatus}</span>
        </div>
      </div>
    </div>
  );
}
