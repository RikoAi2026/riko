# Database migrations — the ledger and its traps

> Status: Living · Last verified: 2026-08-01 · Code: `services/riko-agent/migrations/`,
> `services/riko-agent/scripts/migrate.mjs`, `agent.schema_migrations`

## The system

Plain ordered SQL files (`001…010`), a ledger table recording what each database has
actually had applied (filename + sha256 + mode), and a ~200-line runner. Not a framework;
deliberately so.

```bash
node scripts/migrate.mjs status     # SELECT-only compare: ledger vs repo (the CI gate)
node scripts/migrate.mjs apply      # apply missing, one txn per file  (owner credential)
node scripts/migrate.mjs baseline   # adopt an ALREADY-migrated db into the ledger
node scripts/migrate.mjs repair F   # re-checksum after a comment-only edit
```

Rules: **never edit an applied migration** (drift check reds the deploy — add a new file,
or `repair` for comment-only changes). Skip-listed by design: `002_agent_role.sql` (needs
a password; roles are infra) and `004_journal_retention.sql` (a DELETE; runs as the
retention timer, never from a deploy).

## Reaching the databases

Neither RDS is public. Tunnel through the **dev box** (same VPC/SG):
`ssh -f -N -L 5433:<rds-host>:5432 ec2-user@13.204.168.132`, owner passwords in Secrets
Manager ([environments](../architecture/environments.md)). ⚠️ Local psql 14.x fails with a
misleading "no PostgreSQL user name" TLS error — use the dev box's psql 15 or node `pg`.

## ⚠️ Fresh-database bootstrap — three traps (all hit on 2026-07-31, prod)

1. **`migrate.mjs` cannot bootstrap a fresh DB.** The "ledger absent → fail closed" guard
   blocks EVERY command, `apply` included — and `baseline` would be a lie (it records
   files as applied *without running them*). Correct order: hand-apply `001` then `007`
   (own txns), insert their ledger rows yourself (filename, sha256 of the file, mode
   `applied`), then let `apply` do the rest. End state: 10 recorded / 8 applied / 2 skipped.
2. **`002` double-quotes the password.** Its documented `-v agent_pw="'<pw>'"` plus its
   own `:'agent_pw'` interpolation stores a password **containing literal quotes** —
   auth then fails looking exactly like a typo'd secret. Use bare hex
   (`openssl rand -hex 24`) and expect to `ALTER ROLE agent_svc PASSWORD` to the bare
   value. The migration still needs the real fix (+ `repair` on every box).
3. **`010` grants nothing on a fresh DB.** Its grant is wrapped in
   `IF EXISTS (agent_svc)` — but skip-listed `002` creates that role *after* the numbered
   files run, so retention's DELETE grant silently doesn't happen while the ledger says
   `applied`. Re-run `GRANT DELETE ON agent.events TO agent_svc` after `002`, and verify
   DELETE exists **only** on `events` (runs/turns/registry_audit stay append-only).

After any provisioning: verify least privilege — `agent_svc` must be DENIED direct
selects on `public` tables (`ledger`, `companies`, `credit_transactions`, `api_keys`…)
and must reach books only through the 5 primitives.

## Open items (carried from the pipeline-ledger work)

- **Auto-apply** (optional): deploys currently verify but never apply; applying stays a
  deliberate human act with the owner credential. Revisit only with strong safeguards.
- **Move role provisioning out of migrations** (002 → IaC): roles are infrastructure,
  and trap #3 above is the standing argument.
