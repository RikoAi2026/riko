"use client";

/* ═══════════════════════════════════════════════════════════════
   Admin → Agent → Runs — see what the agent actually did.

   WHY THIS EXISTS: every bug fixed in the week of 2026-07-27 (mislabelled derive arithmetic,
   the cash-runway dead end, phantom language telemetry, tables shattered by blank lines, the
   follow-up that lost its intent) was found the same way — hand-querying agent.runs and
   agent.events over SSH. None of them were visible from the product. This makes that a click,
   for the whole team rather than one person with a bastion key.

   Read-only by design: nothing here mutates a run.

   ⚠️ Shows real customer financial data (party names, balances, full tool results). It is
   platform-admin gated and dev-only, same as the KB console.
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, RefreshCw, Search } from "lucide-react";
import { getValidIdToken } from "@/lib/auth-context";

interface RunRow {
  id: string; thread_id: string; company_id: number; question: string;
  status: string; model: string; input_tokens: number; output_tokens: number;
  cost_usd: number; started_at: string; secs: number | null;
  uncovered_count: number; preview: string;
}
interface Stats { total: number; failed: number; partial: number; uncovered: number; costly: number; last_24h: number; spend_usd: number }
interface TraceEvent { seq: number; ts: string; type: string; payload: Record<string, unknown> }

const FILTERS: { id: string; label: string; of: (s: Stats) => number | null }[] = [
  { id: "attention", label: "Needs attention", of: (s) => s.failed + s.partial + s.uncovered },
  { id: "all", label: "All", of: (s) => s.total },
  { id: "failed", label: "Failed", of: (s) => s.failed },
  { id: "partial", label: "Partial", of: (s) => s.partial },
  { id: "uncovered", label: "Declared gaps", of: (s) => s.uncovered },
  { id: "costly", label: "Costly (>$0.10)", of: (s) => s.costly },
];

/** Event types worth colouring — the ones that carry a verdict. */
const TONE: Record<string, string> = {
  run_failed: "var(--red)",
  verification: "var(--text-2)",
  figure: "var(--green)",
  run_completed: "var(--green)",
  step_intent: "var(--text-1)",
};

async function authHeaders(): Promise<Record<string, string>> {
  const t = await getValidIdToken().catch(() => null);
  const h: Record<string, string> = {};
  if (t) h["x-riko-token"] = t;
  return h;
}

const inr = (n: number) => `$${n.toFixed(n < 0.01 ? 4 : 3)}`;

/** Runs fetched per request. A short page is how we detect the end of a filter. */
const PAGE = 60;

export function AgentRuns() {
  const [filter, setFilter] = useState("attention");
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [trace, setTrace] = useState<TraceEvent[] | null>(null);
  const [q, setQ] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [exhausted, setExhausted] = useState(false);

  /* One page at a time, on demand. The list used to fetch a flat 60 with no offset while the
     header displayed the TOTAL run count — so on a busy box an admin looking for yesterday's run
     saw "1,240 runs", a list of 60, and no way to tell whether the rest were filtered out or
     simply not fetched. A cap is fine; a silent one is not. */
  const load = useCallback(async (f: string, offset = 0) => {
    const headers = await authHeaders();          // await before any setState (effect rule)
    if (offset === 0) setLoading(true); else setLoadingMore(true);
    setError("");
    try {
      const r = await fetch(`/api/admin/agent/runs?filter=${f}&limit=${PAGE}&offset=${offset}`, { cache: "no-store", headers });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error ?? `HTTP ${r.status}`);
      const page: RunRow[] = d.runs ?? [];
      setRuns((prev) => (offset === 0 ? page : [...prev, ...page]));
      setStats(d.stats ?? null);
      // A short page means we reached the end of this filter — the only reliable signal, since
      // `stats.total` counts ALL runs and does not tell us how many match the current filter.
      setExhausted(page.length < PAGE);
    } catch (e) {
      setError((e as Error).message);
      if (offset === 0) setRuns([]);
    } finally { setLoading(false); setLoadingMore(false); }
  }, []);

  useEffect(() => { void (async () => { setExhausted(false); await load(filter, 0); })(); }, [filter, load]);

  const openTrace = async (id: string) => {
    if (openId === id) { setOpenId(null); setTrace(null); return; }
    setOpenId(id); setTrace(null);
    try {
      const r = await fetch(`/api/admin/agent/runs?id=${encodeURIComponent(id)}`, { cache: "no-store", headers: await authHeaders() });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error ?? `HTTP ${r.status}`);
      setTrace(d.events ?? []);
    } catch (e) { setError((e as Error).message); }
  };

  const shown = q.trim()
    ? runs.filter((r) => r.question.toLowerCase().includes(q.trim().toLowerCase()))
    : runs;

  return (
    <div className="space-y-3">
      {stats && (
        <div className="flex flex-wrap gap-3 text-[12px]" style={{ color: "var(--text-3)" }}>
          <span><strong style={{ color: "var(--text-1)" }}>{stats.total}</strong> runs</span>
          <span><strong style={{ color: "var(--text-1)" }}>{stats.last_24h}</strong> in 24h</span>
          <span><strong style={{ color: "var(--text-1)" }}>${stats.spend_usd.toFixed(2)}</strong> spend to date</span>
          {stats.failed > 0 && <span style={{ color: "var(--red)" }}>{stats.failed} failed</span>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {FILTERS.map((f) => (
          <button key={f.id} onClick={() => { setFilter(f.id); setOpenId(null); }}
            className="px-2.5 py-1 rounded-md text-[12px] whitespace-nowrap"
            style={{
              border: "1px solid var(--border)",
              background: filter === f.id ? "var(--bg-surface)" : "transparent",
              color: filter === f.id ? "var(--text-1)" : "var(--text-3)",
            }}>
            {f.label}{stats ? ` (${f.of(stats)})` : ""}
          </button>
        ))}
        <span className="flex-1" />
        <div className="flex items-center gap-1 px-2 py-1 rounded-md" style={{ border: "1px solid var(--border)" }}>
          <Search size={12} style={{ color: "var(--text-4)" }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="filter by question"
            className="text-[12px] bg-transparent outline-none" style={{ color: "var(--text-1)", width: 150 }} />
        </div>
        <button onClick={() => void load(filter)} className="p-1.5 rounded-md" style={{ border: "1px solid var(--border)", color: "var(--text-3)" }} title="Refresh">
          <RefreshCw size={13} />
        </button>
      </div>

      {error && (
        <div className="rounded-lg px-3 py-2 text-[12px] flex items-center gap-2" style={{ border: "1px solid var(--red)", color: "var(--red)" }}>
          <AlertTriangle size={14} /> {error}
        </div>
      )}

      {loading ? (
        <div className="py-10 text-center text-[13px]" style={{ color: "var(--text-4)" }}>Loading runs…</div>
      ) : shown.length === 0 ? (
        <div className="rounded-lg p-6 text-center" style={{ border: "1px dashed var(--border)" }}>
          <p className="text-[13px]" style={{ color: "var(--text-3)" }}>
            {filter === "attention" ? "Nothing needs attention — no failed, partial or gap-declaring runs." : "No runs match."}
          </p>
        </div>
      ) : (
        <div className="space-y-1.5">
          {shown.map((r) => {
            const open = openId === r.id;
            const bad = r.status === "failed";
            return (
              <div key={r.id} className="rounded-lg" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
                <button onClick={() => void openTrace(r.id)} className="w-full text-left p-2.5 flex items-start gap-2">
                  {open ? <ChevronDown size={14} style={{ color: "var(--text-4)", marginTop: 2 }} /> : <ChevronRight size={14} style={{ color: "var(--text-4)", marginTop: 2 }} />}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[12.5px] font-medium" style={{ color: "var(--text-1)" }}>{r.question}</span>
                      {bad && <span className="text-[10.5px] px-1.5 rounded-full" style={{ background: "color-mix(in srgb, var(--red) 14%, transparent)", color: "var(--red)" }}>failed</span>}
                      {r.uncovered_count > 0 && <span className="text-[10.5px] px-1.5 rounded-full" style={{ background: "var(--bg-secondary)", color: "var(--text-3)" }}>{r.uncovered_count} gap{r.uncovered_count > 1 ? "s" : ""}</span>}
                    </div>
                    <div className="text-[11.5px] mt-0.5 flex flex-wrap gap-x-3" style={{ color: "var(--text-4)" }}>
                      <span>{r.started_at.slice(0, 19).replace("T", " ")}</span>
                      <span>co {r.company_id}</span>
                      <span>{r.model}</span>
                      <span>{(r.input_tokens / 1000).toFixed(1)}k in / {r.output_tokens} out</span>
                      <span>{inr(r.cost_usd)}</span>
                      {r.secs != null && <span>{r.secs}s</span>}
                    </div>
                    {!open && r.preview && (
                      <p className="text-[11.5px] mt-1 truncate" style={{ color: "var(--text-3)" }}>{r.preview}</p>
                    )}
                  </div>
                </button>

                {open && (
                  <div className="px-2.5 pb-2.5">
                    {trace === null ? (
                      <p className="text-[12px] py-2" style={{ color: "var(--text-4)" }}>Loading trajectory…</p>
                    ) : (
                      <div className="rounded-md p-2 space-y-1" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", maxHeight: 420, overflowY: "auto" }}>
                        {trace.map((e) => (
                          <div key={e.seq} className="text-[11.5px] font-mono flex gap-2">
                            <span style={{ color: "var(--text-4)", minWidth: 22 }}>{e.seq}</span>
                            <span style={{ color: TONE[e.type] ?? "var(--text-3)", minWidth: 108 }}>{e.type}</span>
                            <span className="flex-1 break-all" style={{ color: "var(--text-3)" }}>{summarise(e)}</span>
                          </div>
                        ))}
                        <p className="text-[11px] pt-1" style={{ color: "var(--text-4)" }}>
                          run {r.id} · thread {r.thread_id}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Say what is on screen versus what exists, then let them go further back. Without
              this line the header's total and the list length silently disagree. */}
          <div className="pt-1 flex items-center justify-center gap-3 flex-wrap">
            <span className="text-[11.5px]" style={{ color: "var(--text-4)" }}>
              showing {shown.length}
              {q.trim() && ` of ${runs.length} fetched`}
              {stats && ` · ${stats.total} runs in the journal`}
              {exhausted && runs.length > 0 && " · end of this filter"}
              {q.trim() && " · search filters only what has been fetched"}
            </span>
            {!exhausted && (
              <button onClick={() => void load(filter, runs.length)} disabled={loadingMore}
                className="text-[11.5px] px-2 py-1 rounded-md"
                style={{ border: "1px solid var(--border)", color: "var(--text-2)", opacity: loadingMore ? 0.6 : 1 }}>
                {loadingMore ? "Loading…" : `Load ${PAGE} more`}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** One readable line per event. The raw payloads are large (a tool_result carries up to 200
 *  rows), so show the part that explains the step and let the reader expand nothing —
 *  scanning the SHAPE of a trajectory is what finds bugs, not reading every row. */
function summarise(e: TraceEvent): string {
  const p = e.payload ?? {};
  const s = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
  switch (e.type) {
    case "run_started": return s(p.question);
    case "step_intent": return s(p.text);
    case "tool_call": return `${s(p.tool)} ${JSON.stringify(p.args ?? {})}`.slice(0, 300);
    case "tool_result": return s(p.summary);
    case "figure": return `${s(p.label)} = ${s(p.display)}`;
    case "kb_retrieval": return `"${s(p.query)}" → ${(p.doc_titles as string[] ?? []).join(", ")}`;
    case "verification": {
      const checks = (p.checks as { name: string; ok: boolean }[] ?? []).filter((c) => !c.ok).map((c) => c.name);
      return p.pass ? "all checks passed" : `FAILED: ${checks.join(", ")}${p.unproven ? ` · ungrounded: ${(p.unproven as string[]).join(", ")}` : ""}`;
    }
    case "clarification": return s(p.question);
    case "answer_delta": return s(p.markdown).slice(0, 300);
    case "run_completed": {
      const u = (p.uncovered as string[]) ?? [];
      const g = (p.guarded as string[]) ?? [];
      return [u.length ? `${u.length} uncovered` : "", g.length ? `${g.length} figures stripped` : "", "done"].filter(Boolean).join(" · ");
    }
    case "run_failed": return s(p.reason);
    default: return JSON.stringify(p).slice(0, 200);
  }
}
