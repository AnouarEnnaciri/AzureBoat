#!/usr/bin/env bash
# Read-only snapshot of the lab for the public dashboard: one sanitized JSON line "STATUS_JSON {...}".
# Contains resource names and types, image digests, revision states, scale settings and the public URLs of the
# externally exposed apps. No subscription or tenant ids, no secrets, no ARM ids.
set -euo pipefail

RG="${RG:-rg-azureboat-lab-frc}"
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)

azr() { # ARM answers an occasional 503: retry reads
  local attempt out
  for attempt in 1 2 3; do
    if out=$(az "$@" 2>/dev/null); then printf '%s\n' "$out"; return 0; fi
    sleep $((attempt * 2))
  done
  return 1
}

exists=false
if az group show --name "$RG" -o none 2>/dev/null; then exists=true; fi

resources='[]'; apps='[]'
if [ "$exists" = true ]; then
  resources=$(azr resource list --resource-group "$RG" --query "[].{type:type,name:name}" -o json || echo '[]')
  list=$(azr containerapp list --resource-group "$RG" --query "[].{name:name,image:properties.template.containers[0].image,rev:properties.latestRevisionName,fqdn:properties.configuration.ingress.fqdn,external:properties.configuration.ingress.external,min:properties.template.scale.minReplicas,max:properties.template.scale.maxReplicas,cpu:properties.template.containers[0].resources.cpu,memory:properties.template.containers[0].resources.memory}" -o json || echo '[]')
  apps='[]'
  while read -r name rev; do
    [ -n "$name" ] || continue
    state=$(azr containerapp revision show --resource-group "$RG" --name "$name" --revision "$rev" \
      --query "{active:properties.active,health:properties.healthState,running:properties.runningState,traffic:properties.trafficWeight}" -o json || echo '{}')
    apps=$(jq -c --arg n "$name" --argjson s "$state" --argjson l "$list" \
      '. + [($l[] | select(.name == $n)) + {revision: ($l[] | select(.name == $n) | .rev), state: $s}]' <<<"$apps")
  done < <(jq -r '.[] | "\(.name) \(.rev)"' <<<"$list")
fi

jq -cn --arg now "$now" --arg rg "$RG" --argjson exists "$exists" --argjson resources "$resources" --argjson apps "$apps" '
  {generatedAt: $now, resourceGroup: {name: $rg, exists: $exists},
   resources: $resources,
   apps: [$apps[] | {name, image, revision, external, url: (if .external == true then "https://" + .fqdn else null end),
                     minReplicas: .min, maxReplicas: .max, cpu, memory, state}]}' |
  sed 's/^/STATUS_JSON /' | "$(dirname "$0")/redact-arm-ids.sh"
