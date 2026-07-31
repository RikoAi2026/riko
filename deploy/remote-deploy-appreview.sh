#!/usr/bin/env bash
# Runs ON the dev box (13.204.168.132). Swaps in the freshly-built standalone
# bundle for the APPREVIEW instance (ios-app branch, appreview.rikoai.in) and
# restarts riko-appreview.service, keeping the previous build for instant rollback.
# Same box as the dev app but a separate tree (/opt/riko/riko-appreview) and
# port (3100) — riko.service is never touched by this script.
set -euo pipefail

APP=/opt/riko/riko-appreview
BUNDLE=/tmp/riko-appreview-bundle.tar.gz
TS=$(date +%s)

test -f "$BUNDLE"
sudo rm -rf "$APP.new"
sudo mkdir -p "$APP.new"
sudo tar -xzf "$BUNDLE" -C "$APP.new"
sudo chown -R ec2-user:ec2-user "$APP.new"
test -f "$APP.new/server.js"   # sanity: a real standalone build

sudo systemctl stop riko-appreview || true
# First deploy has no existing tree to back up.
if [ -d "$APP" ]; then sudo mv "$APP" "$APP.bak.$TS"; fi
sudo mv "$APP.new" "$APP"
sudo systemctl start riko-appreview
sleep 4

systemctl is-active riko-appreview
# keep only the 3 most recent backups
ls -dt "$APP".bak.* 2>/dev/null | tail -n +4 | xargs -r sudo rm -rf || true
rm -f "$BUNDLE"
echo "appreview deploy ok ($TS)"
