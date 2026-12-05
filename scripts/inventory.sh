#!/usr/bin/env bash
# Read-only: list what exists in the lab resource group and anything tagged project=azureboat.
set -euo pipefail

RG="${RG:-rg-azureboat-lab-frc}"

echo "== Resource group ${RG}"
if [ "$(az group exists --name "$RG")" = "true" ]; then
  az group show --name "$RG" --query "{name:name, location:location, tags:tags}" -o jsonc
  echo "== Resources in ${RG}"
  az resource list --resource-group "$RG" --query "[].{name:name, type:type, location:location}" -o table
else
  echo "(does not exist)"
fi

echo "== Resources tagged project=azureboat (whole subscription)"
az resource list --tag project=azureboat --query "[].{name:name, type:type, group:resourceGroup}" -o table
