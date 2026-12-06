#!/usr/bin/env bash
# Dispatch rollback.yml so the lab returns to what was running before a failed release.
# Env: PREVIOUS (smoke digest recorded before the apply, empty on a first deployment), FAILED (smoke digest just
# released); PayRail: PREVIOUS_BACKEND / PREVIOUS_FRONTEND (digests running before, empty if PayRail was not
# deployed), FAILED_BACKEND / FAILED_FRONTEND / FAILED_MODE (what the release asked for), MIN_REPLICAS (0 or 1);
# GH_TOKEN and GH_REPO for gh.
# Target state: smoke = PREVIOUS; PayRail = demo with the previous digests when both were running, otherwise off
# (a first PayRail deployment that failed is rolled back by removing PayRail).
# Exits non-zero, without dispatching, when there is no valid previous smoke digest or the target equals what was just
# released (fix forward or tear down).
set -euo pipefail

digest_re='^sha256:[a-f0-9]{64}$'
previous="${PREVIOUS:-}"
failed="${FAILED:-}"
failed_mode="${FAILED_MODE:-off}"
min_replicas="${MIN_REPLICAS:-0}"

if ! [[ "$previous" =~ $digest_re ]]; then
  echo "::error::no different previous digest to roll back to; fix forward"
  exit 1
fi
case "$min_replicas" in 0 | 1) ;; *) min_replicas=0 ;; esac

target_mode=off
target_backend=""
target_frontend=""
if [[ "${PREVIOUS_BACKEND:-}" =~ $digest_re ]] && [[ "${PREVIOUS_FRONTEND:-}" =~ $digest_re ]]; then
  target_mode=demo
  target_backend="$PREVIOUS_BACKEND"
  target_frontend="$PREVIOUS_FRONTEND"
fi

if [ "$previous" = "$failed" ] && [ "$target_mode" = "$failed_mode" ] &&
  [ "$target_backend" = "${FAILED_BACKEND:-}" ] && [ "$target_frontend" = "${FAILED_FRONTEND:-}" ]; then
  echo "::error::no different previous digest to roll back to; fix forward"
  exit 1
fi

gh workflow run rollback.yml --ref main \
  -f image_digest="$previous" \
  -f payrail_mode="$target_mode" \
  -f payrail_backend_digest="$target_backend" \
  -f payrail_frontend_digest="$target_frontend" \
  -f payrail_min_replicas="$min_replicas"
echo "::warning::release failed; rollback.yml dispatched (smoke ${previous}, PayRail ${target_mode})"
