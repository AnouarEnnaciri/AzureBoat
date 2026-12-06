#!/usr/bin/env bash
# Emergency rollback step, run only by rollback.yml (A6): send all traffic to the newest active revision
# that runs the given image, then check that /version reports its digest. Terraform reconciles afterwards.
# Usage: scripts/shift-traffic.sh <image@sha256:digest>
set -euo pipefail

IMAGE="${1:?usage: shift-traffic.sh <image@sha256:digest>}"
RG="${RG:-rg-azureboat-lab-frc}"
APP="${APP:-ca-azureboat-smoke}"
RETRIES="${RETRIES:-20}"
# VERIFY_VERSION=0 for apps without a /version endpoint (PayRail): only the revision traffic is changed.
VERIFY_VERSION="${VERIFY_VERSION:-1}"

if ! [[ "$IMAGE" =~ ^[a-z0-9./_-]+@sha256:[a-f0-9]{64}$ ]]; then
  echo "FAIL  not an image pinned by digest: ${IMAGE}"
  exit 2
fi

# name, active, createdTime, image; ISO timestamps sort as text.
revision=$(az containerapp revision list --resource-group "$RG" --name "$APP" \
  --query "[].[name, to_string(properties.active), properties.createdTime, properties.template.containers[0].image]" -o tsv |
  awk -F'\t' -v img="$IMAGE" '$2 == "true" && $4 == img { print $3 "\t" $1 }' | sort | tail -n 1 | cut -f2)
if [ -z "$revision" ]; then
  echo "FAIL  no active revision runs ${IMAGE}: use the normal release path"
  exit 1
fi

az containerapp ingress traffic set --resource-group "$RG" --name "$APP" --revision-weight "${revision}=100" -o none
echo "PASS  traffic 100% -> ${revision}"
[ "$VERIFY_VERSION" = 1 ] || exit 0

fqdn=$(az containerapp show --resource-group "$RG" --name "$APP" --query "properties.configuration.ingress.fqdn" -o tsv)
digest="${IMAGE#*@}"
version=""
for i in $(seq 1 "$RETRIES"); do
  version=$(curl -s --max-time 20 "https://${fqdn}/version" || true)
  case "$version" in *"$digest"*) break ;; esac
  sleep 5
done
case "$version" in
  *"$digest"*) echo "PASS  /version reports ${digest} (attempt ${i})" ;;
  *) echo "FAIL  /version does not report ${digest}: ${version}"; exit 1 ;;
esac
