#!/usr/bin/env bash
# Azure-side verification of the PayRail apps (run after scripts/verify-payrail.sh has woken them up):
# configured and running image digests, latest revision active/Healthy/Running with 100 % traffic, ingress exposure
# (backend internal, frontend external), TLS-only ingress.
# Usage: scripts/verify-payrail-apps.sh <backend image@sha256:...> <frontend image@sha256:...>
set -euo pipefail

BACKEND_IMAGE="${1:?usage: verify-payrail-apps.sh <backend image> <frontend image>}"
FRONTEND_IMAGE="${2:?usage: verify-payrail-apps.sh <backend image> <frontend image>}"
RG="${RG:-rg-azureboat-lab-frc}"
RETRIES="${RETRIES:-20}"
fail=0

pass() { echo "PASS  $*"; }
bad() { echo "FAIL  $*"; fail=1; }
check() {
  local msg="$1"; shift
  if "$@"; then pass "$msg"; else bad "$msg"; fi
}

# ARM occasionally answers a read with 503: retry before treating it as a failure.
azr() {
  local attempt out
  for attempt in 1 2 3 4; do
    if out=$(az "$@"); then printf '%s\n' "$out"; return 0; fi
    echo "INFO  az read failed (attempt ${attempt}), retrying" >&2
    sleep $((attempt * 3))
  done
  az "$@"
}

# healthy_running ACTIVE HEALTH RUNNING (RunningAtMaxScale: how workload profile environments report max replicas).
# shellcheck disable=SC2329  # invoked through check
healthy_running() { [ "$1" = true ] && [ "$2" = Healthy ] && { [ "$3" = Running ] || [ "$3" = RunningAtMaxScale ]; }; }

# verify_app APP EXPECTED_IMAGE EXPECTED_EXTERNAL(true|false)
verify_app() {
  local app="$1" image="$2" want_external="$3" got latest rev active health running weight rev_image external insecure
  got=$(azr containerapp show --resource-group "$RG" --name "$app" --query "properties.template.containers[0].image" -o tsv)
  check "${app}: configured image is the expected digest" [ "$got" = "$image" ]

  latest=$(azr containerapp show --resource-group "$RG" --name "$app" --query "properties.latestRevisionName" -o tsv)
  for _ in $(seq 1 "$RETRIES"); do
    rev=$(azr containerapp revision show --resource-group "$RG" --name "$app" --revision "$latest" \
      --query "join(' ', [to_string(properties.active), properties.healthState, properties.runningState, to_string(properties.trafficWeight), properties.template.containers[0].image])" -o tsv)
    read -r active health running weight rev_image <<<"$rev"
    [ "$health" != "None" ] && break
    sleep 5
  done
  check "${app}: revision ${latest} active, Healthy, Running (active=${active} health=${health} running=${running})" \
    healthy_running "$active" "$health" "$running"
  check "${app}: revision ${latest} receives 100% of traffic" [ "$weight" = 100 ]
  check "${app}: revision ${latest} runs the expected digest" [ "$rev_image" = "$image" ]

  external=$(azr containerapp show --resource-group "$RG" --name "$app" --query "properties.configuration.ingress.external" -o tsv)
  check "${app}: ingress external=${external} (expected ${want_external})" [ "$external" = "$want_external" ]
  insecure=$(azr containerapp show --resource-group "$RG" --name "$app" --query "properties.configuration.ingress.allowInsecure" -o tsv)
  check "${app}: plain HTTP is not allowed (allowInsecure=${insecure})" [ "$insecure" != "true" ]
}

verify_app ca-azureboat-payrail-api "$BACKEND_IMAGE" false
verify_app ca-azureboat-payrail-web "$FRONTEND_IMAGE" true

if [ "$fail" -eq 0 ]; then echo "PAYRAIL APPS VERIFIED"; else echo "PAYRAIL APPS NOT VERIFIED"; fi
exit "$fail"
