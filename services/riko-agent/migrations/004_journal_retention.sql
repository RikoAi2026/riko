-- Journal retention (AGENT-DEV-CUTOVER S3, §7.1).
--
-- ⚠️ NOT APPLIED BY CI. The deploy pipeline's `migrate` job skips any file matching
-- *retention* on purpose — a DELETE has no business running automatically on every push.
-- Run it by hand the first time, then schedule as a weekly cron ON the box:
--     /etc/cron.weekly/agent-journal-prune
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
