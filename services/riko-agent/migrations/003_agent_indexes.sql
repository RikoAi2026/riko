-- Indexes the journal needs at scale (docs/operations/migrations.md, §2 item 16).
-- Measured 2026-07-25: agent.runs had only runs_pkey + runs_thread_idx, so the two hottest
-- non-thread access patterns were sequential scans. Invisible at 328 rows; both get painful
-- at a million, and the first one sits on the STARTUP path.
-- IDEMPOTENT.

-- Boot reconciliation runs, on every service start:
--   select id from agent.runs where status in ('running','awaiting_user')
-- A partial index is the right shape here: the set of open runs is tiny and nearly always
-- empty, so this stays a few pages regardless of how much history accumulates — whereas a
-- full index on status would grow with every completed run for no benefit.
CREATE INDEX IF NOT EXISTS runs_open_idx ON agent.runs (started_at)
  WHERE status IN ('running', 'awaiting_user');

-- Per-tenant history and cost attribution ("what has company X spent / asked?"). DESC
-- matches how it is always read: most recent first.
CREATE INDEX IF NOT EXISTS runs_company_idx ON agent.runs (company_id, started_at DESC);
