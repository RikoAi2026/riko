#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════
   Shrink journal events whose payload exceeds the write-time cap.

   WHY THIS IS SEPARATE FROM RETENTION (004). They fix different things and only one of them helps
   today:

     004 retention  deletes events for runs FINISHED >90 DAYS AGO. It bounds the accumulated
                    history. On dev it currently deletes NOTHING — the oldest run is 11 days old.
     this script    shrinks the handful of events that were written BEFORE journal.ts capped
                    payloads. Those are what the size actually is: measured 2026-07-30, 25 rows
                    held 37 MB of a 56 MB table, and one get_ledger result was 3,476 kB against a
                    256 KB cap.

   So the cap fixed the growth RATE (no oversized payload written since 2026-07-26) and retention
   will eventually bound the history, but neither reclaims the scar left in between. This does.

   IT DOES NOT DELETE ROWS, on purpose. The event stays, its seq stays, and `summary` — the line the
   admin trajectory renders — stays. Only the bulky `detail` is dropped, and it is replaced with
   exactly the markers capPayload's own backstop writes, so a shrunken event is indistinguishable
   from one that was capped at write time. Deleting the row instead would break seq-based replay and
   lose the step from the trajectory.

   WHAT IS LOST. The row dump behind an old tool call. Where the run has a turn snapshot
   (agent.turns, since 2026-07-28) the user-visible table survives there and nothing changes for
   them; older runs lose the table from the ADMIN view only. The script reports that split before it
   touches anything.

   USAGE
     prune-oversized-events.mjs             preview — counts and bytes, changes nothing
     prune-oversized-events.mjs --apply     shrink; VACUUM marks the space reusable
     prune-oversized-events.mjs --apply --full   also VACUUM FULL to return it to the filesystem
                                                 (ACCESS EXCLUSIVE lock — journal writes block)

   Needs UPDATE on agent.events, which agent_svc already has (no DELETE required — see 010).
   ═══════════════════════════════════════════════════════════════ */

import pg from "pg";

/** Must match MAX_PAYLOAD_BYTES in src/journal.ts — the cap this script enforces after the fact. */
const CAP_BYTES = 256 * 1024;

const apply = process.argv.includes("--apply");
const url = process.env.AGENT_MIGRATION_URL || process.env.AGENT_DATABASE_URL;
if (!url) {
  console.error("✗ set AGENT_DATABASE_URL (or AGENT_MIGRATION_URL)");
  process.exit(2);
}

const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();
try {
  const before = await c.query(
    `select pg_size_pretty(pg_total_relation_size('agent.events')) total`);

  /* Split the target by whether a turn snapshot holds the same table durably, because that decides
     whether anyone except an admin notices. */
  const survey = await c.query(
    `select count(*)::int rows_over_cap,
            pg_size_pretty(sum(pg_column_size(payload))::bigint) bytes,
            count(distinct run_id)::int runs,
            min(ts)::date oldest, max(ts)::date newest,
            count(*) filter (where exists (
              select 1 from agent.turns t join agent.runs r on r.thread_id = t.thread_id
               where r.id = e.run_id and t.role = 'assistant'
            ))::int with_turn_snapshot
       from agent.events e
      where pg_column_size(payload) > $1`,
    [CAP_BYTES]);
  const s = survey.rows[0];

  console.log(`events table now: ${before.rows[0].total}`);
  console.log(`over the ${Math.round(CAP_BYTES / 1024)} KB cap: ${s.rows_over_cap} row(s), ${s.bytes ?? "0 bytes"}, across ${s.runs} run(s)`);
  if (s.rows_over_cap > 0) {
    console.log(`  written between ${s.oldest?.toISOString?.().slice(0, 10) ?? s.oldest} and ${s.newest?.toISOString?.().slice(0, 10) ?? s.newest}`);
    console.log(`  ${s.with_turn_snapshot} of them have a turn snapshot (user-visible table survives there)`);
    console.log(`  ${s.rows_over_cap - s.with_turn_snapshot} do NOT — for those the table is lost from the admin trajectory`);
  }

  const full = process.argv.includes("--full");
  /* --full is a RECLAIM, independent of shrinking: after a previous --apply there is nothing left
     over the cap, but the freed TOAST space is still sitting in the file. Exiting early here meant
     --full could never run once the shrink had been done — which is exactly what happened the first
     time this script was used. */
  if (!s.rows_over_cap && !(apply && full)) {
    console.log("\n✓ nothing over the cap");
    console.log("  (space freed by an earlier run is reusable but still in the file — `--apply --full` returns it)");
    process.exit(0);
  }
  if (!apply) { console.log("\npreview only — re-run with --apply to shrink"); process.exit(0); }

  /* Same shape capPayload produces when its backstop fires, so nothing downstream has to learn a
     new state: the client already guards on `Array.isArray(detail) && detail.length`. */
  const res = s.rows_over_cap ? await c.query(
    `update agent.events
        set payload = (payload - 'detail')
                    || jsonb_build_object(
                         'detail', '[]'::jsonb,
                         'detail_truncated', true,
                         'detail_dropped_oversize', true,
                         'detail_pruned_at', to_jsonb(now()))
      where pg_column_size(payload) > $1
      returning 1`,
    [CAP_BYTES]) : { rowCount: 0 };
  if (res.rowCount) console.log(`\n✓ shrank ${res.rowCount} event(s)`);

  /* The bulk lives in TOAST, and plain VACUUM only marks it REUSABLE — it does not hand the space
     back, so the reported table size will not move. That is enough to stop growth (the next ~37 MB
     of events reuses it) and it is the safe default because it takes no exclusive lock.

     Returning the space to the filesystem needs VACUUM FULL, which rewrites the table under an
     ACCESS EXCLUSIVE lock — every journal append blocks for the duration. Seconds on a 56 MB dev
     table; on prod, do it in a quiet window or use pg_repack. Opt in with --full. */
  console.log("vacuuming (marks the space reusable; does not shrink the file)…");
  await c.query("VACUUM (ANALYZE) agent.events");

  if (full) {
    console.log("VACUUM FULL — rewriting the table, journal writes will block…");
    await c.query("VACUUM FULL agent.events");
  }

  const after = await c.query(
    `select pg_size_pretty(pg_total_relation_size('agent.events')) total`);
  console.log(`events table now: ${after.rows[0].total} (was ${before.rows[0].total})`);
  if (!full) {
    console.log("  unchanged as expected — the freed space is reusable, not returned.");
    console.log("  re-run with --apply --full to shrink the file (takes an exclusive lock).");
  }
} finally {
  await c.end();
}
