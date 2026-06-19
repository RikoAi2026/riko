#!/usr/bin/env bash
# Runs ON the dev box (13.204.168.132). Swaps in the freshly-built standalone
# bundle (already scp'd to /tmp/riko-bundle.tar.gz) and restarts the service,
# keeping the previous build for instant rollback.
set -euo pipefail

APP=/opt/riko/riko-ux-prototype
BUNDLE=/tmp/riko-bundle.tar.gz
TS=$(date +%s)

test -f "$BUNDLE"
sudo rm -rf "$APP.new"
sudo mkdir -p "$APP.new"
sudo tar -xzf "$BUNDLE" -C "$APP.new"
sudo chown -R ec2-user:ec2-user "$APP.new"
test -f "$APP.new/server.js"   # sanity: a real standalone build

sudo systemctl stop riko
sudo mv "$APP" "$APP.bak.$TS"
sudo mv "$APP.new" "$APP"
sudo systemctl start riko
sleep 4

systemctl is-active riko
# keep only the 3 most recent backups
ls -dt "$APP".bak.* 2>/dev/null | tail -n +4 | xargs -r sudo rm -rf || true
rm -f "$BUNDLE"
echo "deploy ok ($TS)"
