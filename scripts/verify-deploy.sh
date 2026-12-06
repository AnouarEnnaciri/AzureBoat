#!/usr/bin/env bash
# pass/bad always return 0, so "test && pass || bad" is a safe if/else in this script.
# shellcheck disable=SC2015
# Verify a deployment: Azure metadata first (image digest, revision, traffic), then the app itself.
# Usage: scripts/verify-deploy.sh <expected image, e.g. ghcr.io/owner/azureboat-smoke@sha256:...>
set -euo pipefail

EXPECTED_IMAGE="${1:?usage: verify-deploy.sh <image@sha256:digest>}"
RG="${RG:-rg-azureboat-lab-frc}"
APP="${APP:-ca-azureboat-smoke}"
RETRIES="${RETRIES:-20}"
fail=0

pass() { echo "PASS  $*"; }
bad()  { echo "FAIL  $*"; fail=1; }

# Azure Resource Manager occasionally answers a read with 503: retry before treating it as a failure
# (a failed verification dispatches a rollback).
azr() {
  local attempt out
  for attempt in 1 2 3 4; do
    if out=$(az "$@"); then
      printf '%s\n' "$out"
      return 0
    fi
    echo "INFO  az read failed (attempt ${attempt}), retrying" >&2
    sleep $((attempt * 3))
  done
  az "$@"
}

q() { azr containerapp show --resource-group "$RG" --name "$APP" --query "$1" -o tsv; }

# --- Azure metadata ---
image=$(q "properties.template.containers[0].image")
[ "$image" = "$EXPECTED_IMAGE" ] && pass "configured image is the expected digest"   || bad "configured image ${image} != ${EXPECTED_IMAGE}"

# The revision resource is the authority on health and traffic (the app's ingress.traffic is
# empty in Single revision mode, where the latest revision always takes all traffic).
latest=$(q "properties.latestRevisionName")
# A new revision reports health "None" until its readiness probe has passed, and latestReadyRevisionName
# can lag behind a revision that is already healthy: wait for both to settle.
for i in $(seq 1 "$RETRIES"); do
  ready=$(q "properties.latestReadyRevisionName")
  rev=$(azr containerapp revision show --resource-group "$RG" --name "$APP" --revision "$latest"     --query "join(' ', [to_string(properties.active), properties.healthState, properties.runningState, to_string(properties.trafficWeight), properties.template.containers[0].image])" -o tsv)
  read -r active health running weight rev_image <<<"$rev"
  [ "$health" != "None" ] && { [ -z "$ready" ] || [ "$ready" = "$latest" ]; } && break
  sleep 5
done
# ScaledToZero: an unchanged, idle revision (the HTTP probes below wake it up and are the real test).
# RunningAtMaxScale: running with max_replicas replicas (1 here), reported by workload profiles environments.
[ "$active" = "true" ] && [ "$health" = "Healthy" ] && { [ "$running" = "Running" ] || [ "$running" = "RunningAtMaxScale" ] || [ "$running" = "ScaledToZero" ]; }   && pass "revision ${latest}: active, Healthy, Running"   || bad "revision ${latest}: active=${active} health=${health} running=${running}"
# Observed 2026-12-05: Azure returns latestReadyRevisionName as null for this app (all API versions tried)
# while the revision is Healthy and Running. Only a reported, different value is a failure; the revision
# checks above remain the authority.
if [ -z "$ready" ]; then
  echo "INFO  latestReadyRevisionName not reported by Azure; revision state above is authoritative"
elif [ "$ready" = "$latest" ]; then
  pass "latest revision is the latest ready revision"
else
  bad "latest ready revision ${ready} != latest revision ${latest}"
fi
[ "$weight" = "100" ] && pass "revision ${latest} receives 100% of traffic"   || bad "revision ${latest} traffic weight is ${weight}"
[ "$rev_image" = "$EXPECTED_IMAGE" ] && pass "revision ${latest} runs the expected digest"   || bad "revision ${latest} runs ${rev_image}"

probes=$(q "join(' ', properties.template.containers[0].probes[].join(':', [type, httpGet.path || 'no-http']))")
[ "$probes" = "Liveness:/healthz Readiness:/readyz" ] && pass "HTTP probes: ${probes}"   || bad "probes are not HTTP /healthz + /readyz: ${probes}"

fqdn=$(q "properties.configuration.ingress.fqdn")
base="https://${fqdn}"

# --- Application (scale to zero: the first request may wait for a cold start) ---
code=""
for i in $(seq 1 "$RETRIES"); do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "${base}/healthz" || true)
  [ "$code" = "200" ] && break
  sleep 5
done
[ "$code" = "200" ] && pass "GET /healthz -> 200 (attempt ${i})" || bad "GET /healthz -> ${code}"

code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "${base}/readyz" || true)
[ "$code" = "200" ] && pass "GET /readyz -> 200" || bad "GET /readyz -> ${code}"

version=$(curl -s --max-time 20 "${base}/version" || true)
digest="${EXPECTED_IMAGE#*@}"
case "$version" in
  *"\"image_digest\":\"${digest}\""* | *"\"image_digest\": \"${digest}\""*) pass "/version reports the expected digest" ;;
  *) bad "/version does not report ${digest}: ${version}" ;;
esac

echo "URL: ${base}"
[ "$fail" -eq 0 ] && echo "DEPLOYMENT VERIFIED" || echo "DEPLOYMENT NOT VERIFIED"
exit "$fail"
