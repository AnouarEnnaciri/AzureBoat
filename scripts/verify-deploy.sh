#!/usr/bin/env bash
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

q() { az resource show --resource-group "$RG" --name "$APP" \
        --resource-type Microsoft.App/containerApps --query "$1" -o tsv; }

# --- Azure metadata ---
image=$(q "properties.template.containers[0].image")
[ "$image" = "$EXPECTED_IMAGE" ] && pass "configured image is the expected digest" \
  || bad "configured image ${image} != ${EXPECTED_IMAGE}"

latest=$(q "properties.latestRevisionName")
ready=$(q "properties.latestReadyRevisionName")
[ -n "$latest" ] && [ "$latest" = "$ready" ] && pass "latest revision ${latest} is ready" \
  || bad "latest revision ${latest} is not the ready one (${ready})"

traffic=$(q "properties.configuration.ingress.traffic[?latestRevision].weight | [0]")
[ "$traffic" = "100" ] && pass "latest revision receives 100% of traffic" \
  || bad "latest revision traffic weight is ${traffic}"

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
