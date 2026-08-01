#!/usr/bin/env bash
# Runs ON the target box. Swaps in the freshly-built riko-agent service (already scp'd to
# /tmp/riko-agent.tar.gz) and restarts the unit, keeping the previous build for instant
# rollback. Mirrors remote-deploy.sh, with one addition: it self-rolls-back if the new
# build fails its health check, because unlike the app this service has no nginx-level
# fallback — a dead :8787 means every chat run fails.
#
# Expects (provisioned once, see docs/operations/deploy.md):
#   • /etc/systemd/system/riko-agent.service         + its agent-env.conf drop-in
#   • node on PATH (v22 verified on the dev box)
set -euo pipefail

APP=/opt/riko/riko-agent
BUNDLE=/tmp/riko-agent.tar.gz
TS=$(date +%s)

test -f "$BUNDLE"

# The systemd unit is provisioned by hand, once (docs/operations/deploy.md). Until that happens
# there is nothing to deploy INTO — so skip cleanly instead of failing the pipeline. Merging
# the branch must not turn dev's deploy red just because the box isn't provisioned yet; the
# app side degrades to the legacy brain on its own (code:"not_configured").
# Once the unit exists this branch never runs again, so a genuine deploy failure still fails.
if [ ! -f /etc/systemd/system/riko-agent.service ]; then
  echo "::warning::riko-agent.service is not installed on this box — skipping the service deploy."
  echo "The app falls back to the legacy chat until it is provisioned."
  echo "To provision: follow S4 + S5 in docs/operations/deploy.md (systemd unit, env drop-in, nginx /agent/ route)."
  rm -f "$BUNDLE"
  exit 0
fi

sudo rm -rf "$APP.new"
sudo mkdir -p "$APP.new"
sudo tar -xzf "$BUNDLE" -C "$APP.new"
sudo chown -R ec2-user:ec2-user "$APP.new"
test -f "$APP.new/dist/server.mjs"     # sanity: a real esbuild output

# The bundle is built with --packages=external, so dist/server.mjs IMPORTS pg / hono /
# @aws-sdk at runtime. Without this install it dies with ERR_MODULE_NOT_FOUND on start.
( cd "$APP.new" && npm ci --omit=dev --no-audit --no-fund )

sudo systemctl stop riko-agent || true
[ -d "$APP" ] && sudo mv "$APP" "$APP.bak.$TS"
sudo mv "$APP.new" "$APP"
sudo systemctl start riko-agent

# Health-gate the swap. A service that won't boot (bad env, missing secret, residency
# violation) must not be left in place.
ok=0
for _ in $(seq 1 20); do
  if curl -sf http://127.0.0.1:8787/health >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
done

if [ "$ok" != "1" ]; then
  echo "✗ health check failed — rolling back to the previous build"
  journalctl -u riko-agent -n 40 --no-pager || true
  sudo systemctl stop riko-agent || true
  if [ -d "$APP.bak.$TS" ]; then
    sudo rm -rf "$APP"
    sudo mv "$APP.bak.$TS" "$APP"
    sudo systemctl start riko-agent
    echo "rolled back to $APP.bak.$TS"
  fi
  exit 1
fi

# Residency lint throws at boot; surface it loudly even if /health somehow answered.
if journalctl -u riko-agent --since "2 min ago" --no-pager | grep -q "residency violation"; then
  echo "✗ residency violation in the model registry — refusing this deploy"
  exit 1
fi

# keep only the 3 most recent backups
ls -dt "$APP".bak.* 2>/dev/null | tail -n +4 | xargs -r sudo rm -rf || true
rm -f "$BUNDLE"
echo "agent deploy ok ($TS)"
