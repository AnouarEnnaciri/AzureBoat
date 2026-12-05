#!/usr/bin/env bash
# Read-only: after "terraform destroy", the lab resource group must still exist and hold no resources,
# and nothing tagged project=azureboat may remain anywhere else. Exit 0 only if both hold.
set -euo pipefail

RG="${RG:-rg-azureboat-lab-frc}"
fail=0

if [ "$(az group exists --name "$RG")" != "true" ]; then
  echo "FAIL  resource group ${RG} is missing (it must survive workload teardown)"
  fail=1
else
  n=$(az resource list --resource-group "$RG" --query "length(@)" -o tsv)
  if [ "$n" -eq 0 ]; then
    echo "PASS  ${RG} exists and is empty"
  else
    echo "FAIL  ${RG} still holds ${n} resource(s):"
    az resource list --resource-group "$RG" --query "[].{name:name, type:type}" -o table
    fail=1
  fi
fi

# The resource group itself carries the tag, so only count resources, not groups.
others=$(az resource list --tag project=azureboat --query "length([?resourceGroup!='${RG}'])" -o tsv)
if [ "$others" -eq 0 ]; then
  echo "PASS  no project=azureboat resources outside ${RG}"
else
  echo "FAIL  ${others} project=azureboat resource(s) outside ${RG}"
  fail=1
fi

[ "$fail" -eq 0 ] && echo "TEARDOWN VERIFIED" || echo "TEARDOWN INCOMPLETE"
exit "$fail"
