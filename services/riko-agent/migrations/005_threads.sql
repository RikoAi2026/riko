-- Chat threads + turns: the durable, user-visible transcript
-- (docs/CHAT-HISTORY-PERSISTENCE-PLAN.md §3).
--
-- WHY: chat history was localStorage-only — device-bound, silently lost at the 5 MB quota,
-- and a missing cached answer re-ran the agent for real money. Meanwhile `agent.runs` already
-- recorded every run keyed by thread_id (it IS the sidebar's conversation id), and
-- journal.recentTurns() already read it back to seed follow-ups. The model remembered threads
-- the UI could not show. These two tables close that gap.
--
-- ADDITIVE ONLY — two new tables in the existing `agent` schema, nothing altered.
-- IDEMPOTENT + parameterless, so CI's `migrate` job applies it on every push.
--
-- ── DIVISION OF LABOUR vs agent.events ───────────────────────────────────────
--   agent.events → replaying a RECENT run (capped at write time, pruned at 90 days by 004)
--   agent.turns  → the PERMANENT transcript the user reads
-- Rehydration therefore reads `turns`, never `events`: the card's tables are built from
-- `tool_result` payloads, which 004 prunes. Replay would silently lose them over time.

CREATE SCHEMA IF NOT EXISTS agent;

-- ── threads ──────────────────────────────────────────────────────────────────
-- `id` is TEXT, not uuid, and deliberately so: agent.runs.thread_id is already text and
-- holds legacy `conv-<seq>-<ts>` ids. Text means (a) the service can upsert threads for
-- today's client without any client change, (b) thread_id joins to agent.runs need no cast,
-- and (c) imported legacy threads keep their original id, so they join their existing runs
-- for free. New ids are crypto.randomUUID() client-side — a pure client change, no DDL.
CREATE TABLE IF NOT EXISTS agent.threads (
  id            text PRIMARY KEY,
  user_id       text   NOT NULL,
  company_id    bigint NOT NULL,
  title         text   NOT NULL DEFAULT '',
  -- manual rename: auto-derive from the first question must not overwrite it
  title_pinned  boolean NOT NULL DEFAULT false,
  pinned        boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_active   timestamptz NOT NULL DEFAULT now(),
  -- SOFT delete only. agent_svc is granted no DELETE by design (002_agent_role.sql:
  -- "deliberately NO DELETE"), so the service could not hard-delete even if we wanted it to.
  deleted_at    timestamptz
);

-- The sidebar's ONLY query shape: one user's live threads in one company, pinned first,
-- most-recently-active first. Partial on deleted_at so soft-deleted rows cost nothing.
CREATE INDEX IF NOT EXISTS threads_user_company_idx
  ON agent.threads (user_id, company_id, pinned DESC, last_active DESC)
  WHERE deleted_at IS NULL;

-- NOTE on search: sidebar search is `title ILIKE '%q%'` layered on the index above, with
-- NO trigram index — on purpose. Search is always scoped to one (user_id, company_id), so
-- the candidate set is one person's threads (hundreds, not millions) and the index above
-- already reduces to it. A pg_trgm index would add an extension dependency
-- (CREATE EXTENSION needs elevated rights and would break this CI-applied migration) to
-- speed up a scan over a few hundred short strings. Revisit only if that stops being true.

-- ── turns ────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agent.turns (
  thread_id   text NOT NULL REFERENCES agent.threads(id) ON DELETE CASCADE,
  -- monotonic within a thread, computed as max(seq)+1 (same approach as journal.nextSeq).
  -- NOT a sequence: agent_svc holds no USAGE on sequences, so a bigserial would fail at
  -- INSERT time as the service role.
  seq         int  NOT NULL,
  -- the agent run that produced this turn. NULL for non-agent turns (legacy brain answers,
  -- procedure launches, OCR uploads) and for imported history. No FK: runs predate threads,
  -- and a turn must never be blocked by a missing/pruned run row.
  run_id      uuid,
  role        text NOT NULL CHECK (role IN ('user', 'assistant')),
  -- versioned render snapshot: {v: 1, message: <ChatMessage>}. Bounded at write time —
  -- see snapshot.ts (rawText dropped, tables capped to the same 200 rows the live card
  -- shows, whole payload capped with an explicit truncated marker).
  payload     jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thread_id, seq)
);

-- Thread open + "load earlier": newest-first within a thread.
CREATE INDEX IF NOT EXISTS turns_thread_seq_desc_idx ON agent.turns (thread_id, seq DESC);

-- ── grants ───────────────────────────────────────────────────────────────────
-- 002_agent_role.sql sets ALTER DEFAULT PRIVILEGES for future tables in this schema, which
-- covers these two IF the same role creates them. Granted explicitly anyway so the service
-- works regardless of which owner applied this file.
--
-- Guarded: 002 is applied BY HAND (it needs a password), so agent_svc may legitimately not
-- exist yet on a given database. An unguarded GRANT would abort this CI-applied migration.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agent_svc') THEN
    GRANT SELECT, INSERT, UPDATE ON agent.threads TO agent_svc;
    GRANT SELECT, INSERT, UPDATE ON agent.turns   TO agent_svc;
  ELSE
    RAISE NOTICE 'role agent_svc absent — skipping grants (002_agent_role.sql not applied here)';
  END IF;
END
$$;
