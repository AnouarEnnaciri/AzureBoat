#!/usr/bin/env bash
# Dispatch rollback.yml with the digest that was running before a failed release.
# Env: PREVIOUS (digest recorded before the apply, empty on a first deployment), FAILED (digest just released),
# GH_TOKEN and GH_REPO for gh. Exits non-zero, without dispatching, when there is nothing different to go back to
# (first deployment, or the failed digest is the one already running): fix forward or tear down.
set -euo pipefail

if ! [[ "${PREVIOUS:-}" =~ ^sha256:[a-f0-9]{64}$ ]] || [ "$PREVIOUS" = "${FAILED:-}" ]; then
  echo "::error::no different previous digest to roll back to; fix forward"
  exit 1
fi
gh workflow run rollback.yml --ref main -f image_digest="$PREVIOUS"
echo "::warning::release of ${FAILED} failed; rollback.yml dispatched with ${PREVIOUS}"
