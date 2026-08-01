# Deploy — pipelines, boxes, rollback

> Status: Living · Last verified: 2026-08-01 · Code: `.github/workflows/{deploy-dev,deploy-prod}.yml`,
> `deploy/remote-deploy{,-agent}.sh`, `deploy/agent-journal-prune.*`
> Box/env facts: [architecture/environments](../architecture/environments.md).

## The shape (identical on both pipelines since 2026-07-31)

```
push → test → migrate → { deploy-app, deploy-service } → verify
```

- **test**: app `tsc` + agent-service typecheck + service unit tests (pure-module).
- **migrate**: asks the DATABASE — `migrate.mjs status` against the migration ledger on
  the box, read-only as `agent_svc` (no DDL possible). Red migrate ships **nothing**.
- **deploy-app**: Next standalone bundle → `remote-deploy.sh` (timestamped backups ×3).
- **deploy-service**: esbuild bundle + manifests → `remote-deploy-agent.sh` — installs
  runtime deps on-box (`--packages=external`), **health-gates the swap and self-rolls-back**.
- **verify**: app serving; agent route through nginx answers with the SERVICE's 401 JSON
  (prod); both units healthy + no residency/env fatals in the journal; then **smokes a
  real agent run to `completed`** — polling WITH the run token.

## Dev vs prod differences (each forced, not stylistic)

| | dev | prod |
|---|---|---|
| Trigger | push to `dev` | push to `master` — **PR only, never direct** |
| Build | dev mode, dev Cognito client | `RIKO_MODE=client` + `NEXT_PUBLIC_AGENT_CHAT=1` |
| Credentials for checks | `APP_SECRETS_ARN` → Secrets Manager | read from the systemd unit (role can't touch Secrets Manager) |
| Missing agent unit/key | **skips with a warning** (pre-cutover legacy) | **fails the build** — prod is live; absence is a regression |
| Smoke company id | 77 | 3 (same company, different env ids) |

⚠️ Known dev-pipeline bugs (unfixed): its smoke step has **never actually run** (key
lives in Secrets Manager, so the step hits its own guard and exits 0 green), and it polls
without the run token (would 401). Port prod's fixes when touching it.

## Rollback — fastest first

| Speed | Action | Effect |
|---|---|---|
| Seconds | `AGENT_CHAT_DISABLED=1` in `riko.service.d/agent-env.conf` + `daemon-reload` + `restart riko` | agent chat → legacy brain. **The real rollback** |
| Seconds | `systemctl stop riko-agent` | same, via dead port |
| Minutes | revert `NEXT_PUBLIC_AGENT_CHAT` in `deploy-prod.yml`, push | flag off at build time |
| Minutes | `git revert -m 1 <merge-sha>`, push | previous app bundle rebuilds |
| On-box | `remote-deploy*.sh` backups (`*.bak.*`, 3 kept) | manual restore |

## Standing cautions

- **nginx**: live configs carry TLS/dbadmin/cognito blocks not in the repo. Edit
  surgically; back up first; `deploy/remote-setup.sh` overwrites the whole file — don't.
- **Journal retention** runs as a systemd **timer** (`agent-journal-prune.timer`, Sun
  03:30 UTC, 90-day window; prod variant reads the DB URL from the unit). Cron would
  never fire — cronie isn't installed.
- Doc-only pushes still run the full pipeline — that's fine; the gates are cheap.
- Concurrency groups (`deploy-dev` / `deploy-prod`, cancel-in-progress) stop racing
  deploys; one group covers app+service so they can't half-swap against each other.
