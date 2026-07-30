#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Weekly journal retention, run ON THE BOX by agent-journal-prune.timer.
#
# WHY A CRON AND NOT CI. 004_journal_retention.sql is a DELETE, and the deploy pipeline skips any
# migration matching *retention* on purpose — a bulk DELETE has no business firing on every push.
# So it runs here, weekly, where it can be observed and where the credential already exists.
#
# CREDENTIALS: the same route the migrate check uses. The instance role reads the app secret from
# Secrets Manager and takes AGENT_DATABASE_URL from it — the OWNER password is deliberately not on
# this box and not in CI. That credential is agent_svc, which has DELETE on agent.events and nothing
# else (migration 010); until 010 existed this script could not have worked at all, which is why
# retention had never actually been scheduled.
#
# WHAT IT DELETES: events for runs FINISHED more than $KEEP_DAYS ago. Never a run still open
# (finished_at IS NULL means in-flight or awaiting the user, and its events are what a reconnect
# replays). Never `runs` — that is the audit and cost record, kept forever and cheap (~2 KB/run).
# Never `turns` — that is the durable customer transcript, and it carries its own copy of the tables,
# so pruning events does not remove anything a user can see in a restored thread.
#
# WHAT DEGRADES: the admin Runs trajectory for pruned runs shows its steps and summaries but no row
# dumps. That is the trade retention exists to make.
#
# SCHEDULED BY A SYSTEMD TIMER, not cron. cronie is not installed on Amazon Linux 2023 — this box
# runs logrotate/sysstat/fstrim as timers — so a /etc/cron.weekly/ script would never fire. That was
# the second reason retention had never actually run; the first was the missing DELETE grant.
#
# Install:
#   sudo install -m 755 agent-journal-prune.sh /usr/local/sbin/agent-journal-prune
#   sudo install -m 644 agent-journal-prune.{service,timer} /etc/systemd/system/
#   sudo systemctl daemon-reload && sudo systemctl enable --now agent-journal-prune.timer
#   sudo /usr/local/sbin/agent-journal-prune --dry-run     # verify before trusting the schedule
#   systemctl list-timers agent-journal-prune.timer        # confirm it is scheduled
#   journalctl -u agent-journal-prune                      # read what it did
# ─────────────────────────────────────────────────────────────────────────────
set -uo pipefail

KEEP_DAYS="${KEEP_DAYS:-90}"
DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

log() { echo "[agent-journal-prune] $(date -u +%FT%TZ) $*"; }

ARN=$(systemctl show -p Environment riko-agent.service 2>/dev/null | tr ' ' '\n' | grep '^APP_SECRETS_ARN=' | cut -d= -f2-)
if [ -z "$ARN" ]; then log "FATAL: no APP_SECRETS_ARN on riko-agent.service"; exit 1; fi

DB_URL=$(aws secretsmanager get-secret-value --secret-id "$ARN" --region ap-south-1 \
           --query SecretString --output text 2>/dev/null \
         | python3 -c 'import json,sys; print(json.load(sys.stdin)["AGENT_DATABASE_URL"])' 2>/dev/null)
if [ -z "$DB_URL" ]; then log "FATAL: could not read AGENT_DATABASE_URL from $ARN"; exit 1; fi

# Always report the impact first — a retention job that silently deletes is one nobody audits.
BEFORE=$(psql "$DB_URL" -Atc "select pg_size_pretty(pg_total_relation_size('agent.events'))")
DOOMED=$(psql "$DB_URL" -Atc "
  select count(*) from agent.events e join agent.runs r on r.id = e.run_id
   where r.finished_at is not null and r.finished_at < now() - interval '$KEEP_DAYS days'")
log "events=$BEFORE  keep=${KEEP_DAYS}d  events_older_than_window=$DOOMED"

if [ "$DOOMED" = "0" ]; then log "nothing to prune"; exit 0; fi
if [ "$DRY_RUN" = "1" ]; then log "dry run — would delete $DOOMED event(s)"; exit 0; fi

# ON_ERROR_STOP so a failure is a non-zero exit that cron mails, not a half-done prune reported as
# success. The DELETE and its VACUUM are separate statements because VACUUM cannot run in a
# transaction; plain VACUUM (not FULL) is deliberate — it takes no exclusive lock, so journal writes
# from a live run are never blocked. The space becomes reusable rather than returned, which is the
# right trade for a weekly unattended job.
psql "$DB_URL" -v ON_ERROR_STOP=1 <<SQL
BEGIN;
DELETE FROM agent.events e
 USING agent.runs r
 WHERE e.run_id = r.id
   AND r.finished_at IS NOT NULL
   AND r.finished_at < now() - interval '$KEEP_DAYS days';
COMMIT;
SQL
RC=$?
if [ "$RC" -ne 0 ]; then log "FATAL: delete failed (rc=$RC)"; exit "$RC"; fi

psql "$DB_URL" -v ON_ERROR_STOP=1 -c "VACUUM (ANALYZE) agent.events" >/dev/null 2>&1 \
  || log "WARN: vacuum failed; space stays allocated but the rows are gone"

AFTER=$(psql "$DB_URL" -Atc "select pg_size_pretty(pg_total_relation_size('agent.events'))")
log "pruned $DOOMED event(s); events $BEFORE → $AFTER"
