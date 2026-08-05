/* Turn snapshots — the durable render payload stored in agent.turns.payload.

   WHY A SNAPSHOT AND NOT EVENT REPLAY: the card's tables come from `tool_result` payloads,
   which 004_journal_retention.sql prunes at 90 days. Replaying events would silently start
   losing visible tables from older threads. `turns` is the permanent transcript; `events`
   is for replaying a RECENT run.

   WHY WE STORE RAW ROWS, NOT FORMATTED TABLES: the client already owns the row→table
   transform (`toTable()` in agent-chat-card.tsx — column labelling, number locale, the
   object→"" guard). Duplicating it here would create two copies that drift, and this file
   would silently become the source of formatting bugs. So we persist `{tool, detail}` —
   exactly the shape `toTable()` already consumes — and the client formats at render time.
   One source of truth for presentation; the service only carries data.

   Pure + dependency-free so it unit-tests without a DB or a live run. */

import type { AgentEvent } from "./events";

/** Bump when the payload shape changes in a way older readers can't handle. The client
 *  switches on it, so old snapshots keep rendering instead of needing a data migration. */
export const SNAPSHOT_VERSION = 1;

/* ── the two payload kinds the service writes ──────────────────────────────── */

/** A user's question. The service stores only what it knows; the client synthesises the
 *  ChatMessage (id, intent) at render time. */
export interface UserTurnPayload {
  v: number;
  kind: "user_question";
  text: string;
  /** File names only. OCR `rawText` is deliberately dropped — it exists to feed the model
   *  in-session (MAX_RAWTEXT_CHARS = 6000 per file), never to be re-rendered, and keeping
   *  it would put document bodies in the permanent transcript. */
  attachments?: Array<{ fileName: string; documentType?: string | null }>;
}

export interface SnapshotFigure {
  id?: string;
  value?: number;
  unit?: string;
  label?: string;
  source?: Record<string, unknown>;
}

/** Raw rows for one tool result, in the shape the client's `toTable()` consumes. */
export interface SnapshotTable {
  tool: string;
  detail: Array<Record<string, unknown>>;
  /** True row count when `detail` is a slice (journal.capPayload caps at 200 rows). */
  rowCount?: number;
  truncated?: boolean;
}

/** Mirrors the client's TimelineItem union (agent-chat-card.tsx). */
export type SnapshotStep =
  | { kind: "intent"; text: string }
  | { kind: "tool"; label: string; summary?: string }
  | { kind: "kb"; titles: string[] };

export interface AgentTurnPayload {
  v: number;
  kind: "agent_run";
  runId: string;
  /** `interrupted` is not a run status — it is how a run killed mid-flight (deploy,
   *  reconcileOrphans, abandoned clarification) reads in the transcript, so the thread
   *  stays honest instead of showing an empty assistant bubble. */
  status: "completed" | "failed" | "interrupted";
  answer: string;
  /** Already-bound visuals (bindCharts baked the data in) — stored verbatim. */
  charts: unknown[];
  figures: SnapshotFigure[];
  tables: SnapshotTable[];
  steps: SnapshotStep[];
  /** Figures the guard stripped as ungrounded. Non-negotiable: losing it silently upgrades
   *  a caveated answer into a clean one. */
  guarded: string[];
  observation: string;
  followUps: string[];
  usage?: Record<string, unknown>;
  /** Server-measured wall clock (finished_at − started_at). The client's own elapsedMs uses
   *  performance.now() and cannot survive a reload. */
  elapsedMs?: number;
  failureReason?: string;
  /** Set when shedTables() dropped rows to fit the byte ceiling. */
  truncated?: boolean;
}

export type TurnPayload = UserTurnPayload | AgentTurnPayload;

/* ── size ceiling ──────────────────────────────────────────────────────────────
   Generous on purpose. The guiding rule is "a revisited turn renders exactly what the user
   saw live", so the ceiling must sit ABOVE a normal multi-table answer, not cut into it —
   journal.capPayload already bounded each table to the 200 rows the card displays. Measured
   context: agent.events ran ~131 KB/run BEFORE that cap, with one pathological payload at
   3.4 MB. A turn is one answer plus its already-capped tables, so 512 KB is a ceiling a real
   answer essentially never reaches, and when it does we shed table ROWS rather than the
   answer. */
export const MAX_SNAPSHOT_BYTES = 512 * 1024;

/** Bring an oversized snapshot under the ceiling by emptying table `detail` — largest table
 *  first — until it fits. Answer, charts, figures and steps are never dropped: they are
 *  small and they are the turn's substance. Pure. */
export function shedTables(p: AgentTurnPayload): AgentTurnPayload {
  if (JSON.stringify(p).length <= MAX_SNAPSHOT_BYTES) return p;

  // Work on copies — callers (and tests) must not see their input mutated.
  const tables = p.tables.map((t) => ({ ...t }));
  // Largest first, by serialized size of the rows we would drop.
  const order = tables
    .map((t, i) => ({ i, size: JSON.stringify(t.detail ?? []).length }))
    .sort((a, b) => b.size - a.size);

  let out: AgentTurnPayload = { ...p, tables, truncated: true };
  for (const { i } of order) {
    if (JSON.stringify(out).length <= MAX_SNAPSHOT_BYTES) break;
    const t = tables[i];
    if (!t.detail?.length) continue;
    tables[i] = {
      ...t,
      rowCount: t.rowCount ?? t.detail.length,
      detail: [],
      truncated: true,
    };
    out = { ...out, tables };
  }
  return out;
}

/* ── the reducer ───────────────────────────────────────────────────────────── */

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * Reduce a run's journaled events into the durable assistant turn.
 *
 * This deliberately mirrors the AgentChatCard's own SSE reducer, event for event, so a
 * revisited turn renders identically to the live one. The card is the spec; if its handling
 * of an event changes, change this with it.
 *
 * Reading the STORED events (not the loop's in-memory state) is what makes that guarantee
 * hold: the stored copy is what capPayload already trimmed to the rows the card displays, so
 * we cannot accidentally persist more — or less — than the user saw.
 */
export function buildAgentTurn(
  runId: string,
  events: AgentEvent[],
  opts: { status?: AgentTurnPayload["status"]; elapsedMs?: number } = {},
): AgentTurnPayload {
  let answer = "";
  let charts: unknown[] = [];
  let figures: SnapshotFigure[] = [];
  let guarded: string[] = [];
  let observation = "";
  let followUps: string[] = [];
  let usage: Record<string, unknown> | undefined;
  let failureReason: string | undefined;
  let completed = false;
  let failed = false;
  const tables: SnapshotTable[] = [];
  const steps: SnapshotStep[] = [];

  for (const e of events) {
    const p = e.payload ?? {};
    switch (e.type) {
      case "step_intent":
        steps.push({ kind: "intent", text: str(p.text) });
        break;

      case "tool_call":
        steps.push({ kind: "tool", label: str(p.label) });
        break;

      case "tool_result": {
        // Attach the summary to the most recent tool step still missing one — the same
        // back-fill the card does, because tool_call and tool_result are separate events.
        for (let i = steps.length - 1; i >= 0; i--) {
          const s = steps[i];
          if (s.kind === "tool" && s.summary === undefined) {
            steps[i] = { ...s, summary: str(p.summary) };
            break;
          }
        }
        const detail = arr(p.detail) as Array<Record<string, unknown>>;
        if (detail.length) {
          tables.push({
            tool: str(p.tool),
            detail,
            // capPayload records these when it sliced the rows.
            rowCount: typeof p.detail_row_count === "number" ? p.detail_row_count : undefined,
            truncated: p.detail_truncated === true ? true : undefined,
          });
        }
        break;
      }

      case "kb_retrieval":
        steps.push({ kind: "kb", titles: arr(p.doc_titles).map(str).filter(Boolean) });
        break;

      // The narrative arrives here, NOT on run_completed (which carries no narrative — see
      // the card's finalize()). Last one wins.
      case "answer_delta":
        answer = str(p.markdown);
        break;

      case "run_completed":
        completed = true;
        charts = arr(p.charts);
        figures = arr(p.figures) as SnapshotFigure[];
        guarded = arr(p.guarded).map(str).filter(Boolean);
        observation = str(p.observation);
        followUps = arr(p.follow_ups).map(str).filter(Boolean);
        usage = (p.usage as Record<string, unknown>) ?? undefined;
        break;

      case "run_failed":
        failed = true;
        failureReason = str(p.reason);
        break;

      default:
        // run_started / figure / clarification / verification carry nothing the transcript
        // needs: `figure` events only drive the live numbers strip (the durable figures come
        // from run_completed), and the rest are in-flight UI or audit detail. `llm_call` lands
        // here too and MUST stay here — the dev LLM trace is a live debugging surface, not
        // part of the answer a restored thread replays.
        break;
    }
  }

  const status: AgentTurnPayload["status"] =
    opts.status ?? (failed ? "failed" : completed ? "completed" : "interrupted");

  return shedTables({
    v: SNAPSHOT_VERSION,
    kind: "agent_run",
    runId,
    status,
    answer,
    charts,
    figures,
    tables,
    steps,
    guarded,
    observation,
    followUps,
    usage,
    elapsedMs: opts.elapsedMs,
    failureReason,
  });
}

/** The user turn for a run. Drops OCR `rawText` and every extracted finance field — the
 *  transcript needs the file's NAME, not its contents. */
export function buildUserTurn(
  question: string,
  attachments: Array<{ fileName?: string; documentType?: string | null }> = [],
): UserTurnPayload {
  const files = attachments
    .filter((a) => a && typeof a.fileName === "string" && a.fileName.trim())
    .map((a) => ({ fileName: String(a.fileName).slice(0, 300), documentType: a.documentType ?? null }));
  return {
    v: SNAPSHOT_VERSION,
    kind: "user_question",
    text: question,
    ...(files.length ? { attachments: files } : {}),
  };
}

/** Title from the first question — mirrors the client's deriveTitle (44 chars + ellipsis)
 *  so an imported thread and a server-created one are titled identically. */
export function deriveTitle(question: string): string {
  const oneLine = (question ?? "").replace(/\s+/g, " ").trim();
  if (!oneLine) return "New chat";
  return oneLine.length > 44 ? `${oneLine.slice(0, 44)}…` : oneLine;
}
