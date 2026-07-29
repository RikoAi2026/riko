/* Chat threads + turns: the durable transcript behind the chat side panel
   (docs/CHAT-HISTORY-PERSISTENCE-PLAN.md §3-§5).

   Every method is scoped by (user_id, company_id) IN THE SQL, never by the caller
   remembering to check. A thread id is guessable-ish and arrives from the browser, so
   ownership is enforced where it cannot be forgotten.

   No DELETE anywhere: agent_svc is granted none (002_agent_role.sql, "deliberately NO
   DELETE"), so removal is `deleted_at` and retention stays the owner's cron job. */

import type pg from "pg";
import {
  buildAgentTurn,
  buildUserTurn,
  deriveTitle,
  type AgentTurnPayload,
  type TurnPayload,
} from "./snapshot";
import type { AgentEvent } from "./events";

export interface ThreadRow {
  id: string;
  title: string;
  pinned: boolean;
  created_at: string;
  last_active: string;
}

export interface TurnRow {
  seq: number;
  run_id: string | null;
  role: "user" | "assistant";
  payload: TurnPayload;
  created_at: string;
}

export interface Owner {
  userId: string;
  companyId: number;
}

/** Opaque keyset cursor over (pinned, last_active, id) — the list's exact sort order.
 *  Keyset, not OFFSET: `last_active` bumps whenever a thread gets a new turn, so an
 *  OFFSET page would skip or repeat rows while the user scrolls. */
interface Cursor {
  p: boolean;
  t: string;
  i: string;
}

export function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify(c)).toString("base64url");
}

export function decodeCursor(raw: string | undefined | null): Cursor | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (typeof c?.t !== "string" || typeof c?.i !== "string") return null;
    return { p: Boolean(c.p), t: c.t, i: c.i };
  } catch {
    return null;
  }
}

export const DEFAULT_THREAD_PAGE = 20; // plan decision 3: "20 threads, then Load more"
export const DEFAULT_TURN_PAGE = 30;
const MAX_PAGE = 100;

const clamp = (n: unknown, dflt: number): number => {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return dflt;
  return Math.min(Math.floor(v), MAX_PAGE);
};

export class ThreadStore {
  constructor(private pool: pg.Pool) {}

  /* ── writes ──────────────────────────────────────────────────────────────── */

  /**
   * Create the thread on its first turn, or bump `last_active` on every later one.
   *
   * Returns false when the id exists but belongs to someone else — the ON CONFLICT guard
   * filters the update by owner, so a mismatched row yields no RETURNING row. Callers must
   * treat false as "do not write turns here": without it, posting a run with a guessed
   * thread id would append into another tenant's transcript.
   */
  async upsertThread(id: string, o: Owner, firstQuestion?: string): Promise<boolean> {
    const res = await this.pool.query(
      `insert into agent.threads (id, user_id, company_id, title)
       values ($1, $2, $3, $4)
       on conflict (id) do update
          set last_active = now(),
              -- a new question in a soft-deleted thread revives it; the alternative is
              -- silently appending turns nothing can ever display.
              deleted_at  = null,
              -- never overwrite a manual rename, nor a title we already derived
              title = case
                        when agent.threads.title_pinned then agent.threads.title
                        when agent.threads.title <> ''   then agent.threads.title
                        else excluded.title
                      end
        where agent.threads.user_id = excluded.user_id
          and agent.threads.company_id = excluded.company_id
       returning id`,
      [id, o.userId, o.companyId, firstQuestion ? deriveTitle(firstQuestion) : ""],
    );
    return res.rowCount === 1;
  }

  /**
   * Append a turn, assigning `seq` as max+1 inside the INSERT.
   *
   * Not a sequence: agent_svc holds no USAGE on sequences, so bigserial would fail as the
   * service role. The aggregate subselect always yields exactly one row (max over zero rows
   * is null → seq 0), and ON CONFLICT DO NOTHING makes a concurrent append lose rather than
   * error — hence the single retry. Returns null if it still lost (caller just logs).
   */
  async appendTurn(
    threadId: string,
    role: "user" | "assistant",
    payload: TurnPayload,
    runId: string | null = null,
    clientId: string | null = null,
  ): Promise<number | null> {
    /* Client-authored turns carry a position key so a reload can't re-post them (006). Checked
       up front for the common case; the partial unique index is the backstop that makes two
       concurrent tabs safe, and its violation is success — the turn is stored either way. */
    if (clientId) {
      const seen = await this.pool.query(
        `select seq from agent.turns where thread_id = $1 and client_id = $2 limit 1`,
        [threadId, clientId],
      );
      if (seen.rowCount === 1) return seen.rows[0].seq as number;
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await this.pool.query(
          `insert into agent.turns (thread_id, seq, run_id, role, payload, client_id)
           select $1, coalesce(max(seq), -1) + 1, $2::uuid, $3, $4::jsonb, $5
             from agent.turns where thread_id = $1
           on conflict (thread_id, seq) do nothing
           returning seq`,
          [threadId, runId, role, JSON.stringify(payload), clientId],
        );
        if (res.rowCount === 1) return res.rows[0].seq as number;
      } catch (e) {
        // 23505 = unique_violation on turns_thread_client_idx: another tab won the race and
        // the turn IS persisted. Anything else is a real failure.
        if ((e as { code?: string }).code === "23505") return null;
        throw e;
      }
    }
    return null;
  }

  /** True when this run already has its assistant turn — `finish` can be reached more than
   *  once (verify retry, forceFinish, a reconciled orphan), and the transcript must not
   *  grow a duplicate answer. */
  async hasAssistantTurn(runId: string): Promise<boolean> {
    const res = await this.pool.query(
      `select 1 from agent.turns where run_id = $1 and role = 'assistant' limit 1`,
      [runId],
    );
    return res.rowCount === 1;
  }

  /** Does this thread belong to this owner? Checked before writing an answer, because the
   *  answer path can be reached from places that never saw the upsert's verdict (a resumed
   *  clarification, boot reconciliation) and must not append into a foreign transcript. */
  async ownsThread(threadId: string, o: Owner): Promise<boolean> {
    const res = await this.pool.query(
      `select 1 from agent.threads where id = $1 and user_id = $2 and company_id = $3 limit 1`,
      [threadId, o.userId, o.companyId],
    );
    return res.rowCount === 1;
  }

  /** The user turn for a run: thread upsert + question. Safe to call before the loop starts. */
  async recordQuestion(
    threadId: string,
    o: Owner,
    question: string,
    attachments: Array<{ fileName?: string; documentType?: string | null }> = [],
  ): Promise<boolean> {
    const ok = await this.upsertThread(threadId, o, question);
    if (!ok) return false;
    await this.appendTurn(threadId, "user", buildUserTurn(question, attachments));
    return true;
  }

  /** The assistant turn for a finished run, reduced from its own journaled events. */
  async recordAnswer(
    threadId: string,
    runId: string,
    events: AgentEvent[],
    opts: { status?: AgentTurnPayload["status"]; elapsedMs?: number } = {},
  ): Promise<number | null> {
    if (await this.hasAssistantTurn(runId)) return null;
    const payload = buildAgentTurn(runId, events, opts);
    const seq = await this.appendTurn(threadId, "assistant", payload, runId);
    // Answering is activity: keep the sidebar's ordering truthful even for a long run that
    // started before other threads were touched.
    await this.pool.query(`update agent.threads set last_active = now() where id = $1`, [threadId]);
    return seq;
  }

  /* ── reads ───────────────────────────────────────────────────────────────── */

  /**
   * One page of a user's threads in one company: pinned first, most-recent first.
   *
   * `q` filters on title with ILIKE and NO trigram index, on purpose: the query is always
   * scoped to one (user_id, company_id), so the scan covers one person's threads, and the
   * partial index above already reduces to exactly that set.
   */
  async listThreads(
    o: Owner,
    opts: { limit?: number; cursor?: string | null; q?: string | null } = {},
  ): Promise<{ threads: ThreadRow[]; nextCursor: string | null }> {
    const limit = clamp(opts.limit, DEFAULT_THREAD_PAGE);
    const cur = decodeCursor(opts.cursor);
    const q = (opts.q ?? "").trim();

    const where: string[] = [`user_id = $1`, `company_id = $2`, `deleted_at is null`];
    const values: unknown[] = [o.userId, o.companyId];
    if (cur) {
      // Row-value comparison matches the ORDER BY exactly (false < true, so DESC puts
      // pinned first). Getting this to agree with the sort by hand is where keyset
      // pagination usually breaks.
      values.push(cur.p, cur.t, cur.i);
      // Casts are explicit: a 3-column ROW comparison is the one place the server has no
      // column context to infer an untyped parameter from, and "could not determine data
      // type of parameter" would only show up once a second page was requested.
      where.push(
        `(pinned, last_active, id) < ($${values.length - 2}::boolean, $${values.length - 1}::timestamptz, $${values.length}::text)`,
      );
    }
    if (q) {
      values.push(`%${q}%`);
      where.push(`title ilike $${values.length}`);
    }
    values.push(limit + 1); // one extra row tells us whether another page exists

    const res = await this.pool.query(
      `select id, title, pinned, created_at, last_active
         from agent.threads
        where ${where.join(" and ")}
        order by pinned desc, last_active desc, id desc
        limit $${values.length}`,
      values,
    );

    const rows = res.rows as Array<ThreadRow & { last_active: string }>;
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      threads: page,
      nextCursor:
        rows.length > limit && last
          ? encodeCursor({ p: Boolean(last.pinned), t: new Date(last.last_active).toISOString(), i: last.id })
          : null,
    };
  }

  /** A thread's turns, newest-first (so "load earlier" is just another page). Returns null
   *  when the thread isn't this owner's — indistinguishable from "does not exist", which is
   *  what we want to leak. */
  async getTurns(
    threadId: string,
    o: Owner,
    opts: { limit?: number; beforeSeq?: number | null } = {},
  ): Promise<{ thread: ThreadRow; turns: TurnRow[]; hasMore: boolean } | null> {
    const head = await this.pool.query(
      `select id, title, pinned, created_at, last_active
         from agent.threads
        where id = $1 and user_id = $2 and company_id = $3 and deleted_at is null`,
      [threadId, o.userId, o.companyId],
    );
    if (head.rowCount !== 1) return null;

    const limit = clamp(opts.limit, DEFAULT_TURN_PAGE);
    const values: unknown[] = [threadId];
    let before = "";
    if (typeof opts.beforeSeq === "number" && Number.isFinite(opts.beforeSeq)) {
      values.push(Math.floor(opts.beforeSeq));
      before = ` and seq < $${values.length}`;
    }
    values.push(limit + 1);

    const res = await this.pool.query(
      `select seq, run_id, role, payload, created_at
         from agent.turns
        where thread_id = $1${before}
        order by seq desc
        limit $${values.length}`,
      values,
    );
    const rows = res.rows as TurnRow[];
    return {
      thread: head.rows[0] as ThreadRow,
      turns: rows.slice(0, limit),
      hasMore: rows.length > limit,
    };
  }

  /** The thread's open run, if any — what a reload reattaches to instead of starting (and
   *  re-billing) a fresh run. */
  async openRun(threadId: string, o: Owner): Promise<{ id: string; status: string } | null> {
    const res = await this.pool.query(
      `select r.id, r.status
         from agent.runs r
         join agent.threads t on t.id = r.thread_id
        where r.thread_id = $1 and t.user_id = $2 and t.company_id = $3
          and r.status in ('running', 'awaiting_user')
        order by r.started_at desc
        limit 1`,
      [threadId, o.userId, o.companyId],
    );
    return res.rowCount === 1 ? (res.rows[0] as { id: string; status: string }) : null;
  }

  /* ── mutations ───────────────────────────────────────────────────────────── */

  /** Rename / pin / soft-delete. Returns false when the thread isn't this owner's. */
  async patchThread(
    threadId: string,
    o: Owner,
    patch: { title?: string; pinned?: boolean; deleted?: boolean },
  ): Promise<boolean> {
    const sets: string[] = [];
    const values: unknown[] = [threadId, o.userId, o.companyId];

    if (typeof patch.title === "string") {
      const t = patch.title.trim().slice(0, 200);
      if (t) {
        values.push(t);
        sets.push(`title = $${values.length}`);
        // a manual rename must survive later auto-derivation
        sets.push(`title_pinned = true`);
      }
    }
    if (typeof patch.pinned === "boolean") {
      values.push(patch.pinned);
      sets.push(`pinned = $${values.length}`);
    }
    if (typeof patch.deleted === "boolean") {
      sets.push(patch.deleted ? `deleted_at = now()` : `deleted_at = null`);
    }
    if (!sets.length) return false;

    const res = await this.pool.query(
      `update agent.threads set ${sets.join(", ")}
        where id = $1 and user_id = $2 and company_id = $3`,
      values,
    );
    return res.rowCount === 1;
  }
}
