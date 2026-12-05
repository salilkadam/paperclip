#!/usr/bin/env bash
# One heartbeat cycle in a pod: seed a private ~/.brev from the mounted Secret, run
# brev-heartbeat.sh once with its state on the PVC, and exit non-zero unless the state is "ok".
#
# The Secret is read-only and is never written back: the Brev refresh token does not rotate
# (brev-heartbeat.sh header, verified 2026-10-17), so the pod only needs a fresh access token per run.
set -euo pipefail
umask 077
SECRET_DIR="${BREV_HEARTBEAT_SECRET_DIR:-/secrets/brev}"
export BREV_HEARTBEAT_DIR="${BREV_HEARTBEAT_DIR:-/state}"

mkdir -p "$HOME/.brev"
# credentials.json is required; without it every cycle is auth_failed, so say so and stop.
if [ ! -s "$SECRET_DIR/credentials.json" ]; then
  echo "brev-heartbeat: FAIL — no Brev session in $SECRET_DIR/credentials.json (the ExternalSecret has not synced, or Vault secret/t6-apps/brev-heartbeat/session has no credentials_json); the job cannot keep any session alive" >&2
  exit 2
fi
install -m 0600 "$SECRET_DIR/credentials.json" "$HOME/.brev/credentials.json"
# Optional: the active org and the SSH key. Without active_org.json brev picks the account's
# default org; without brev.pem `brev refresh` provisions the key for this pod (see the README).
for f in active_org.json brev.pem; do
  if [ -s "$SECRET_DIR/$f" ]; then install -m 0600 "$SECRET_DIR/$f" "$HOME/.brev/$f"; fi
done

rc=0
/usr/local/bin/brev-heartbeat.sh once || rc=$?
state="$(jq -r '.state // "unknown"' "$BREV_HEARTBEAT_DIR/status.json" 2>/dev/null || echo unreadable)"
echo "brev-heartbeat: cycle rc=$rc state=$state"
# "degraded" (session fine, a target not reachable) exits 0 from the script. A Job that reports
# green while paperclip-linux is unreachable would hide the one fact this job exists to report.
if [ "$rc" -ne 0 ] || [ "$state" != "ok" ]; then
  exit 1
fi
