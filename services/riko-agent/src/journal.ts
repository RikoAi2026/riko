/* The run journal: append-only events + run rows in Postgres (schema `agent`), plus an
   in-process pub/sub so live events reach connected SSE clients. The journal is the
   ONLY run state — a resume or SSE reconnect replays from it (§6, §13.2).

   Single-process model for P1: the loop and SSE share one Node process, so an
   EventEmitter bridges appends to subscribers. Multi-process (P5) would swap this for
   LISTEN/NOTIFY; the persisted events are the source of truth either way. */

import { EventEmitter } from "node:events";
import type pg from "pg";
import type { AgentEvent, EventType, RunStatus } from "./events";

export interface RunRow {
  id: string;
  thread_id: string;
  company_id: number;
  user_id: string;
  question: string;
  status: RunStatus;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  final: unknown;
  /** Selected by `select *` in getRun; used to stamp a turn's server-measured duration. */
  started_at?: string;
  finished_at?: string | null;
}

export interface CreateRunInput {
  threadId: string;
  companyId: number;
  userId: string;
  question: string;
}

const bus = new EventEmitter();
bus.setMaxListeners(0);
const liveTopic = (runId: string) => `run:${runId}`;

/* ── durable-payload cap (docs/architecture/agent-loop.md, journal) ─────────────────────────────
   Measured on dev-RDS 2026-07-25: agent.events was 43 MB over 328 runs (~131 KB/run) with
   `tool_result` accounting for 88% of the bytes and one payload at 3.4 MB — unbounded,
   because we stringified whole result sets forever. At 1k runs/day that is ~48 GB/year on
   the SAME instance as the Tally mirror.

   We cap the DURABLE copy only: live SSE subscribers still receive the full payload, so
   nothing changes on screen during a run.

   MAX_DETAIL_ROWS deliberately equals the 200-row slice in agent-chat-card's `toTable()`,
   which is what the full-table panel and PDF export actually render. So a REPLAYED run
   (mid-run SSE reconnect) renders identically to a live one — the rows we drop were never
   displayed. ⚠️ If that slice changes, change this together with it or replay silently
   starts losing visible rows. */
const MAX_DETAIL_ROWS = 200;
const MAX_PAYLOAD_BYTES = 256 * 1024;

/* The DEV-only `llm_call` trace (loop.ts LlmTrace) is the one payload the `detail` cap above
   cannot touch: its bulk is the system prompt + the whole transcript, re-sent every iteration,
   so a single run would durably store O(iters²) of prompt text. The LIVE copy keeps everything
   — that is the point of the trace — and the durable copy keeps the shape plus the response
   (bounded by max_tokens) and records the sizes it dropped, so a replayed run says
   "bodies_dropped" rather than silently showing an empty request. */
function capLlmCall(payload: Record<string, unknown>): Record<string, unknown> {
  const req = (payload.request ?? {}) as Record<string, unknown>;
  const messages = Array.isArray(req.messages) ? req.messages : [];
  return {
    ...payload,
    request: {
      model: req.model,
      max_tokens: req.max_tokens,
      tools: req.tools,
      system_chars: typeof req.system === "string" ? req.system.length : 0,
      message_count: messages.length,
      message_chars: JSON.stringify(messages).length,
      bodies_dropped: true,
    },
  };
}

/** Shrink one event payload for storage. Pure + exported for unit tests. */
export function capPayload(payload: Record<string, unknown>, type?: EventType): Record<string, unknown> {
  if (type === "llm_call") return capLlmCall(payload);

  let out = payload;

  const detail = payload.detail;
  if (Array.isArray(detail) && detail.length > MAX_DETAIL_ROWS) {
    out = {
      ...payload,
      detail: detail.slice(0, MAX_DETAIL_ROWS),
      detail_row_count: detail.length,
      detail_truncated: true,
    };
  }

  // Backstop for anything still oversized (a few very wide rows, or a big non-`detail`
  // field). Drop the bulky part rather than the event: the timeline summary is what makes
  // a run explainable, and losing the event entirely would break seq-based replay.
  if (JSON.stringify(out).length > MAX_PAYLOAD_BYTES) {
    const { detail: _dropped, ...rest } = out;
    out = { ...rest, detail: [], detail_row_count: Array.isArray(detail) ? detail.length : undefined, detail_truncated: true, detail_dropped_oversize: true };
  }
  return out;
}

export class Journal {
  constructor(private pool: pg.Pool) {}

  async createRun(input: CreateRunInput): Promise<string> {
    const res = await this.pool.query(
      `insert into agent.runs (thread_id, company_id, user_id, question)
       values ($1,$2,$3,$4) returning id`,
      [input.threadId, input.companyId, input.userId, input.question],
    );
    return res.rows[0].id as string;
  }

  /**
   * The previous completed turns of a thread, oldest-first — so a new run can be seeded with
   * conversation context and short follow-ups resolve.
   *
   * WHY: every run used to start with ONLY the current question. `thread_id` was recorded and
   * never read, so "and in fy 21-22?" arrived with no idea that the previous turn asked for the
   * BEST MONTH of sales — and the model reasonably answered with a generic overview.
   *
   * Deliberately (question, answer) pairs only — NOT the tool transcript. Input tokens already
   * run 20–35k per run; replaying prior tool results would multiply that for little gain, since
   * the answer already contains the figures. Narratives are truncated for the same reason.
   */
  async recentTurns(
    threadId: string,
    limit = 4,
    maxNarrativeChars = 1200,
  ): Promise<Array<{ question: string; answer: string }>> {
    const res = await this.pool.query(
      `select question, final->>'narrative' as narrative
         from agent.runs
        where thread_id = $1 and status = 'completed'
          and coalesce(final->>'narrative', '') <> ''
        order by started_at desc
        limit $2`,
      [threadId, limit],
    );
    return (res.rows as Array<{ question: string; narrative: string }>)
      .reverse() // oldest-first, so the transcript reads in order
      .map((r) => ({
        question: r.question,
        answer: r.narrative.length > maxNarrativeChars
          ? `${r.narrative.slice(0, maxNarrativeChars)}…`
          : r.narrative,
      }));
  }

  /* ── admin: run inspection ──────────────────────────────────────────────────
     Read-only views over the journal for the /admin → Agent → Runs tab. Every bug fixed in
     the week of 2026-07-27 was found by hand-querying these two tables over SSH; this makes
     that a click.

     NOTE the jsonb guard: `final->'uncovered'` is an array on most rows but a SCALAR on some
     (older/odd model output), and jsonb_array_length() on a scalar raises — a plain
     `jsonb_typeof(...) = 'array'` in a WHERE clause does NOT reliably short-circuit, it just
     errors the whole query. Normalising through a CASE to a real array always works. */
  async recentRuns(opts: { limit?: number; filter?: string; offset?: number } = {}): Promise<unknown[]> {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    // Keyset paging would be nicer, but started_at is not unique and the admin list is small and
    // newest-first; OFFSET is honest here and keeps the filter clauses untouched.
    const offset = Math.max(opts.offset ?? 0, 0);
    const uncovered = `case when jsonb_typeof(final->'uncovered')='array' then final->'uncovered' else '[]'::jsonb end`;
    const partial = `(final->>'narrative' ilike '%couldn''t fully complete%' or final->>'narrative' ilike '%Stopped early%')`;
    const where: Record<string, string> = {
      all: "true",
      failed: "status = 'failed'",
      partial: partial,
      uncovered: `jsonb_array_length(${uncovered}) > 0`,
      // anything a reviewer would want to look at, in one filter
      attention: `(status = 'failed' or ${partial} or jsonb_array_length(${uncovered}) > 0)`,
      costly: "cost_usd > 0.10",
    };
    const clause = where[opts.filter ?? "all"] ?? "true";
    const res = await this.pool.query(
      `select id, thread_id, company_id, question, status, model,
              input_tokens, output_tokens, round(cost_usd, 4)::float8 as cost_usd,
              started_at, finished_at,
              round(extract(epoch from (finished_at - started_at)))::int as secs,
              jsonb_array_length(${uncovered}) as uncovered_count,
              left(coalesce(final->>'narrative',''), 240) as preview
         from agent.runs
        where ${clause}
        order by started_at desc
        limit $1 offset $2`,
      [limit, offset],
    );
    return res.rows;
  }

  /** Headline counts for the tab's filter chips — one query, not six. */
  async runStats(): Promise<Record<string, number>> {
    const uncovered = `case when jsonb_typeof(final->'uncovered')='array' then final->'uncovered' else '[]'::jsonb end`;
    const res = await this.pool.query(
      `select count(*)::int as total,
              count(*) filter (where status = 'failed')::int as failed,
              count(*) filter (where final->>'narrative' ilike '%couldn''t fully complete%'
                                  or final->>'narrative' ilike '%Stopped early%')::int as partial,
              count(*) filter (where jsonb_array_length(${uncovered}) > 0)::int as uncovered,
              count(*) filter (where cost_usd > 0.10)::int as costly,
              count(*) filter (where started_at > now() - interval '24 hours')::int as last_24h,
              round(coalesce(sum(cost_usd), 0), 2)::float8 as spend_usd
         from agent.runs`,
    );
    return res.rows[0] as Record<string, number>;
  }

  /** One run's full trajectory, for the detail view. */
  async runTrace(runId: string): Promise<{ run: RunRow | null; events: AgentEvent[] }> {
    const run = await this.getRun(runId);
    if (!run) return { run: null, events: [] };
    const res = await this.pool.query(
      `select seq, ts, type, payload from agent.events where run_id = $1 order by seq asc`,
      [runId],
    );
    return {
      run,
      events: res.rows.map((r) => ({
        seq: r.seq as number,
        ts: String(r.ts),
        type: r.type as EventType,
        payload: r.payload as Record<string, unknown>,
      })),
    };
  }

  async getRun(runId: string): Promise<RunRow | null> {
    const res = await this.pool.query(`select * from agent.runs where id = $1`, [runId]);
    return (res.rows[0] as RunRow) ?? null;
  }

  /** Next seq for a run (authoritative from the DB — safe across a restart/resume). */
  private async nextSeq(runId: string): Promise<number> {
    const res = await this.pool.query(
      `select coalesce(max(seq), -1) + 1 as n from agent.events where run_id = $1`,
      [runId],
    );
    return res.rows[0].n as number;
  }

  /** Append one event; persists then publishes to live subscribers. Returns its seq. */
  async append(runId: string, type: EventType, payload: Record<string, unknown>): Promise<number> {
    const seq = await this.nextSeq(runId);
    const res = await this.pool.query(
      `insert into agent.events (run_id, seq, type, payload)
       values ($1,$2,$3,$4) returning ts`,
      // Stored copy is capped (see capPayload); the live event below carries the full payload.
      [runId, seq, type, JSON.stringify(capPayload(payload, type))],
    );
    const evt: AgentEvent = { seq, ts: String(res.rows[0].ts), type, payload };
    bus.emit(liveTopic(runId), evt);
    return seq;
  }

  /** Persisted events with seq > afterSeq (replay). */
  async eventsSince(runId: string, afterSeq: number): Promise<AgentEvent[]> {
    const res = await this.pool.query(
      `select seq, ts, type, payload from agent.events
       where run_id = $1 and seq > $2 order by seq asc`,
      [runId, afterSeq],
    );
    return res.rows.map((r) => ({
      seq: r.seq as number,
      ts: String(r.ts),
      type: r.type as EventType,
      payload: r.payload as Record<string, unknown>,
    }));
  }

  async setStatus(runId: string, status: RunStatus): Promise<void> {
    await this.pool.query(`update agent.runs set status = $2 where id = $1`, [runId, status]);
  }

  async setModel(runId: string, model: string): Promise<void> {
    await this.pool.query(`update agent.runs set model = $2 where id = $1`, [runId, model]);
  }

  async addUsage(runId: string, inTok: number, outTok: number, costUsd: number): Promise<void> {
    await this.pool.query(
      `update agent.runs set input_tokens = input_tokens + $2,
         output_tokens = output_tokens + $3, cost_usd = cost_usd + $4 where id = $1`,
      [runId, inTok, outTok, costUsd],
    );
  }

  async finish(runId: string, status: RunStatus, final: unknown): Promise<void> {
    await this.pool.query(
      `update agent.runs set status = $2, final = $3, finished_at = now() where id = $1`,
      [runId, status, final == null ? null : JSON.stringify(final)],
    );
  }

  /** Boot reconciliation: a run left 'running'/'awaiting_user' by a CRASHED process is
   *  orphaned (its in-memory loop is gone). Mark each failed + emit run_failed so a
   *  reconnecting SSE client terminates cleanly instead of hanging forever. Safe for the
   *  single-process model (on boot there are no live runs); a multi-process deployment
   *  (P6+/Fargate) must scope this by an instance/heartbeat marker, not blanket-fail. */
  async reconcileOrphans(): Promise<string[]> {
    const res = await this.pool.query(
      `select id from agent.runs where status in ('running','awaiting_user')`,
    );
    const ids: string[] = [];
    for (const row of res.rows) {
      const runId = row.id as string;
      await this.append(runId, "run_failed", { reason: "service restarted — run was interrupted; please re-ask" });
      await this.finish(runId, "failed", null);
      ids.push(runId);
    }
    // Returns the ids, not a count, so the caller can record an `interrupted` turn for each.
    // Without that, a thread keeps a question with no answer under it forever.
    return ids;
  }

  /** Subscribe to live events for a run. Returns an unsubscribe fn. */
  subscribe(runId: string, fn: (evt: AgentEvent) => void): () => void {
    const topic = liveTopic(runId);
    bus.on(topic, fn);
    return () => bus.off(topic, fn);
  }
}
