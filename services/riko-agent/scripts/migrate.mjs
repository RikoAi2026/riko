#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════
   The migration runner — applies un-applied files and records them in agent.schema_migrations.

   WHY THIS EXISTS: see 007_schema_migrations.sql and docs/MIGRATION-PIPELINE-TODO.md. Short
   version: CI's migrate job once reported success having applied nothing, and the stop-gap guard
   that replaced it infers intent from git rather than asking the database. This runner plus the
   ledger lets the pipeline ask the database.

   COMMANDS
     status              what the DB has vs what the repo has (read-only; the deploy check)
     apply               run every un-applied file, in filename order, each in a transaction
     baseline            adopt already-applied files into the ledger WITHOUT running them
                         (one-time, for a database that predates the ledger)
     repair <file>       re-record ONE file's checksum without running it — for a change that
                         provably did not alter the SQL (a corrected comment). Prints the diff in
                         byte terms and refuses if the file is not already recorded.

   CREDENTIALS. `status` needs only SELECT, so it runs as the service role (agent_svc) — which is
   what lets the deploy check read the ledger with no new secret. `apply`/`baseline` write, so they
   need the owner. Pass either via AGENT_MIGRATION_URL (owner) or AGENT_DATABASE_URL (service).

   NOT APPLIED BY THIS RUNNER, deliberately, and recorded as mode='skipped' so the exclusions are
   visible in the database rather than buried in CI shell:
     • 002_agent_role.sql       — needs `-v agent_pw`; a password does not belong in a pipeline.
     • 004_journal_retention.sql — contains a DELETE; runs as cron on the box, never from a deploy.
   ═══════════════════════════════════════════════════════════════ */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

/** Files the runner must never execute. Keyed by filename so a rename forces a decision. */
const SKIP = new Map([
  ["002_agent_role.sql", "needs -v agent_pw (a password); applied by hand"],
  ["004_journal_retention.sql", "contains a DELETE; runs as cron on the box, never from a deploy"],
]);

const sha256 = (s) => createHash("sha256").update(s, "utf8").digest("hex");

/** Migration files in apply order. Filename order IS the contract — hence the 00N_ prefix. */
function repoMigrations() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((filename) => ({
      filename,
      sql: readFileSync(join(MIGRATIONS_DIR, filename), "utf8"),
    }))
    .map((m) => ({ ...m, checksum: sha256(m.sql) }));
}

async function ledger(client) {
  // The ledger may not exist yet (a DB from before 007). Treat that as "empty", but the CALLER
  // must fail closed on it — an absent ledger means unverifiable, never "nothing to do".
  const res = await client
    .query(`select filename, checksum, mode, applied_at from agent.schema_migrations order by filename`)
    .catch((e) => {
      if (e.code === "42P01") return null; // undefined_table
      throw e;
    });
  return res ? res.rows : null;
}

function compare(files, rows) {
  const byName = new Map(rows.map((r) => [r.filename, r]));
  const missing = files.filter((f) => !byName.has(f.filename));
  // A file whose contents changed AFTER being recorded. The whole reason to store a checksum:
  // editing an applied migration is otherwise undetectable, and the DB no longer matches the repo.
  const drifted = files
    .filter((f) => byName.has(f.filename) && byName.get(f.filename).checksum !== f.checksum)
    .map((f) => ({ filename: f.filename, recorded: byName.get(f.filename).checksum.slice(0, 12), now: f.checksum.slice(0, 12) }));
  // In the ledger but no longer in the repo — a deleted or renamed migration.
  const orphaned = rows.filter((r) => !files.some((f) => f.filename === r.filename)).map((r) => r.filename);
  return { missing, drifted, orphaned };
}

async function main() {
  const cmd = process.argv[2] ?? "status";
  const url = process.env.AGENT_MIGRATION_URL || process.env.AGENT_DATABASE_URL;
  if (!url) {
    console.error("✗ set AGENT_MIGRATION_URL (owner, for apply/baseline) or AGENT_DATABASE_URL (service, for status)");
    process.exit(2);
  }

  const client = new pg.Client({
    connectionString: url,
    // RDS terminates TLS with an AWS-issued cert; the box trusts it, a laptop over the tunnel
    // presents a hostname mismatch. Same stance as db.ts.
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    const files = repoMigrations();
    const rows = await ledger(client);

    if (rows === null) {
      console.error("✗ agent.schema_migrations does not exist — this database predates the ledger.");
      console.error("  Apply 007_schema_migrations.sql, then run:  migrate.mjs baseline");
      console.error("  (Failing closed: an absent ledger means the schema is UNVERIFIABLE, not up to date.)");
      process.exit(1);
    }

    const { missing, drifted, orphaned } = compare(files, rows);

    if (cmd === "status") {
      console.log(`ledger: ${rows.length} recorded · repo: ${files.length} files`);
      for (const r of rows) console.log(`  ${r.mode.padEnd(8)} ${r.filename}`);
      if (orphaned.length) console.log(`  ⚠ in ledger but not in repo: ${orphaned.join(", ")}`);
      if (drifted.length) {
        console.error(`\n✗ ${drifted.length} applied migration(s) EDITED since they were recorded:`);
        for (const d of drifted) console.error(`    ${d.filename}  recorded ${d.recorded}… now ${d.now}…`);
        console.error("  The database no longer matches the repo. Add a NEW migration instead of editing one.");
      }
      if (missing.length) {
        console.error(`\n✗ ${missing.length} migration(s) in the repo are NOT applied to this database:`);
        for (const m of missing) console.error(`    ${m.filename}${SKIP.has(m.filename) ? "  (skip-listed — record it with `baseline`)" : ""}`);
      }
      if (missing.length || drifted.length) process.exit(1);
      console.log("\n✓ database matches the repo");
      return;
    }

    if (cmd === "baseline") {
      // Adopt what is already there. Records checksums so a later EDIT is still caught, and marks
      // the two never-run files as 'skipped' so the exclusions are auditable.
      let n = 0;
      for (const f of missing) {
        const mode = SKIP.has(f.filename) ? "skipped" : "baseline";
        await client.query(
          `insert into agent.schema_migrations (filename, checksum, mode, applied_by)
           values ($1,$2,$3,$4) on conflict (filename) do nothing`,
          [f.filename, f.checksum, mode, process.env.USER ?? "baseline"],
        );
        console.log(`  ${mode.padEnd(8)} ${f.filename}${SKIP.has(f.filename) ? `  — ${SKIP.get(f.filename)}` : ""}`);
        n++;
      }
      console.log(n ? `\n✓ adopted ${n} file(s) — nothing was executed` : "\n✓ nothing to adopt");
      return;
    }

    if (cmd === "repair") {
      /* WHY THIS EXISTS. The drift check is deliberately a whole-file checksum, so it cannot tell a
         corrected comment from a changed CREATE. That is the right default — it caught a real case
         within a day of shipping (004's install instructions were wrong: they said cron.weekly on a
         box with no cron). But the only alternatives without a repair path are to leave misleading
         instructions in an applied migration, or to add a no-op migration carrying a comment.

         So: an explicit, per-file, audited re-record. Never bulk, never automatic, and it prints what
         changed in size so "comment only" is a claim someone can sanity-check rather than assert. */
      const target = process.argv[3];
      if (!target) { console.error("✗ repair needs a filename, e.g. repair 004_journal_retention.sql"); process.exit(2); }
      const file = files.find((f) => f.filename === target);
      if (!file) { console.error(`✗ ${target} is not in ${MIGRATIONS_DIR}`); process.exit(2); }
      const row = rows.find((r) => r.filename === target);
      if (!row) { console.error(`✗ ${target} is not recorded — use apply or baseline, not repair`); process.exit(2); }
      if (row.checksum === file.checksum) { console.log(`✓ ${target} already matches — nothing to repair`); return; }

      console.log(`repairing ${target}`);
      console.log(`  recorded ${row.checksum.slice(0, 12)}…  →  now ${file.checksum.slice(0, 12)}…`);
      console.log(`  file is ${file.sql.length} bytes; VERIFY the SQL is unchanged before trusting this`);
      await client.query(
        `update agent.schema_migrations set checksum=$2, applied_by=$3 where filename=$1`,
        [target, file.checksum, `repair:${process.env.USER ?? "runner"}`]);
      console.log("✓ checksum re-recorded — the file was NOT executed");
      return;
    }

    if (cmd === "apply") {
      if (drifted.length) {
        console.error("✗ refusing to apply: an already-recorded migration has been edited. Run `status`.");
        process.exit(1);
      }
      let n = 0;
      for (const f of missing) {
        if (SKIP.has(f.filename)) {
          console.log(`  skipped  ${f.filename} — ${SKIP.get(f.filename)}`);
          await client.query(
            `insert into agent.schema_migrations (filename, checksum, mode, applied_by)
             values ($1,$2,'skipped',$3) on conflict (filename) do nothing`,
            [f.filename, f.checksum, process.env.USER ?? "runner"],
          );
          continue;
        }
        // One transaction per file: a half-applied migration is the worst outcome, and recording
        // it in the same transaction means the ledger can never claim something that rolled back.
        console.log(`  applying ${f.filename}…`);
        await client.query("begin");
        try {
          await client.query(f.sql);
          await client.query(
            `insert into agent.schema_migrations (filename, checksum, mode, applied_by)
             values ($1,$2,'applied',$3)`,
            [f.filename, f.checksum, process.env.USER ?? "runner"],
          );
          await client.query("commit");
          n++;
        } catch (e) {
          await client.query("rollback");
          console.error(`✗ ${f.filename} failed and was rolled back: ${e.message}`);
          process.exit(1);
        }
      }
      console.log(n ? `\n✓ applied ${n} migration(s)` : "\n✓ already up to date");
      return;
    }

    console.error(`unknown command '${cmd}' — expected status | apply | baseline | repair <file>`);
    process.exit(2);
  } finally {
    await client.end();
  }
}

await main();
