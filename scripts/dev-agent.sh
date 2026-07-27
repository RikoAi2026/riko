#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# One command to run the AGENTIC CHAT locally end-to-end.
# Starts, in order: the dev-RDS SSH tunnel, the riko-agent service (:8787), and
# the Next dev server (:3000) with the AGENT_CHAT flag on. Ctrl-C tears them all
# down. Use:  npm run dev:agent
#
# One-time prereqs (ask the team for these — they are gitignored / not in the repo):
#   • ~/.ssh/riko-proto-key.pem              (bastion key for the dev-RDS tunnel)
#   • .env.local                             (root: NEXT_PUBLIC_AGENT_CHAT=1, AGENT_* , RIKO_API_BASE, Cognito, sign-in creds)
#   • services/riko-agent/.env.local         (service: AGENT_DATABASE_URL with pw, keys, KB_ID, model ids)
# With those in place, `npm run dev:agent` is the ONLY command QA runs.
# ─────────────────────────────────────────────────────────────────────────────
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEY="${RIKO_SSH_KEY:-$HOME/.ssh/riko-proto-key.pem}"
BASTION="${RIKO_BASTION:-ec2-user@13.204.168.132}"
RDS="riko-dev-migration.c1ayqce02ouz.ap-south-1.rds.amazonaws.com"

pids=()
cleanup() {
  echo ""; echo "→ shutting down agentic-chat dev stack…"
  for p in "${pids[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null || true; done
  pkill -f "5433:${RDS}" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

# ── prereq checks (fail fast with a clear message) ──
miss=0
[ -f "$KEY" ] || { echo "✗ missing SSH key: $KEY (set RIKO_SSH_KEY or ask the team)"; miss=1; }
[ -f "$ROOT/.env.local" ] || { echo "✗ missing $ROOT/.env.local"; miss=1; }
[ -f "$ROOT/services/riko-agent/.env.local" ] || { echo "✗ missing $ROOT/services/riko-agent/.env.local"; miss=1; }
[ "$miss" = "1" ] && { echo "Fix the above (one-time), then re-run."; exit 1; }

# ── 1) dev-RDS tunnel ──
if (exec 3<>"/dev/tcp/127.0.0.1/5433") 2>/dev/null; then
  echo "✓ dev-RDS tunnel already up (:5433)"
else
  echo "→ starting dev-RDS tunnel (:5433)…"
  ssh -i "$KEY" -N -o StrictHostKeyChecking=no -o ExitOnForwardFailure=yes \
      -o ServerAliveInterval=30 -o ServerAliveCountMax=6 \
      -L "5433:${RDS}:5432" "$BASTION" &
  pids+=("$!")
  for _ in $(seq 1 20); do (exec 3<>"/dev/tcp/127.0.0.1/5433") 2>/dev/null && break || sleep 1; done
  (exec 3<>"/dev/tcp/127.0.0.1/5433") 2>/dev/null || { echo "✗ tunnel failed to open :5433"; exit 1; }
  echo "✓ tunnel up"
fi

# ── 2) riko-agent service (:8787) ──
echo "→ starting riko-agent service (:8787)…"
( cd "$ROOT/services/riko-agent" && set -a && . ./.env.local && set +a && exec npx tsx src/server.ts ) &
pids+=("$!")
for _ in $(seq 1 20); do curl -sf http://127.0.0.1:8787/health >/dev/null 2>&1 && break || sleep 1; done
curl -sf http://127.0.0.1:8787/health >/dev/null 2>&1 || { echo "✗ agent service failed to start (see output above)"; exit 1; }
echo "✓ agent service up"

# ── 3) Next dev (:3000, foreground — Ctrl-C stops everything) ──
echo "→ starting Next dev (:3000) with agentic chat enabled…"
echo "   open http://localhost:3000 — sign in — Chat"
cd "$ROOT"
npx next dev
