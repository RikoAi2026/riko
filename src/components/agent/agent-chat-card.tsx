"use client";

/* ═══════════════════════════════════════════════════════════════
   AgentChatCard — the agentic answer card for the real chat (behind the
   NEXT_PUBLIC_AGENT_CHAT flag). Replaces RikoBrainCard when enabled. Themed to the
   app (CSS vars, lucide, rounded-xl). Self-running: given a question it creates a run
   via /api/agent/runs, streams the journal (A9 SSE), and renders:
     • a live reasoning trail (thoughts as headlines) that collapses after (I4);
     • a LIVE NUMBERS strip that fills as figures materialize (magic);
     • the answer (themed markdown) with TAPPABLE FIGURE PORTALS (magic);
     • a verified badge + plain provenance (I6);
     • a proactive "one thing I noticed" (magic), grounded follow-up chips (I7),
       inline clarification (resumes the run), and a Stop button;
     • charts + full tables via the EXISTING canvas (publishBrainResult, I5).
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useRef, useState } from "react";
import { Database, BookOpen, ChevronRight, ChevronDown, Check, Loader2, ShieldCheck, HelpCircle, PanelRight, AlertTriangle, Lightbulb, ArrowRight, X, Coins, ScanSearch, Copy } from "lucide-react";
import { publishBrainResult, BRAIN_OPEN_PANEL_EVENT, type BrainResultDetail } from "@/components/ui/brain-visuals";
import type { ReportDoc } from "@/lib/report-export";
import { IS_CLIENT_MODE } from "@/lib/feature-flags";
import { getActiveId, type SessionAttachmentSummary } from "@/lib/use-chat-history";
import { getValidIdToken } from "@/lib/auth-context";
import { getLiveCompany } from "@/lib/live-data";

export interface AgentCardResult {
  answer: string;
  detail: BrainResultDetail;
  figures: Figure[];
  guarded: string[];
  steps: TimelineItem[];
  observation?: string;
  followUps?: string[];
  usage?: Usage;
  elapsedMs?: number;
}

interface Figure { id: string; value: number; unit: string; label: string; source?: Record<string, unknown> }
interface ModelUsage { model: string; inputTokens: number; outputTokens: number; costUsd: number }
interface Usage { inputTokens: number; outputTokens: number; costUsd: number; byModel?: ModelUsage[] }
interface NumFig { label: string; display: string }
interface ToolStep { kind: "tool"; label: string; summary?: string }
interface IntentStep { kind: "intent"; text: string }
interface KbStep { kind: "kb"; titles: string[] }
type TimelineItem = ToolStep | IntentStep | KbStep;
/** One raw model exchange (service `llm_call` event — loop.ts LlmTrace). DEV only. */
interface LlmCall {
  iter: number;
  model: string;
  ms: number;
  request: { model: string; max_tokens: number; system: string; messages: unknown[]; tools: string[] };
  response: { text: string; stop_reason: string; tool_uses: Array<{ name: string; input: unknown }>; usage: { inputTokens: number; outputTokens: number } };
  /** Set instead of a normal response when the call itself failed (throttle, capacity,
   *  socket reset, hard error). `stop_reason` carries "error"; see loop.ts callChain. */
  error?: { name: string; message: string; attempt: number; retriable: boolean };
}
type Status = "starting" | "running" | "awaiting_user" | "done" | "failed" | "historical";

/* Why a run could not start. The API distinguishes these deliberately (see
   docs/architecture/agent-loop.md, run lifecycle) because they need different words and
   different user actions:
     • no_company          — signed in, but no Tally books linked. TERMINAL: retrying can't
                             help. Previously this silently served company 77's books.
     • backend_unavailable — we could not verify which company they may see. TRANSIENT.
     • generic             — anything else (service down, bad response).
   `disabled` is NOT here: it never surfaces to the user, it swaps in the legacy card (D2). */
type StartFailure = "no_company" | "backend_unavailable" | "generic";

/* Precise side-panel summary: only mention what's actually there — "2 charts and 1 table",
   "3 charts", or "1 table" (never "0 charts …"). Caller only renders it when hasCanvas. */
function canvasSummary(nCharts: number, nTables: number, nReports = 0): string {
  const parts: string[] = [];
  // Statements lead: when the user asked for one, it is the deliverable, not a supporting visual.
  if (nReports > 0) parts.push(`${nReports} statement${nReports === 1 ? "" : "s"}`);
  if (nCharts > 0) parts.push(`${nCharts} chart${nCharts === 1 ? "" : "s"}`);
  if (nTables > 0) parts.push(`${nTables} table${nTables === 1 ? "" : "s"}`);
  return `${parts.join(" and ")} in the side panel`;
}

/* Money to the PAISA, always two decimals. The figure events already carried the exact value —
   this Math.round threw it away on the way to the screen, so even a fully precise service payload
   rendered as whole rupees. Matches reports and the raw table, which never rounded. */
const inr = (v: number) => "₹" + v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtFig = (f: { value: number; unit: string }) =>
  f.unit === "ratio" ? f.value.toFixed(2) : f.unit === "percent" ? f.value.toFixed(1) + "%" : f.unit === "currency" ? inr(f.value) : String(f.value);

/* normalize a figure token in the narrative to a number (for portal matching) */
function tokenValue(tok: string): number | null {
  const m = tok.match(/₹\s*([\d,]+(?:\.\d+)?)\s*(cr|crore|lakh|l|k)?|(\d+(?:\.\d+)?)\s*%|\b(\d\.\d{1,2})\b/i);
  if (!m) return null;
  if (m[1]) { const n = Number(m[1].replace(/,/g, "")); const s = (m[2] ?? "").toLowerCase(); return s === "cr" || s === "crore" ? n * 1e7 : s === "lakh" || s === "l" ? n * 1e5 : s === "k" ? n * 1e3 : n; }
  if (m[3]) return Number(m[3]);
  if (m[4]) return Number(m[4]);
  return null;
}
const figMatches = (a: number, b: number) => { const x = Math.abs(a), y = Math.abs(b); return y < 10 ? Math.abs(x - y) <= 0.02 : Math.abs(x - y) <= y * 0.012 + 1; };

/* Compact a session attachment to the run-create wire shape (drops documentId, bounds the
   raw OCR text). The service (sanitizeAttachments) coerces + re-bounds; this just keeps the
   POST body from carrying a whole bank statement's text verbatim. */
const WIRE_RAWTEXT_CAP = 8000;
function toAttachmentInput(a: SessionAttachmentSummary) {
  return {
    fileName: a.fileName,
    documentType: a.documentType ?? null,
    confidence: a.confidence ?? null,
    rawText: a.rawText ? a.rawText.slice(0, WIRE_RAWTEXT_CAP) : null,
    purpose: a.purpose ?? null,
    direction: a.direction ?? null,
    finance: a.finance,
    lineItems: a.lineItems,
    extractedAt: a.extractedAt,
  };
}

export function AgentChatCard({ question, initialResult, sessionAttachments, onResult, onBusyChange, onDisabled, historical = false, reattach }: { question: string; initialResult?: AgentCardResult | null; sessionAttachments?: SessionAttachmentSummary[]; onResult?: (r: AgentCardResult) => void; onBusyChange?: (busy: boolean, stop: (() => void) | null) => void; /** True when restoring a past turn: never auto-dispatch a billed run. */ historical?: boolean; /** A run still in flight for this thread: rejoin its stream instead of starting a second,
   *  separately billed one. Carries a FRESH token — the creation-time one expires in 10 min. */ reattach?: { runToken: string; eventsUrl: string; replyUrl: string; stopUrl: string } | null; /** The runtime kill switch is on server-side (AGENT_CHAT_DISABLED). Chat re-renders this
   *  message with the legacy RikoBrainCard instead — the user sees a normal answer, not an
   *  error (docs/architecture/agent-loop.md). */ onDisabled?: () => void }) {
  /* Set when this card renders a turn restored from history rather than one the user just
     sent. Gates the auto-start above and switches the empty state from "starting…" to an
     explicit Retry. */
  const [retrying, setRetrying] = useState(false);
  const [status, setStatus] = useState<Status>(
    initialResult ? "done" : reattach ? "running" : historical ? "historical" : "starting",
  );
  const [items, setItems] = useState<TimelineItem[]>(initialResult?.steps ?? []);
  const [numbers, setNumbers] = useState<NumFig[]>([]);
  const [answer, setAnswer] = useState(initialResult?.answer ?? "");
  const [figures, setFigures] = useState<Figure[]>(initialResult?.figures ?? []);
  const [guarded, setGuarded] = useState<string[]>(initialResult?.guarded ?? []);
  const [observation, setObservation] = useState(initialResult?.observation ?? "");
  const [followUps, setFollowUps] = useState<string[]>(initialResult?.followUps ?? []);
  const [usage, setUsage] = useState<Usage | null>(initialResult?.usage ?? null);
  const [elapsedMs, setElapsedMs] = useState<number>(initialResult?.elapsedMs ?? 0);
  /* The raw model exchanges for this run (DEV only — the service journals `llm_call` events
     solely when /api/agent/runs asked for them). Deliberately NOT in `items`/AgentCardResult:
     those are persisted to chat history in localStorage, and one run's prompts + transcripts
     are hundreds of KB. So the trace lives for as long as the card is mounted, which is what
     a debugging session needs, and a reload simply doesn't have it. */
  const [llmCalls, setLlmCalls] = useState<LlmCall[]>([]);
  /* Turns replayed from the journal rather than received live. Their durable copy has the
     prompt bodies stripped (journal.capPayload), so they cannot be shown — counted instead
     of dropped silently, which would read as "this run made fewer model calls than it did". */
  const [replayedTurns, setReplayedTurns] = useState(0);
  const [clarify, setClarify] = useState<{ question: string; options?: string[] } | null>(null);
  const [trailOpen, setTrailOpen] = useState(false);
  const [provOpen, setProvOpen] = useState(false);
  const [activeFig, setActiveFig] = useState<Figure | null>(null);
  const [error, setError] = useState("");
  const [startFailure, setStartFailure] = useState<StartFailure | null>(null);
  const detailRef = useRef<BrainResultDetail | null>(initialResult?.detail ?? null);
  const replyRef = useRef(""); const stopRef = useRef("");
  const startedRef = useRef(false);
  const startAtRef = useRef(0);
  const answerRef = useRef(initialResult?.answer ?? "");
  const itemsRef = useRef<TimelineItem[]>(initialResult?.steps ?? []);
  const tablesRef = useRef<{ title: string; columns: string[]; rows: string[][] }[]>([]);
  const chartsRef = useRef<unknown[]>([]);
  const reportsRef = useRef<BrainResultDetail["reports"]>([]);

  useEffect(() => {
    if (initialResult) { if (detailRef.current) publishBrainResult(detailRef.current); return; }
    /* HARD RULE: rendering history must never
       dispatch a run. This card used to start one whenever `initialResult` was absent, which
       meant reopening a chat whose cached answer had been lost silently spent real money and
       could show a DIFFERENT answer than the user originally saw. `historical` marks a message
       restored from history rather than just sent, and such a card waits for an explicit
       Retry — the user decides to spend it. */
    if (historical && !retrying && !reattach) return;
    if (startedRef.current) return;
    startedRef.current = true;
    let es: EventSource | null = null;
    (async () => {
      try {
        /* REATTACH: a run for this thread is already in flight (started before a reload, or in
           another tab). Skip run creation entirely and rejoin the existing stream — the SSE
           endpoint replays from seq -1 by default, so the trail, figures and answer-so-far all
           arrive and the card lands in whatever state the run has actually reached. Starting a
           fresh run here instead would double-bill the same question. */
        if (reattach) {
          replyRef.current = `${reattach.replyUrl}?token=${encodeURIComponent(reattach.runToken)}`;
          stopRef.current = `${reattach.stopUrl}?token=${encodeURIComponent(reattach.runToken)}`;
          startAtRef.current = (typeof performance !== "undefined" ? performance.now() : 0);
          setStatus("running");
          es = new EventSource(`${reattach.eventsUrl}?token=${encodeURIComponent(reattach.runToken)}`);
          wire(es);
          return;
        }
        // send the Cognito id token (x-riko-token, the app's transport past nginx) + the
        // active company as a hint; the route validates it against the user's membership.
        const idToken = await getValidIdToken().catch(() => null);
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (idToken) headers["x-riko-token"] = idToken;
        // attachments the user uploaded in this thread (OCR'd) — so the agent can answer
        // about the document. Captured at run-start (mount); compacted for the wire.
        const attachments = (sessionAttachments ?? []).map(toAttachmentInput);
        const r = await fetch("/api/agent/runs", { method: "POST", headers, body: JSON.stringify({ question, threadId: getActiveId(), companyId: getLiveCompany() || undefined, attachments: attachments.length ? attachments : undefined }) });
        if (!r.ok) {
          // The route answers with a machine-readable `code` so we can say something true
          // rather than one catch-all message (C1/C3).
          const code = await r.json().then((b) => String(b?.code ?? "")).catch(() => "");
          if (code === "disabled" || code === "not_configured") {
            // Hand this message back to the legacy card. Deliberately NOT an error state —
            // the user should just get an answer.
            //   disabled       — operator flipped the runtime kill switch (rollback)
            //   not_configured — the service isn't wired up in this environment yet, e.g.
            //                    dev right after the merge but before S4/S5 are done.
            // Both are "the agent isn't available here", which is a handoff, not a failure.
            onDisabled?.();
            return;
          }
          setStartFailure(code === "no_company" || code === "backend_unavailable" ? code : "generic");
          setStatus("failed");
          return;
        }
        const { runToken, eventsUrl, replyUrl, stopUrl } = await r.json();
        replyRef.current = `${replyUrl}?token=${encodeURIComponent(runToken)}`;
        stopRef.current = `${stopUrl}?token=${encodeURIComponent(runToken)}`;
        startAtRef.current = (typeof performance !== "undefined" ? performance.now() : 0);
        setStatus("running");
        es = new EventSource(`${eventsUrl}?token=${encodeURIComponent(runToken)}`);
        wire(es);
      } catch (e) { setError((e as Error).message); setStatus("failed"); }
    })();
    return () => { es?.close(); };

    /* Every journal event → card state. Shared by the fresh-run and reattach paths, so a
       rejoined run renders through exactly the same handlers as a live one. */
    function wire(src: EventSource) {
      const on = (t: string, fn: (d: any) => void) => src.addEventListener(t, (e) => { try { fn(JSON.parse((e as MessageEvent).data)); } catch { /* ignore */ } });
        on("step_intent", (d) => push({ kind: "intent", text: d.text }));
        // tool_call / tool_result carry raw fn names + figures — recorded into `items` for
        // the DEV-only "Why this answer" trace (debugging), but the live/collapsed Trail
        // hides them and shows only summarized intents (#3).
        on("tool_call", (d) => push({ kind: "tool", label: d.label }));
        on("tool_result", (d) => { attachResult(d.summary); if (Array.isArray(d.detail) && d.detail.length) tablesRef.current.push(toTable(d)); });
        /* A built statement arrives as its own event so it survives replay on reload and does not
           have to be parsed back out of a tool payload. */
        on("report", (d) => {
          if (d.doc) reportsRef.current = [...(reportsRef.current ?? []), d.doc as ReportDoc];
        });
        on("figure", (d) => setNumbers((p) => (p.some((n) => n.label === d.label) ? p : [...p, { label: d.label, display: d.display }])));
        on("kb_retrieval", (d) => push({ kind: "kb", titles: d.doc_titles ?? [] }));
        /* The raw exchange with the model, one event per loop iteration (plus one per FAILED
           attempt). Only ever emitted for a dev-mode run; a REPLAYED run carries the capped
           copy (request.bodies_dropped), which has no `system`/`messages` — count those rather
           than render an empty request. */
        on("llm_call", (d) => {
          if (!d?.request || typeof d.request.system !== "string") { setReplayedTurns((n) => n + 1); return; }
          setLlmCalls((p) => [...p, d as LlmCall]);
        });
        on("clarification", (d) => { setClarify({ question: d.question, options: d.options ?? undefined }); setStatus("awaiting_user"); });
        on("answer_delta", (d) => { answerRef.current = d.markdown ?? ""; setAnswer(answerRef.current); });
        on("run_completed", (d) => {
          const figs: Figure[] = (d.figures ?? []).map((f: any) => ({ id: f.id, value: f.value, unit: f.unit, label: f.label, source: f.source }));
          chartsRef.current = d.charts ?? [];
          const ms = startAtRef.current && typeof performance !== "undefined" ? Math.round(performance.now() - startAtRef.current) : 0;
          setFigures(figs); setGuarded(d.guarded ?? []); setObservation(d.observation ?? ""); setFollowUps(d.follow_ups ?? []); setUsage(d.usage ?? null); setElapsedMs(ms); setStatus("done"); es?.close();
          finalize(figs, d, ms);
        });
        on("run_failed", (d) => { setError(friendlyFail(d.reason)); setStatus("failed"); es?.close(); });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retrying]);

  // Lift the run's busy state + Stop handler to the parent so the chat input box can
  // show a Stop button in place of Send while a run is in flight (#3). Clear on
  // done/failed/clarify and on unmount so the input reverts to Send.
  const busy = status === "starting" || status === "running";
  useEffect(() => {
    onBusyChange?.(busy, busy ? stopRun : null);
    return () => onBusyChange?.(false, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  function push(it: TimelineItem) { itemsRef.current = [...itemsRef.current, it]; setItems(itemsRef.current); }
  /* Attach to the FIRST unsummarized tool item, not the last. The loop journals every tool_call
     in a turn before any tool_result, so a two-call turn arrives as call A, call B, result A,
     result B — and a backwards scan handed result A to B and result B to A. Every multi-tool
     turn in the trail showed swapped results (a get_ledger row labelled with a voucher summary),
     which is exactly the kind of thing that makes a trace impossible to debug. */
  function attachResult(summary: string) {
    const n = [...itemsRef.current];
    for (let i = 0; i < n.length; i++) { const it = n[i]; if (it.kind === "tool" && it.summary === undefined) { n[i] = { ...it, summary }; break; } }
    itemsRef.current = n; setItems(n);
  }
  function finalize(figs: Figure[], d: any, ms: number) {
    // read the final narrative from the ref — `run_completed` doesn't carry it, and the
    // `answer` state var is a stale mount-time closure here (was persisting "" → restored
    // sessions rendered no answer, #1).
    const finalAnswer = d.narrative ?? answerRef.current;
    const detail: BrainResultDetail = { question, answer: finalAnswer, insights: [], visuals: (chartsRef.current as BrainResultDetail["visuals"]) ?? [], tables: tablesRef.current, reports: reportsRef.current ?? [], deterministic: true };
    detailRef.current = detail; publishBrainResult(detail);
    // NOTE: call onResult directly (NOT inside a setState updater) — updaters run during
    // render, and onResult does setState on the parent (setState-in-render warning).
    onResult?.({ answer: finalAnswer, detail, figures: figs, guarded: d.guarded ?? [], steps: itemsRef.current, observation: d.observation, followUps: d.follow_ups, usage: d.usage ?? undefined, elapsedMs: ms });
  }
  async function sendReply(text: string) { setClarify(null); setStatus("running"); try { await fetch(replyRef.current, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answer: text }) }); } catch { /* SSE surfaces resume */ } }
  async function stopRun() { if (stopRef.current) { try { await fetch(stopRef.current, { method: "POST" }); } catch { /* SSE surfaces the partial */ } } }
  const askNext = (q: string) => window.dispatchEvent(new CustomEvent("riko:ask-riko", { detail: { ask: q, mode: "brain" } }));

  const nCharts = detailRef.current?.visuals.length ?? 0;
  const nTables = detailRef.current?.tables.length ?? 0;
  const nReports = detailRef.current?.reports?.length ?? 0;
  // A statement alone is reason enough to open the panel — it is the deliverable.
  const hasCanvas = nCharts > 0 || nTables > 0 || nReports > 0;
  const working = busy;

  /* A run that never started has nothing else to show — no trail, no numbers, no answer.
     Render just the reason, and make the terminal case (no books linked) read as a next
     step rather than a failure. NOTE: a fully un-onboarded user never reaches chat at all
     (page.tsx renders DashboardEmpty instead of <Chat>), so `no_company` here means the
     narrower case: onboarded, but no company the backend will vouch for — e.g. membership
     revoked mid-session. Hence guidance, not a full onboarding flow. */
  /* A turn restored from history that has no stored answer: the run was interrupted (a deploy,
     a closed tab before the service finished, or a pre-persistence message). Show that plainly
     and let the user choose to re-ask. The alternative — starting a run automatically — is the
     cost leak this replaces: silent spend, and possibly a different answer than they saw. */
  if (status === "historical") {
    return (
      <div className="rounded-xl p-4 text-[13px]" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-1)" }}>
        <div className="flex items-start gap-2">
          <AlertTriangle size={15} style={{ color: "var(--text-3)", marginTop: 1 }} />
          <div className="min-w-0">
            <div style={{ color: "var(--text-1)" }}>This answer wasn&apos;t saved.</div>
            <div className="mt-1 text-[12px]" style={{ color: "var(--text-3)" }}>
              The run was interrupted before it finished, so there&apos;s nothing to show here.
              Your question is still above — re-ask it whenever you like.
            </div>
            <button
              onClick={() => { setStatus("starting"); setRetrying(true); }}
              className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-semibold cursor-pointer transition-opacity hover:opacity-90"
              style={{ background: "color-mix(in srgb, var(--green) 14%, transparent)", color: "var(--green)" }}
            >
              <ArrowRight size={13} /> Ask again
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (startFailure) {
    return (
      <div className="rounded-xl p-4 text-[13px]" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-1)" }}>
        {startFailure === "no_company" ? (
          <div className="flex items-start gap-2">
            <Database size={15} style={{ color: "var(--text-3)", marginTop: 1 }} />
            <div>
              <div style={{ color: "var(--text-1)" }}>Connect your Tally books to use chat.</div>
              <div className="mt-1 text-[12px]" style={{ color: "var(--text-3)" }}>
                I answer only from your own synced data — never from anyone else&apos;s, and never
                from guesses. Once your books are linked, ask me this again.
              </div>
            </div>
          </div>
        ) : startFailure === "backend_unavailable" ? (
          <div className="flex items-start gap-2">
            <AlertTriangle size={15} style={{ color: "var(--text-3)", marginTop: 1 }} />
            <div>
              <div style={{ color: "var(--text-1)" }}>I couldn&apos;t confirm which books to read just now.</div>
              <div className="mt-1 text-[12px]" style={{ color: "var(--text-3)" }}>
                Rather than risk showing you the wrong company&apos;s figures, I stopped. Please try again in a moment.
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-[12px]" style={{ color: "var(--red)" }}>
            <AlertTriangle size={14} /> Couldn&apos;t reach your live data just now. Please try again.
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-xl p-4 text-[13px]" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-1)" }}>
      {/* reasoning trail */}
      {working ? <Trail items={items} live /> : items.length > 0 ? (
        <button onClick={() => setTrailOpen((o) => !o)} className="flex items-center gap-1 text-[12px] mb-2" style={{ color: "var(--text-3)" }}>
          {trailOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />} How I worked this out ({items.filter((i) => i.kind === "intent" || i.kind === "kb").length} steps)
        </button>
      ) : null}
      {trailOpen && !working && <div className="mb-3"><Trail items={items} /></div>}

      {/* live numbers strip — figures materializing as they're pulled */}
      {numbers.length > 0 && working && (
        <div className="flex flex-wrap gap-2 my-2">
          {numbers.map((n, i) => (
            <span key={i} className="inline-flex items-baseline gap-1.5 px-2 py-1 rounded-lg text-[12px]" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
              <span style={{ color: "var(--text-3)" }}>{n.label}</span><strong style={{ color: "var(--text-1)" }}>{n.display}</strong>
            </span>
          ))}
        </div>
      )}

      {clarify && <Clarify clarify={clarify} onSend={sendReply} />}

      {answer && (
        <>
          <div className="flex items-center gap-3 mb-2 text-[11px]">
            <span className="inline-flex items-center gap-1 px-2 py-[2px] rounded-full" style={{ color: "var(--green)", background: "color-mix(in srgb, var(--green) 14%, transparent)" }}><ShieldCheck size={12} /> Figures verified from your data</span>
            {figures.length > 0 && <span className="inline-flex items-center gap-1" style={{ color: "var(--text-3)" }}><Database size={12} /> {figures.length} figure{figures.length > 1 ? "s" : ""}</span>}
          </div>

          <Markdown text={answer} figures={figures} onFig={setActiveFig} />

          {/* figure portal — plain derivation + drill actions */}
          {activeFig && (
            <div className="mt-2 rounded-lg p-2.5 text-[12px]" style={{ border: "1px solid var(--border)", background: "var(--bg-primary)" }}>
              <div className="flex items-center justify-between mb-1"><strong>{activeFig.label}: {fmtFig(activeFig)}</strong><button onClick={() => setActiveFig(null)} style={{ color: "var(--text-3)" }}><X size={13} /></button></div>
              <div style={{ color: "var(--text-2)" }}>{derivation(activeFig)}</div>
              <div className="flex gap-1.5 mt-2">
                <button onClick={() => askNext(`Break down ${activeFig.label.toLowerCase()} for me`)} className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px]" style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}><ArrowRight size={12} /> Break this down</button>
                {hasCanvas && <button onClick={() => detailRef.current && window.dispatchEvent(new CustomEvent(BRAIN_OPEN_PANEL_EVENT, { detail: detailRef.current }))} className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px]" style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}><PanelRight size={12} /> {nReports > 0 ? "See the statement" : "See the data"}</button>}
              </div>
            </div>
          )}

          {guarded.length > 0 && <div className="mt-2 text-[11px]" style={{ color: "var(--text-3)" }}>{guarded.length} unverified figure{guarded.length > 1 ? "s" : ""} removed by the grounding guard.</div>}

          {/* proactive observation */}
          {observation && (
            <div className="mt-3 flex items-start gap-1.5 rounded-lg p-2.5 text-[12.5px]" style={{ background: "color-mix(in srgb, var(--yellow,#d97706) 8%, transparent)", border: "1px solid color-mix(in srgb, var(--yellow,#d97706) 30%, transparent)" }}>
              <Lightbulb size={14} style={{ color: "var(--yellow,#d97706)", flexShrink: 0, marginTop: 1 }} /><span>{observation}</span>
            </div>
          )}

          {hasCanvas && (
            <button onClick={() => detailRef.current && window.dispatchEvent(new CustomEvent(BRAIN_OPEN_PANEL_EVENT, { detail: detailRef.current }))} className="mt-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px]" style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>
              <PanelRight size={13} /> {canvasSummary(nCharts, nTables, nReports)}
            </button>
          )}

          {/* grounded follow-ups */}
          {followUps.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5 items-center">
              <span className="text-[11.5px]" style={{ color: "var(--text-3)" }}>Ask next</span>
              {followUps.slice(0, 3).map((f, i) => (
                <button key={i} onClick={() => askNext(f)} className="px-2.5 py-1 rounded-full text-[12px]" style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>{f}</button>
              ))}
            </div>
          )}

        </>
      )}

      {error && <div className="flex items-center gap-1.5 text-[12px]" style={{ color: "var(--red)" }}><AlertTriangle size={14} /> {error}</div>}

      {/* Why this answer — DEV ONLY (rich trace, old-card parity): what Riko did,
          how each figure was derived, knowledge consulted, the figure guard, the
          token/cost line (I11), and the raw model exchange. Hidden in client mode —
          the top verified badge is the client-facing trust signal.

          Deliberately OUTSIDE the `{answer && …}` block. It used to live inside it, so a
          run that FAILED — no answer_delta — rendered the bare red error line and nothing
          else, discarding the trace for the turns that did happen. That is precisely the
          run you need to inspect: what was sent, what came back, where it stopped. Sits
          after the error line so a failure reads "what went wrong" then "here's the
          exchange"; on a successful run there is no error line, so the position on screen
          is unchanged. */}
      {!IS_CLIENT_MODE && (figures.length > 0 || items.length > 0 || usage || llmCalls.length > 0 || replayedTurns > 0) && (
        <div className="mt-3">
          <button onClick={() => setProvOpen((o) => !o)} className="flex items-center gap-1 text-[12px] font-semibold" style={{ color: "var(--text-3)" }}>
            {provOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Why this answer{elapsedMs ? ` · ${elapsedMs < 1000 ? `${elapsedMs}ms` : `${(elapsedMs / 1000).toFixed(1)}s`}` : ""}
          </button>
          {provOpen && <WhyThisAnswer items={items} figures={figures} guarded={guarded} usage={usage} llmCalls={llmCalls} replayedTurns={replayedTurns} />}
        </div>
      )}
    </div>
  );
}

/* plain-language derivation from a metric cell's source (terms). */
function derivation(f: Figure): string {
  const src = f.source as { terms?: Record<string, { value: number; unit?: string }>; period?: { to?: string } } | undefined;
  const terms = src?.terms;
  if (terms && Object.keys(terms).length) {
    const parts = Object.entries(terms).map(([k, t]) => `${k} ${fmtFig({ value: t.value, unit: t.unit ?? "currency" })}`);
    return `Computed from your books: ${parts.join(" · ")}${src?.period?.to ? ` (as of ${src.period.to})` : ""}.`;
  }
  return "Read directly from your books.";
}

function TraceHead({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] font-bold uppercase tracking-wide mb-1" style={{ color: "var(--text-3)" }}>{children}</p>;
}

const fmtUsd = (n: number) => "$" + (n < 0.01 ? n.toFixed(4) : n.toFixed(3));
const fmtTok = (n: number) => n.toLocaleString("en-US");

/* DEV-only "Why this answer": what Riko did (the full trail), how each figure was
   derived, the figure guard, and the token/cost line. Old-card parity, adapted to the
   agent (the trail replaces the planner-plan trace). */
function WhyThisAnswer({ items, figures, guarded, usage, llmCalls, replayedTurns }: { items: TimelineItem[]; figures: Figure[]; guarded: string[]; usage: Usage | null; llmCalls: LlmCall[]; replayedTurns: number }) {
  return (
    <div className="mt-2 space-y-3 rounded-lg p-3" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
      {items.length > 0 && (
        <section>
          <TraceHead>What Riko did</TraceHead>
          <DetailedTrail items={items} />
        </section>
      )}
      {figures.length > 0 && (
        <section>
          <TraceHead>How each figure was derived</TraceHead>
          <div className="flex flex-col gap-1">
            {figures.map((f) => (
              <p key={f.id} className="text-[12px] leading-relaxed flex items-start gap-1.5" style={{ color: "var(--text-2)" }}>
                <ScanSearch size={11} style={{ color: "var(--text-4)", flexShrink: 0, marginTop: 3 }} />
                <span><span style={{ color: "var(--text-3)" }}>{f.label}:</span> <strong className="tabular-nums">{fmtFig(f)}</strong> — {derivation(f)}</span>
              </p>
            ))}
          </div>
        </section>
      )}
      <section>
        <TraceHead>Figure guard</TraceHead>
        <p className="text-[12px]" style={{ color: "var(--text-2)" }}>
          {/* "Every figure traced to source" over an EMPTY set is a reassurance we haven't earned —
              it used to appear on runs that verified nothing and answered nothing. Say so plainly. */}
          {figures.length === 0 && guarded.length === 0
            ? "No figures to verify — this run didn't produce any."
            : <>
                Verified {figures.length} figure{figures.length === 1 ? "" : "s"} against your data.
                {guarded.length > 0
                  ? ` Removed ${guarded.length} unverified figure${guarded.length === 1 ? "" : "s"} that couldn't be traced to source.`
                  : " Every figure traced to source."}
              </>}
        </p>
      </section>
      {usage && (
        <section>
          <TraceHead>Cost · dev only</TraceHead>
          <p className="text-[12px] flex items-center gap-1.5" style={{ color: "var(--text-2)" }}>
            <Coins size={12} style={{ color: "var(--text-4)", flexShrink: 0 }} />
            <span><strong>{fmtUsd(usage.costUsd)}</strong> · {fmtTok(usage.inputTokens)} in / {fmtTok(usage.outputTokens)} out tokens</span>
          </p>
          {usage.byModel && usage.byModel.length > 0 && (
            <div className="ml-[20px] mt-0.5 flex flex-col gap-0.5">
              {usage.byModel.map((m) => (
                <p key={m.model} className="text-[11px] font-mono" style={{ color: "var(--text-4)" }}>{m.model} · {fmtUsd(m.costUsd)} · {fmtTok(m.inputTokens)}/{fmtTok(m.outputTokens)} tok</p>
              ))}
            </div>
          )}
          <p className="ml-[20px] mt-0.5 text-[11px]" style={{ color: "var(--text-4)" }}>ap-south-1 (Mumbai) on-demand rates</p>
        </section>
      )}
      {(llmCalls.length > 0 || replayedTurns > 0) && <LlmExchange calls={llmCalls} replayedTurns={replayedTurns} />}
    </div>
  );
}

/* ── DEV-only raw model exchange ─────────────────────────────────────────────────────────
   The literal Bedrock request (system prompt · transcript · tool names) and response
   (prose · tool calls · usage) for every loop iteration, so a wrong answer can be read
   against what the model was actually given rather than what we assume it was given.

   Only present when the service journalled `llm_call` events, which /api/agent/runs asks
   for from !IS_CLIENT_MODE — the same gate as this whole panel. Last in the panel because
   it is by far the bulkiest, and collapsed per call because one run is ~18 of them. */
function LlmExchange({ calls, replayedTurns }: { calls: LlmCall[]; replayedTurns: number }) {
  const failed = calls.filter((c) => c.error).length;
  return (
    <section>
      <div className="flex items-center justify-between gap-2">
        <TraceHead>Model exchange · dev only</TraceHead>
        <CopyBtn text={JSON.stringify(calls, null, 2)} label="copy all" />
      </div>
      <p className="text-[11.5px] mb-1.5" style={{ color: "var(--text-4)" }}>
        {calls.length} call{calls.length === 1 ? "" : "s"} to the model — exactly what was sent and what came back, one per loop iteration
        {failed > 0 && <>, including <span style={{ color: "var(--red)" }}>{failed} that failed</span></>}.
      </p>
      {/* Replay can't show bodies (they are not stored — see journal.capPayload). Say so, because
          a silently shorter list would misrepresent how many calls the run actually made. */}
      {replayedTurns > 0 && (
        <p className="text-[11.5px] mb-1.5" style={{ color: "var(--text-4)" }}>
          {replayedTurns} earlier turn{replayedTurns === 1 ? "" : "s"} replayed from the journal — the request/response bodies aren&apos;t stored, so they can only be read live. Re-ask to capture them.
        </p>
      )}
      <div className="flex flex-col gap-1">
        {calls.map((c, i) => <LlmCallRow key={`${c.iter}-${i}`} call={c} idx={i} />)}
      </div>
    </section>
  );
}

function CopyBtn({ text, label = "copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); }); }}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] shrink-0 cursor-pointer"
      style={{ border: "1px solid var(--border)", color: "var(--text-3)" }}
    >
      {done ? <Check size={10} style={{ color: "var(--green)" }} /> : <Copy size={10} />} {done ? "copied" : label}
    </button>
  );
}

/* One labelled payload. Scrolls INSIDE its own box (never widens the chat column) and wraps
   long lines, because a system prompt has no line breaks a <pre> can rely on. */
function RawBlock({ label, body }: { label: string; body: string }) {
  return (
    <div className="mt-1.5">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-[10.5px] font-bold uppercase tracking-wide" style={{ color: "var(--text-4)" }}>
          {label} · {body.length.toLocaleString("en-IN")} chars
        </span>
        <CopyBtn text={body} />
      </div>
      <pre
        className="text-[10.5px] leading-[1.45] font-mono overflow-auto rounded p-2 whitespace-pre-wrap break-words"
        style={{ maxHeight: 260, background: "var(--bg-secondary)", border: "1px solid var(--border)", color: "var(--text-2)" }}
      >{body}</pre>
    </div>
  );
}

function LlmCallRow({ call, idx }: { call: LlmCall; idx: number }) {
  const [open, setOpen] = useState(false);
  const { request: req, response: res } = call;
  return (
    <div className="rounded-md" style={{ border: "1px solid var(--border)" }}>
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-1.5 px-2 py-1.5 text-[11.5px] cursor-pointer text-left" style={{ color: "var(--text-2)" }}>
        {open ? <ChevronDown size={12} style={{ flexShrink: 0 }} /> : <ChevronRight size={12} style={{ flexShrink: 0 }} />}
        <span className="font-semibold">#{idx + 1}</span>
        <span className="font-mono truncate" style={{ color: "var(--text-3)" }}>{call.model}</span>
        <span className="ml-auto tabular-nums whitespace-nowrap" style={{ color: call.error ? "var(--red)" : "var(--text-4)" }}>
          {call.error
            ? `${call.error.name} · ${(call.ms / 1000).toFixed(1)}s · ${call.error.retriable ? "retried" : "gave up"}`
            : `${fmtTok(res.usage.inputTokens)}/${fmtTok(res.usage.outputTokens)} tok · ${(call.ms / 1000).toFixed(1)}s · ${res.stop_reason}`}
        </span>
      </button>
      {open && (
        <div className="px-2 pb-2">
          {call.error && <RawBlock label={`response · ERROR (attempt ${call.error.attempt + 1})`} body={`${call.error.name}: ${call.error.message}`} />}
          <RawBlock label="request · system prompt" body={req.system} />
          <RawBlock label={`request · messages (${req.messages.length})`} body={JSON.stringify(req.messages, null, 2)} />
          <RawBlock label={`request · tools offered (${req.tools.length}) · max_tokens ${req.max_tokens}`} body={req.tools.join(", ")} />
          {/* A failed call has no response to show — the ERROR block above is the response.
              Rendering the usual empty "(none)" blocks would read as "the model returned
              nothing", which is a different bug from "the call never landed". */}
          {!call.error && (
            <>
              <RawBlock label="response · text" body={res.text || "(no prose — tool calls only)"} />
              <RawBlock
                label={`response · tool calls (${res.tool_uses.length})`}
                body={res.tool_uses.length ? JSON.stringify(res.tool_uses, null, 2) : "(none)"}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* The reasoning trail shows only SUMMARIZED labels (the agent's natural-language intents)
   + knowledge lines — never raw tool/fn names or the figures they returned (#3). The
   status spinner rides the currently-active intent: earlier intents are done (✓), the
   last one spins while its (hidden) tool subprocesses run, then flips to ✓ on completion. */
function Trail({ items, live }: { items: TimelineItem[]; live?: boolean }) {
  let lastIntent = -1;
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === "intent") { lastIntent = i; break; }
  return (
    <div className="flex flex-col gap-1">
      {items.map((it, i) => {
        if (it.kind === "intent") {
          const active = !!live && i === lastIntent;
          return (
            <div key={i} className="flex items-start gap-1.5 text-[12.5px] py-[2px]" style={{ color: "var(--text-2)" }}>
              {active ? <Loader2 size={13} className="animate-spin" style={{ flexShrink: 0, marginTop: 2 }} /> : <Check size={13} style={{ color: "var(--green)", flexShrink: 0, marginTop: 2 }} />}
              <span>{it.text}</span>
            </div>
          );
        }
        if (it.kind === "kb") return <div key={i} className="flex items-center gap-1.5 text-[12px] py-[2px]" style={{ color: "var(--text-3)" }}><BookOpen size={13} /> {it.titles.length ? `Consulted knowledge: ${it.titles.slice(0, 2).join(", ")}` : "Consulted knowledge"}</div>;
        return null; // tool steps are internal — not surfaced
      })}
      {live && lastIntent === -1 && <div className="flex items-center gap-1.5 text-[12px] py-[2px]" style={{ color: "var(--text-4)" }}><Loader2 size={13} className="animate-spin" /> Working through your books…</div>}
    </div>
  );
}

/* DEV-only full trace: the SAME trail with the internal tool calls (raw fn name + result
   summary) surfaced for debugging. Only ever rendered inside "Why this answer", which is
   gated to !IS_CLIENT_MODE — customers never see fn names, but devs can debug. */
function DetailedTrail({ items }: { items: TimelineItem[] }) {
  return (
    <div className="flex flex-col gap-1">
      {items.map((it, i) => {
        if (it.kind === "intent") return <div key={i} className="text-[12px] italic py-[2px]" style={{ color: "var(--text-2)" }}>{it.text}</div>;
        if (it.kind === "kb") return <div key={i} className="flex items-center gap-1.5 text-[12px] py-[2px]" style={{ color: "var(--text-3)" }}><BookOpen size={13} /> {it.titles.length ? `Consulted knowledge: ${it.titles.slice(0, 2).join(", ")}` : "Consulted knowledge"}</div>;
        const done = it.summary !== undefined;
        return (
          <div key={i} className="flex items-start gap-1.5 text-[12px] py-[2px]" style={{ color: "var(--text-3)" }}>
            {done ? <Check size={13} style={{ color: "var(--green)", flexShrink: 0, marginTop: 2 }} /> : <Loader2 size={13} className="animate-spin" style={{ flexShrink: 0, marginTop: 2 }} />}
            <Database size={12} style={{ flexShrink: 0, marginTop: 2 }} />
            <span className="font-mono" style={{ color: "var(--text-2)" }}>{it.label}</span>
            {done && it.summary && <span style={{ color: "var(--text-4)" }}>· {it.summary}</span>}
          </div>
        );
      })}
    </div>
  );
}

function Clarify({ clarify, onSend }: { clarify: { question: string; options?: string[] }; onSend: (t: string) => void }) {
  const [v, setV] = useState("");
  return (
    <div className="rounded-lg p-2.5 mb-2" style={{ border: "1px solid color-mix(in srgb, var(--orange,#d97706) 40%, transparent)", background: "color-mix(in srgb, var(--orange,#d97706) 8%, transparent)" }}>
      <div className="flex items-center gap-1.5 mb-1.5 text-[12.5px] font-medium"><HelpCircle size={14} style={{ color: "var(--orange,#d97706)" }} /> {clarify.question}</div>
      {clarify.options?.length ? <div className="flex gap-1.5 flex-wrap">{clarify.options.map((o) => <button key={o} onClick={() => onSend(o)} className="px-2.5 py-1 rounded-md text-[12px]" style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>{o}</button>)}</div>
      : <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onSend(v.trim()); }} className="flex gap-1.5"><input value={v} onChange={(e) => setV(e.target.value)} placeholder="Type your answer…" className="flex-1 px-2 py-1 rounded-md text-[12.5px]" style={{ border: "1px solid var(--border)", background: "var(--bg-primary)", color: "var(--text-1)" }} /><button type="submit" className="px-2.5 py-1 rounded-md text-[12px]" style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>Send</button></form>}
    </div>
  );
}

const TABLE_TITLE: Record<string, string> = { get_voucher: "Vouchers", get_nature: "Ledger balances", get_group: "Parties", get_ledger: "Account activity", get_stock: "Stock" };
function toTable(d: { tool?: string; detail: unknown }): { title: string; columns: string[]; rows: string[][] } {
  const rows = (d.detail as Record<string, unknown>[]).slice(0, 200);
  const cols = rows.length ? Object.keys(rows[0]).filter((c) => c !== "detail") : [];
  const label = (c: string) => c.replace(/^p_/, "").replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
  const cell = (v: unknown) => (v == null ? "" : typeof v === "number" ? (Number.isInteger(v) ? v.toLocaleString("en-IN") : v.toFixed(2)) : typeof v === "object" ? "" : String(v));
  return { title: TABLE_TITLE[d.tool ?? ""] ?? (d.tool ?? "Data").replace(/_/g, " "), columns: cols.map(label), rows: rows.map((r) => cols.map((c) => cell(r[c]))) };
}
function friendlyFail(reason?: string): string {
  if (reason && /interrupted|restarted/i.test(reason)) return "That answer was interrupted — please ask again.";
  if (reason && /stopped by user/i.test(reason)) return "";
  return "Something went wrong reaching your live data. Please try again.";
}

/* The model is told to reference internal ids — a `cell` id per figure (c1, c3…) and a
   `table` id per chart (t2, t4…) — so it sprinkles "c1"/"(c3)"/"(tool result: t4)" through
   the prose. The guard, portals, and charts bind by VALUE / structured fields, not these
   ids, so they're pure noise for the reader — strip them all for display. */
function stripInternalRefs(md: string): string {
  return md
    // "(tool result: t4)" / "tool result t2" — internal table-id refs, incl. nested wrappers
    .replace(/[([【]?\s*tool\s+results?\s*:?\s*t\d+\s*[)\]】]?/gi, "")
    .replace(/\s*[[(【]\s*[ct]\d+(?:\s*,\s*[ct]\d+)*\s*[\])】]/gi, "") // (c1) [c1, c2] 【c3】
    // "(table t11)" / "(cell c4)" — MUST run before the bare-token rule below, which would
    // otherwise strip only the id and leave the literal "(table)" on screen.
    .replace(/\s*[[(【]\s*(?:table|cell|ref)\s*[ct]?\d*\s*[\])】]/gi, "")
    .replace(/\s*[†*]?\b[ct]\d+\b/g, "")                          // bare c1 / †c1
    .replace(/[ \t]{2,}/g, " ")                                  // collapse doubled spaces
    .replace(/\s+([.,;:)])/g, "$1")                              // tidy space-before-punct
    .replace(/\(\s*,[\s,]*\)/g, "")                              // drop "(, )" / "(,)" debris
    .replace(/\(\s*\)/g, "")                                     // drop empty parens left behind
    .replace(/\s+([.,;:)])/g, "$1")                              // final tidy after paren debris
    .replace(/[ \t]{2,}/g, " ");
}

/* themed mini-markdown with FIGURE PORTALS: ₹/%/ratio tokens that match a grounded
   cell become tappable chips. */
const FIG_TOKEN = /(₹\s*[\d,]+(?:\.\d+)?\s*(?:cr|crore|lakh|l|k)?|\d+(?:\.\d+)?%|\b\d\.\d{1,2}\b)/gi;
function Markdown({ text, figures, onFig }: { text: string; figures: Figure[]; onFig: (f: Figure) => void }) {
  const lines = stripInternalRefs(text).split("\n");
  const out: React.ReactNode[] = [];
  let i = 0;
  /* Block keys are a monotonic counter, NOT the line index. The list branch advances `i` past
     its own lines before pushing, so it used to take the NEXT block's index as its key — a
     list immediately followed by a table gave <ul> and <table> the SAME key. React then
     misreconciles siblings: the first paint looks right and a later re-render (streaming, or
     the answer arriving) garbles or drops the table. That is the "renders the first time,
     fails the second" report. A counter cannot collide. */
  let key = 0;
  const nextKey = () => `b${key++}`;
  const withFigs = (s: string, key: string) => {
    const nodes: React.ReactNode[] = [];
    s.split(FIG_TOKEN).forEach((part, k) => {
      if (!part) return;
      const val = k % 2 === 1 ? tokenValue(part) : null; // odd = captured token
      const cell = val != null ? figures.find((f) => figMatches(f.value, val)) : undefined;
      if (cell) nodes.push(<button key={`${key}-${k}`} onClick={() => onFig(cell)} className="underline decoration-dotted underline-offset-2" style={{ color: "var(--text-1)", cursor: "pointer", background: "none", border: 0, padding: 0, font: "inherit" }} title="How this was computed">{part}</button>);
      else nodes.push(<span key={`${key}-${k}`}>{part}</span>);
    });
    return nodes;
  };
  const inline = (s: string, key: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, k) => (p.startsWith("**") && p.endsWith("**") ? <strong key={`${key}-b${k}`}>{withFigs(p.slice(2, -2), `${key}-b${k}`)}</strong> : <span key={`${key}-s${k}`}>{withFigs(p, `${key}-s${k}`)}</span>));
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*$/.test(l)) { i++; continue; }
    if (/^#{1,4}\s/.test(l)) { const lvl = l.match(/^#+/)![0].length; out.push(<div key={nextKey()} className="font-semibold mt-2.5 mb-1" style={{ fontSize: lvl <= 2 ? 14 : 13 }}>{inline(l.replace(/^#+\s/, ""), `h${i}`)}</div>); i++; continue; }
    if (/^\s*---+\s*$/.test(l)) { out.push(<hr key={nextKey()} className="my-2" style={{ border: 0, borderTop: "1px solid var(--border)" }} />); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      // Parse the table; capture the separator row's alignment markers, then drop it.
      const startKey = i;
      const rows: string[][] = [];
      const isSep = (x: string) => /^:?-+:?$/.test(x);
      let markers: string[] = [];
      const isRowLine = (x: string | undefined) => x !== undefined && /^\s*\|.*\|\s*$/.test(x);
      while (i < lines.length) {
        if (isRowLine(lines[i])) {
          const c = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((x) => x.trim());
          if (c.every(isSep)) markers = c.map((x) => (x.startsWith(":") && x.endsWith(":") ? "center" : x.endsWith(":") ? "right" : x.startsWith(":") ? "left" : "auto"));
          else rows.push(c);
          i++;
          continue;
        }
        /* Tolerate blank line(s) BETWEEN rows. The models routinely emit tables as
           "| row |\n\n| row |\n\n| row |", which is not strictly valid markdown. Stopping at
           the first blank line turned one table into a STACK of one-row tables, each sizing
           its columns to its own content — so nothing lined up. That is the "unaligned table"
           report; 306 of 440 tables in the journal were hitting it. Only skip the blanks when
           the next non-blank line is itself a row, so a table still ends where it should. */
        if (/^\s*$/.test(lines[i])) {
          let j = i;
          while (j < lines.length && /^\s*$/.test(lines[j])) j++;
          if (isRowLine(lines[j])) { i = j; continue; }
        }
        break;
      }
      const header = rows[0] ?? [];
      const data = rows.slice(1);
      // A cell reads as numeric if, stripped of ₹ % , ( ) + - . and spaces, it's all digits
      // (so "4,20,000", "18%", "(1,200)" count; labels like "Apr" don't).
      const isNum = (s: string) => { const t = s.replace(/[₹%,()+\-\s.]/g, ""); return t.length > 0 && /^\d+$/.test(t); };
      // Explicit markdown alignment wins; else infer right-align for all-numeric columns.
      const colAlign = header.map((_, ci) => {
        const m = markers[ci];
        if (m && m !== "auto") return m;
        const vals = data.map((r) => r[ci]).filter((x) => x != null && x.trim() !== "");
        return vals.length > 0 && vals.every(isNum) ? "right" : "left";
      });
      const alignCls = (ci: number) => (colAlign[ci] === "right" ? "text-right tabular-nums" : colAlign[ci] === "center" ? "text-center" : "text-left");
      // Wide comparison tables scroll horizontally rather than squishing (#2, Option 1).
      out.push(
        <div key={nextKey()} className="my-1.5 overflow-x-auto" style={{ maxWidth: "100%" }}>
          <table className="text-[12.5px]" style={{ borderCollapse: "collapse", minWidth: "100%" }}>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => ri === 0
              ? <th key={ci} className={`py-1 px-2.5 font-semibold whitespace-nowrap ${alignCls(ci)}`} style={{ borderBottom: "1px solid var(--border)" }}>{inline(c, `t${startKey}-${ri}-${ci}`)}</th>
              : <td key={ci} className={`py-1 px-2.5 whitespace-nowrap ${alignCls(ci)}`} style={{ borderBottom: "1px solid color-mix(in srgb, var(--border) 60%, transparent)" }}>{inline(c, `t${startKey}-${ri}-${ci}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
      continue;
    }
    if (/^\s*[-*]\s/.test(l)) { const lis: string[] = []; while (i < lines.length && /^\s*[-*]\s/.test(lines[i])) { lis.push(lines[i].replace(/^\s*[-*]\s/, "")); i++; } out.push(<ul key={nextKey()} className="my-1 pl-4 list-disc">{lis.map((li, k) => <li key={k}>{inline(li, `li${i}-${k}`)}</li>)}</ul>); continue; }
    out.push(<p key={nextKey()} className="my-1.5 leading-relaxed">{inline(l, `p${i}`)}</p>); i++;
  }
  return <>{out}</>;
}

export default AgentChatCard;
