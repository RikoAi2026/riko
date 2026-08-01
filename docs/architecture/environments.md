# Environments — dev vs prod, box by box

> Status: Living · Last verified: 2026-08-01 · Code: `.github/workflows/*.yml`, `deploy/`,
> plus live systemd/nginx state on the boxes (this doc is the map to it).
> No secret **values** here — only names/locations. Values: `.env.local` (team-held),
> Secrets Manager (dev), systemd drop-ins on-box (prod).

## The two boxes

| | Dev | Prod |
|---|---|---|
| URL | dev.rikoai.in (nginx basic-auth) | app.rikoai.in (public) |
| EC2 | 13.204.168.132 (`riko-aws-dev` role) | 13.204.101.4 (`riko-cognito-viewer` role) |
| Branch → pipeline | `dev` → `deploy-dev.yml` | `master` → `deploy-prod.yml` (PR only) |
| Build mode | dev (full surface) | `NEXT_PUBLIC_RIKO_MODE=client` + `NEXT_PUBLIC_AGENT_CHAT=1` |
| Units | `riko` (:3000) + `riko-agent` (:8787) | same |
| SSH | `~/.ssh/riko-proto-key.pem`, user `ec2-user`, sudo | same key |
| Instance size | t3.small + 2 GB swap | same |

Both boxes: Amazon Linux 2023 (**systemd timers, not cron** — cronie absent), Node 22,
nginx fronting both units; `location ^~ /agent/` proxies SSE to :8787 (buffering off,
300s timeouts). ⚠️ The live nginx.conf on each box carries TLS/dbadmin/cognito blocks
that are NOT in the repo — edit surgically, never overwrite from `remote-setup.sh`.

## Secrets — the critical asymmetry

- **Dev**: instance role reads Secrets Manager. App keys in `riko/dev/app-keys`; the
  `riko-agent` unit resolves `APP_SECRETS_ARN` → `AGENT_DATABASE_URL` etc.
- **Prod**: instance role is **DENIED `secretsmanager:GetSecretValue`**. All agent secrets
  are inline `Environment=` lines in `/etc/systemd/system/{riko,riko-agent}.service.d/`
  drop-ins (chmod 600, root). `APP_SECRETS_ARN` must stay **UNSET** on prod so the
  loader no-ops. Anything that assumes Secrets Manager (CI checks, the prune script)
  needs a prod variant that reads the unit env instead.

## Databases (both in `vpc-0562e709b83a15099`, not publicly reachable)

| | Dev | Prod |
|---|---|---|
| RDS | `riko-dev-migration` | `riko-prod-migration` |
| DB / app schema | `riko` / `public` + `agent` | same |
| Owner secret | `riko/dev-migration/db` | `rds!db-8347bc0d-463e-40a3-ad28-5c70582e86e4` |
| Service role | `agent_svc` (RPCs only, no table reads) | same |

Reach either through an SSH tunnel via the **dev box** (same VPC + DB security group):
`ssh -f -N -L 5433:<rds-host>:5432 ec2-user@13.204.168.132`. ⚠️ Local psql 14.x fails
against these with a misleading "no PostgreSQL user name" TLS error — use the dev box's
psql 15 or node `pg` over the tunnel.

## Identity

| | Dev | Prod |
|---|---|---|
| Cognito pool | `riko-dev` `ap-south-1_8d7QjPvpQ` | `riko-prod` `ap-south-1_zfmImLHFM` |
| App client | `2rlfiqa2vubejifcqho9oufcer` | `72v9q1qorrm7m5eupp4vpp2f4u` |
| Platform admins | unset (dev-box open + basic-auth) | `RIKO_PLATFORM_ADMINS` drop-in, exact-email match |

Pools are **separate universes** — accounts and passwords do not carry across.

## Data identity — the trap that keeps biting

**Company ids differ per environment.** "Bandra Soap Pvt Ltd" = dev **77**, prod **3**.
Prod has ~285 companies in `public.companies` (~236 with books); `company_profiles` is a
sparse metadata table — never count it. Any fixture/smoke/recipe-validation carrying a
hardcoded company id is wrong in the other environment.

## Bedrock (all in-region ap-south-1; `apac.`/`global.` profiles banned)

| | Dev | Prod |
|---|---|---|
| Proprietary KB | `9GWJQ7IHD6` | `XKLO53FCH2` |
| Customer KB | (see `.env.local` KB2_*) | `VBQDYR97EU` |
| Agent models | zai.glm-5 · zai.glm-4.7(-flash) · moonshotai.kimi-k2.5 | same (granted 2026-07-31) |

## Sibling repos + boxes

- `riko-aws-migration` — backend: Tally sync, RPC gateway, Lambdas. The gateway's
  committed tool catalog and prod RPC bodies have their own drift history — chat's
  primitives bypass it (direct Postgres), but legacy-brain tools do not.
- `riko-buzz` — relay EC2 15.206.129.164 (buzz.rikoai.in), separate concern.
