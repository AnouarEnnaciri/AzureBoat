#!/usr/bin/env bash
# Read-only: after "terraform destroy", the lab resource group must still exist, hold no resources and
# keep its role assignments (the pipeline identities), and nothing tagged project=azureboat may remain
# outside the bootstrap groups. Exit 0 only if all hold.
# TEARDOWN_SCOPE=rg skips the subscription-wide search: a pipeline identity scoped to the lab group
# cannot see beyond it, so that check would pass vacuously. The owner runs the full check locally.
set -euo pipefail

RG="${RG:-rg-azureboat-lab-frc}"
STATE_RG="${STATE_RG:-rg-azureboat-tfstate-frc}"
SCOPE="${TEARDOWN_SCOPE:-subscription}"
MIN_ROLE_ASSIGNMENTS="${MIN_ROLE_ASSIGNMENTS:-2}"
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

# Plan identity (Reader) and deploy identity (Contributor) must survive the teardown (A1).
if [ "$(az group exists --name "$RG")" = "true" ]; then
  ra=$(az role assignment list --resource-group "$RG" --query "length([?scope=='$(az group show --name "$RG" --query id -o tsv)'])" -o tsv)
  if [ "$ra" -ge "$MIN_ROLE_ASSIGNMENTS" ]; then
    echo "PASS  ${RG} keeps ${ra} role assignment(s)"
  else
    echo "FAIL  ${RG} has ${ra} role assignment(s), expected at least ${MIN_ROLE_ASSIGNMENTS}"
    fail=1
  fi
fi

if [ "$SCOPE" = "rg" ]; then
  echo "SKIP  subscription-wide search (identity scoped to ${RG}; run the full check locally)"
else
  # Resource groups carry the tag too, so only resources are counted. The bootstrap group (state
  # storage, identities) is expected to persist.
  others=$(az resource list --tag project=azureboat --query "length([?resourceGroup!='${RG}' && resourceGroup!='${STATE_RG}'])" -o tsv)
  if [ "$others" -eq 0 ]; then
    echo "PASS  no project=azureboat resources outside ${RG} and ${STATE_RG}"
  else
    echo "FAIL  ${others} project=azureboat resource(s) outside ${RG} and ${STATE_RG}"
    fail=1
  fi
fi

[ "$fail" -eq 0 ] && echo "TEARDOWN VERIFIED" || echo "TEARDOWN INCOMPLETE"
exit "$fail"
