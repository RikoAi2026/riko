-- The migration LEDGER: what this database has actually had applied.
--
-- WHY THIS EXISTS (see docs/MIGRATION-PIPELINE-TODO.md item 1). Merging chat-history into dev
-- exposed that CI's `migrate` job reported success having applied nothing: agent.threads,
-- agent.turns and turns.client_id did not exist on dev RDS while the service writing to them was
-- live and looked healthy. Turn writes are best-effort by design, so every one failed silently and
-- chat history persisted nothing.
--
-- The stop-gap guard added after that infers intent from GIT — "did this push touch
-- services/riko-agent/migrations/?" — and fails the job if so. That is a proxy: it cannot tell an
-- applied migration from an unapplied one, so it fails on EVERY migration change even when the
-- schema is already correct, and it says nothing about a migration applied out of band.
--
-- This table lets the pipeline ask the DATABASE instead. `CREATE … IF NOT EXISTS` gives
-- idempotency, which is NOT the same property: idempotency means re-running is safe, a ledger
-- means you can answer "is this database at 007?" without inspecting the schema by hand.
--
-- DELIBERATELY NOT a migration framework. The files are already plain, ordered and idempotent; a
-- ledger plus a ~100-line runner (scripts/migrate.mjs) buys the property that matters without a
-- new dependency. Revisit if down-migrations are ever needed.

CREATE TABLE IF NOT EXISTS agent.schema_migrations (
  filename    text PRIMARY KEY,          -- '005_threads.sql' — the file, not a version integer
  checksum    text NOT NULL,             -- sha256 of the file contents WHEN recorded
  mode        text NOT NULL,             -- how it entered the ledger; see below
  applied_by  text,                      -- who ran it (or 'baseline')
  applied_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT schema_migrations_mode_chk CHECK (mode IN ('applied', 'baseline', 'skipped'))
);

-- mode:
--   applied  — this runner executed the file against this database.
--   baseline — the file was already applied by hand before the ledger existed; adopted, not run.
--              Its checksum is recorded so a LATER edit to the file is still detectable.
--   skipped  — deliberately never applied by the runner, and why matters:
--                002_agent_role.sql      needs `-v agent_pw` (a password) → applied by hand.
--                004_journal_retention.sql contains a DELETE → runs as cron on the box, never
--                                        from a deploy pipeline.
--              Recording these makes the exclusions AUDITABLE. The previous filename-pattern
--              skips lived in CI shell and were invisible to anyone reading the database.

COMMENT ON TABLE agent.schema_migrations IS
  'Applied-migration ledger. The deploy pipeline compares this against services/riko-agent/migrations/ and refuses to ship code ahead of its schema.';

-- ── grants ───────────────────────────────────────────────────────────────────
-- agent_svc gets SELECT ONLY. That is the whole point of the design: the deploy check reads the
-- ledger through the service's own credentials (already on the box, fetched from Secrets Manager
-- by its instance role), so verifying the schema needs NO new secret in CI, no DDL rights, and no
-- bastion tunnel. Writing to the ledger requires the owner, exactly like applying DDL does.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agent_svc') THEN
    GRANT SELECT ON agent.schema_migrations TO agent_svc;
  END IF;
END
$$;
