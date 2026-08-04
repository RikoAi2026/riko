"use client";

/* ═══════════════════════════════════════════════════════════════
   /debug/e2e-results — shows the last `npx playwright test` run IN THE APP,
   not just the terminal. Reads /api/dev/e2e-results, which parses whatever
   playwright.config.ts's json reporter last wrote to e2e/.results/latest.json.

   Local-only, same category as /debug/nudge-preview: nothing here reaches
   customer data — it's a window onto your own last local test run.
   ═══════════════════════════════════════════════════════════════ */

import { Fragment, useEffect, useState } from "react";

interface E2eTestRow {
  title: string;
  file: string;
  line: number;
  project: string;
  status: string;
  durationMs: number;
  error?: string;
}
interface E2eResults {
  startTime?: string;
  totalDurationMs?: number;
  counts: { passed: number; failed: number; skipped: number; flaky: number };
  tests: E2eTestRow[];
}

const STATUS_COLOR: Record<string, string> = {
  passed: "#1a7f37",
  failed: "#cf222e",
  timedOut: "#cf222e",
  interrupted: "#9a6700",
  skipped: "#57606a",
};

function fmtMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

export default function E2eResultsPage() {
  const [data, setData] = useState<E2eResults | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [openError, setOpenError] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/dev/e2e-results", { cache: "no-store" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      setData(j as E2eResults);
    } catch (e) {
      setError(e instanceof Error ? e.message : "failed to load");
    } finally {
      setLoading(false);
    }
  }

  async function runTests() {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/dev/e2e-run", { method: "POST" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      // The run just wrote a fresh e2e/.results/latest.json — pull it in.
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "test run failed to start");
    } finally {
      setRunning(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <div style={{ maxWidth: 900, margin: "40px auto", padding: 16, fontFamily: "system-ui" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <h1 style={{ fontSize: 18, fontWeight: 700 }}>E2E test results</h1>
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => void load()} disabled={running} style={{ padding: "6px 12px", cursor: "pointer" }}>
            Refresh
          </button>
          <button
            onClick={() => void runTests()}
            disabled={running}
            style={{ padding: "6px 12px", cursor: running ? "default" : "pointer", background: "#1a7f37", color: "#fff", border: "none", borderRadius: 6, opacity: running ? 0.7 : 1 }}
          >
            {running ? "Running… (~15–30s)" : "Run tests"}
          </button>
        </div>
      </div>
      <p style={{ color: "#666", fontSize: 13 }}>
        Click <b>Run tests</b> to trigger a real run right now — no terminal needed. Shows the outcome below when it finishes.
      </p>

      {loading && <p>loading…</p>}

      {error && (
        <div style={{ padding: 16, background: "#fff8f0", border: "1px solid #f0d9b5", borderRadius: 8, marginTop: 12 }}>
          <p style={{ color: "#9a6700" }}>{error}</p>
        </div>
      )}

      {data && (
        <>
          <div style={{ display: "flex", gap: 12, marginTop: 16, marginBottom: 20 }}>
            <Stat label="Passed" value={data.counts.passed} color="#1a7f37" />
            <Stat label="Failed" value={data.counts.failed} color="#cf222e" />
            <Stat label="Flaky" value={data.counts.flaky} color="#9a6700" />
            <Stat label="Skipped" value={data.counts.skipped} color="#57606a" />
            {data.totalDurationMs != null && <Stat label="Duration" value={fmtMs(data.totalDurationMs)} color="#333" />}
          </div>
          {data.startTime && (
            <p style={{ color: "#999", fontSize: 12, marginTop: -12, marginBottom: 16 }}>
              Run at {new Date(data.startTime).toLocaleString()}
            </p>
          )}

          <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "2px solid #ddd" }}>
                <th style={{ padding: "6px 4px" }}>Status</th>
                <th style={{ padding: "6px 4px" }}>Test</th>
                <th style={{ padding: "6px 4px" }}>File</th>
                <th style={{ padding: "6px 4px" }}>Duration</th>
              </tr>
            </thead>
            <tbody>
              {data.tests.map((t, i) => (
                <Fragment key={i}>
                  <tr
                    style={{ borderBottom: "1px solid #eee", cursor: t.error ? "pointer" : "default" }}
                    onClick={() => t.error && setOpenError(openError === i ? null : i)}
                  >
                    <td style={{ padding: "8px 4px", color: STATUS_COLOR[t.status] ?? "#333", fontWeight: 600 }}>
                      {t.status}
                    </td>
                    <td style={{ padding: "8px 4px" }}>{t.title}</td>
                    <td style={{ padding: "8px 4px", color: "#666" }}>
                      {t.file}:{t.line} · {t.project}
                    </td>
                    <td style={{ padding: "8px 4px" }}>{fmtMs(t.durationMs)}</td>
                  </tr>
                  {openError === i && t.error && (
                    <tr>
                      <td colSpan={4} style={{ padding: "8px 12px", background: "#fff5f5", fontFamily: "monospace", fontSize: 12, whiteSpace: "pre-wrap" }}>
                        {t.error}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
          {data.tests.length === 0 && <p style={{ color: "#999" }}>No tests in the last run.</p>}
        </>
      )}
    </div>
  );
}

function Stat({ label, value, color }: { label: string; value: number | string; color: string }) {
  return (
    <div style={{ padding: "10px 16px", border: "1px solid #eee", borderRadius: 8, minWidth: 80 }}>
      <div style={{ fontSize: 20, fontWeight: 700, color }}>{value}</div>
      <div style={{ fontSize: 12, color: "#666" }}>{label}</div>
    </div>
  );
}
