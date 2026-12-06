#!/usr/bin/env bash
# Read-only post-teardown check. Exit 0 only if all of these hold:
#  1. the lab resource group still exists and holds no resources;
#  2. the role assignments made directly on the lab group are exactly the expected identity/role pairs
#     (plan identity: Reader [+ the optional custom refresh role]; deploy identity: Contributor), so
#     nothing was lost and nothing was added;
#  3. (TEARDOWN_SCOPE=subscription, owner only) each pipeline identity holds exactly its expected
#     role/scope pairs anywhere in the subscription; the platform-managed group of the VNet
#     environment (load balancer, public IPs: billed) is gone; no project=azureboat resource or
#     resource group exists besides the lab and state groups.
# TEARDOWN_SCOPE=rg (pipeline) skips 3: an identity scoped to the lab group cannot see beyond it, so
# those checks would pass vacuously or fail on permissions.
#
# Required: PLAN_PRINCIPAL_ID, DEPLOY_PRINCIPAL_ID (bootstrap outputs).
# Optional: PLAN_EXTRA_ROLE (name of the custom refresh role, if bootstrap created it),
#           STATE_ACCOUNT (required for TEARDOWN_SCOPE=subscription),
#           INFRA_RETRIES (checks for the managed group, 10 s apart; its deletion is asynchronous).
set -euo pipefail

RG="${RG:-rg-azureboat-lab-frc}"
STATE_RG="${STATE_RG:-rg-azureboat-tfstate-frc}"
INFRA_RG="${INFRA_RG:-rg-azureboat-lab-infra-frc}"
INFRA_RETRIES="${INFRA_RETRIES:-30}"
SCOPE="${TEARDOWN_SCOPE:-subscription}"
PLAN_EXTRA_ROLE="${PLAN_EXTRA_ROLE:-}"
fail=0

guid='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
for v in PLAN_PRINCIPAL_ID DEPLOY_PRINCIPAL_ID; do
  if ! [[ "${!v:-}" =~ $guid ]]; then
    echo "FAIL  ${v} must be the identity's principal (object) ID"
    exit 2
  fi
done
case "$SCOPE" in
  rg | subscription) ;;
  *) echo "FAIL  TEARDOWN_SCOPE must be rg or subscription"; exit 2 ;;
esac

# Compare two newline-separated sets (order and letter case ignored).
same_set() {
  [ "$(printf '%s\n' "$1" | tr '[:upper:]' '[:lower:]' | sed '/^$/d' | sort)" = \
    "$(printf '%s\n' "$2" | tr '[:upper:]' '[:lower:]' | sed '/^$/d' | sort)" ]
}

report_set() {
  local label=$1 expected=$2 actual=$3
  if same_set "$expected" "$actual"; then
    echo "PASS  ${label}"
  else
    echo "FAIL  ${label}"
    echo "      expected:"; printf '        %s\n' "$expected"
    echo "      actual:";   printf '        %s\n' "${actual:-<none>}"
    fail=1
  fi
}

# --- 1. Lab group kept and empty
if [ "$(az group exists --name "$RG")" != "true" ]; then
  echo "FAIL  resource group ${RG} is missing (it must survive workload teardown)"
  exit 1
fi
n=$(az resource list --resource-group "$RG" --query "length(@)" -o tsv)
if [ "$n" -eq 0 ]; then
  echo "PASS  ${RG} exists and is empty"
else
  echo "FAIL  ${RG} still holds ${n} resource(s):"
  az resource list --resource-group "$RG" --query "[].{name:name, type:type}" -o table
  fail=1
fi

# --- 2. Exact role assignments directly on the lab group
rg_id=$(az group show --name "$RG" --query id -o tsv)
expected_rg="${PLAN_PRINCIPAL_ID} Reader
${DEPLOY_PRINCIPAL_ID} Contributor"
[ -n "$PLAN_EXTRA_ROLE" ] && expected_rg+=$'\n'"${PLAN_PRINCIPAL_ID} ${PLAN_EXTRA_ROLE}"
actual_rg=$(az role assignment list --scope "$rg_id" --fill-principal-name false \
  --query "[].[principalId, roleDefinitionName, scope]" -o tsv |
  while IFS=$'\t' read -r principal role scope; do
    [ "${scope,,}" = "${rg_id,,}" ] && echo "${principal} ${role}"
  done || true)
report_set "role assignments on ${RG} are exactly the plan and deploy identities' roles" "$expected_rg" "$actual_rg"

if [ "$SCOPE" = "rg" ]; then
  echo "SKIP  per-identity and subscription-wide checks, including the platform-managed group ${INFRA_RG}"
  echo "      (identity scoped to ${RG}; run the full check locally)"
else
  # --- 3a. Each pipeline identity holds exactly its expected role/scope pairs, nowhere else.
  : "${STATE_ACCOUNT:?STATE_ACCOUNT is required for TEARDOWN_SCOPE=subscription}"
  account_id=$(az storage account show --name "$STATE_ACCOUNT" --resource-group "$STATE_RG" --query id -o tsv)
  blob="Storage Blob Data Contributor"
  containers="${blob}|${account_id}/blobServices/default/containers/tfstate
${blob}|${account_id}/blobServices/default/containers/plans"

  assignments_of() {
    az role assignment list --all --assignee-object-id "$1" --fill-principal-name false \
      --query "[].join('|', [roleDefinitionName, scope])" -o tsv
  }

  expected_plan="Reader|${rg_id}
${containers}"
  [ -n "$PLAN_EXTRA_ROLE" ] && expected_plan+=$'\n'"${PLAN_EXTRA_ROLE}|${rg_id}"
  report_set "plan identity: exactly Reader on ${RG} + blob data on tfstate and plans" \
    "$expected_plan" "$(assignments_of "$PLAN_PRINCIPAL_ID")"

  report_set "deploy identity: exactly Contributor on ${RG} + blob data on tfstate and plans" \
    "Contributor|${rg_id}
${containers}" "$(assignments_of "$DEPLOY_PRINCIPAL_ID")"

  # --- 3b. The platform-managed group of the VNet environment is gone. Anything but "false" fails.
  infra=""
  for i in $(seq 1 "$INFRA_RETRIES"); do
    infra=$(az group exists --name "$INFRA_RG")
    [ "$infra" = "true" ] || break
    [ "$i" -eq "$INFRA_RETRIES" ] || sleep 10
  done
  if [ "$infra" = "false" ]; then
    echo "PASS  platform-managed group ${INFRA_RG} is gone"
  else
    echo "FAIL  platform-managed group ${INFRA_RG} still exists (or could not be read): its resources are billed"
    fail=1
  fi

  # --- 3c. Nothing project-tagged left outside the lab and bootstrap groups. Environment tags are
  # copied onto the managed group, so a leftover under another name shows up here too.
  groups=$(az group list --tag project=azureboat --query "length([?name!='${RG}' && name!='${STATE_RG}'])" -o tsv)
  if [ "$groups" -eq 0 ]; then
    echo "PASS  no project=azureboat resource groups besides ${RG} and ${STATE_RG}"
  else
    echo "FAIL  ${groups} unexpected project=azureboat resource group(s)"
    fail=1
  fi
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
