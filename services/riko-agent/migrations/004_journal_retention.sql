-- Journal retention (docs/operations/migrations.md, §7.1).
--
-- ⚠️ NOT APPLIED BY CI. The deploy pipeline's `migrate` job skips any file matching
-- *retention* on purpose — a DELETE has no business running automatically on every push.
-- Scheduled ON the box by a systemd TIMER (2026-07-30): deploy/agent-journal-prune.{sh,service,timer}
-- → agent-journal-prune.timer, Sundays 03:30 UTC. NOT cron.weekly: cronie is not installed on
-- Amazon Linux 2023, so a cron.weekly script never fires. And it needs migration 010 — agent_svc had
-- DELETE on nothing, so this file could not have run with the only credential the box holds. Both
-- gaps are why this had "existed but never been scheduled" for weeks.
--
-- WHY: agent.events was measured at 43 MB over 328 runs (~131 KB/run) with tool_result
-- accounting for 88% of the bytes — unbounded, on the SAME RDS instance as the Tally mirror,
-- where it competes for IOPS and inflates every snapshot. journal.ts now caps payloads at
-- write time (C5), which fixes the growth RATE; this bounds the accumulated HISTORY.
--
-- We keep `runs` forever (small, and it is the audit + cost record) and prune only `events`
-- (bulky, and only needed to replay a recent run).
--
-- BEFORE THE FIRST RUN: take an RDS snapshot, and preview the impact —
--   SELECT count(*) FROM agent.events e JOIN agent.runs r ON r.id = e.run_id
--    WHERE r.finished_at < now() - interval '90 days';

BEGIN;

-- Never prune a run that is still open, even if it somehow looks old: finished_at IS NULL
-- means either in-flight or awaiting the user, and its events are what a reconnect replays.
DELETE FROM agent.events e
 USING agent.runs r
 WHERE e.run_id = r.id
   AND r.finished_at IS NOT NULL
   AND r.finished_at < now() - interval '90 days';

COMMIT;

-- events is append-heavy and this is a bulk delete, so reclaim rather than leaving bloat.
-- (Outside the transaction — VACUUM cannot run inside one.)
VACUUM (ANALYZE) agent.events;
