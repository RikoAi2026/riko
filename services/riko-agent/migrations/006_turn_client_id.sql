-- Idempotency key for CLIENT-authored turns
-- (docs/CHAT-HISTORY-PERSISTENCE-PLAN.md §4.2).
--
-- WHY: turns the agent doesn't produce (legacy brain answers, procedure launches, OCR uploads,
-- imported history) are posted by the browser. Without a per-message key, every reload would
-- re-post them and the transcript would grow a duplicate of each on every visit — 005's
-- `on conflict (thread_id, seq)` only guards the seq race, not a repeated message.
--
-- The key CANNOT be the chat's message id (`u-1`, `a-2`): that counter is module-level and
-- resets on every page load, so ids repeat across loads and across threads. It is the turn's
-- position in the thread, which is stable because turns are append-only.
--
-- NULL for service-authored turns: those are already idempotent per run
-- (ThreadStore.hasAssistantTurn), so they neither need nor should occupy this key — hence a
-- PARTIAL unique index rather than a plain one.
--
-- ADDITIVE + IDEMPOTENT + parameterless → applied by CI's `migrate` job.

ALTER TABLE agent.turns ADD COLUMN IF NOT EXISTS client_id text;

CREATE UNIQUE INDEX IF NOT EXISTS turns_thread_client_idx
  ON agent.turns (thread_id, client_id)
  WHERE client_id IS NOT NULL;
