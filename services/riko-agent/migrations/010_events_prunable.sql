-- Let the box prune agent.events — and ONLY agent.events.
--
-- WHY THIS EXCEPTION EXISTS. 002_agent_role.sql grants agent_svc SELECT/INSERT/UPDATE across
-- agent.* and deliberately no DELETE: the journal and the audit trail are append-only, so nothing
-- the service does can erase its own history. That stance is right and stays right for six of the
-- seven tables.
--
-- But 004_journal_retention.sql is a DELETE, and it is meant to run as a weekly cron ON THE BOX.
-- The only credential the box has is AGENT_DATABASE_URL (agent_svc, fetched from Secrets Manager by
-- its instance role) — the owner password is deliberately not there and not in CI. So without this
-- grant the cron cannot work at all: it would fail with a permission error every week, and a
-- silently-failing retention job is worse than none, because the table grows while a scheduled job
-- reports itself as installed.
--
-- Verified 2026-07-30 that agent_svc had DELETE on nothing, which is exactly why the retention cron
-- had never been scheduled successfully.
--
-- SCOPE. events only. NOT runs (the audit + cost record, kept forever), NOT turns or threads (the
-- durable customer transcript), NOT registry_audit (who changed the agent's behaviour, and when).
-- Those remain append-only for agent_svc, so the narrow thing retention needs is the only thing it
-- gets. The service has no code path that deletes events; this grant exists for the cron.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agent_svc') THEN
    GRANT DELETE ON agent.events TO agent_svc;
  END IF;
END
$$;

COMMENT ON TABLE agent.events IS
  'Append-only run journal, EXCEPT that it is prunable: 004_journal_retention.sql drops events for runs finished >90 days ago, as a weekly cron on the box. The durable customer transcript is agent.turns, which is never pruned; events exist to replay a RECENT run and to power the admin trajectory view.';
