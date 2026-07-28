-- Agent run journal (AGENTIC-CHAT-ARCHITECTURE §13.2).
-- Refinement vs the doc's public.agent_runs/agent_events: an isolated `agent` schema,
-- so the journal is clearly namespaced away from the Tally mirror on a shared DB.
-- ADDITIVE ONLY — creates a new schema + tables, alters nothing existing.

CREATE SCHEMA IF NOT EXISTS agent;

CREATE TABLE IF NOT EXISTS agent.runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id     text NOT NULL,
  company_id    bigint NOT NULL,
  user_id       text NOT NULL,
  question      text NOT NULL,
  status        text NOT NULL DEFAULT 'running',   -- running | awaiting_user | completed | failed
  model         text NOT NULL DEFAULT '',
  input_tokens  int NOT NULL DEFAULT 0,
  output_tokens int NOT NULL DEFAULT 0,
  cost_usd      numeric(10,6) NOT NULL DEFAULT 0,   -- A10: telemetry, no debiting in v1
  final         jsonb,                              -- the accepted final_answer payload
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);
CREATE INDEX IF NOT EXISTS runs_thread_idx ON agent.runs (thread_id, started_at);

CREATE TABLE IF NOT EXISTS agent.events (
  run_id  uuid NOT NULL REFERENCES agent.runs(id),
  seq     int  NOT NULL,
  ts      timestamptz NOT NULL DEFAULT now(),
  type    text NOT NULL,                            -- §6 event types
  payload jsonb NOT NULL,
  PRIMARY KEY (run_id, seq)
);
