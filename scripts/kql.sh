#!/usr/bin/env bash
# Run a saved KQL query (ops/kql/*.kql) against the lab Log Analytics workspace and print a table.
# Read-only; uses the signed-in Azure CLI and the Log Analytics query API (no CLI extension needed).
# Usage: scripts/kql.sh <file.kql> [ISO-8601 timespan, default PT24H]
set -euo pipefail

FILE="${1:?usage: kql.sh <file.kql> [timespan]}"
TIMESPAN="${2:-PT24H}"
RG="${RG:-rg-azureboat-lab-frc}"
WORKSPACE="${WORKSPACE:-log-azureboat-lab-frc}"
PYTHON="${PYTHON:-python3}"

[ -f "$FILE" ] || { echo "no such file: $FILE" >&2; exit 2; }
[[ "$TIMESPAN" =~ ^P[0-9A-Z]+$ ]] || { echo "timespan must be ISO-8601, e.g. PT1H" >&2; exit 2; }

workspace_id=$(az monitor log-analytics workspace show --resource-group "$RG" --workspace-name "$WORKSPACE" \
  --query customerId -o tsv)
body=$(mktemp)
trap 'rm -f "$body"' EXIT
"$PYTHON" -c 'import json, sys; print(json.dumps({"query": open(sys.argv[1], encoding="utf-8").read(), "timespan": sys.argv[2]}))' \
  "$FILE" "$TIMESPAN" > "$body"

az rest --method post --url "https://api.loganalytics.io/v1/workspaces/${workspace_id}/query" \
  --resource https://api.loganalytics.io --body "@${body}" -o json |
  "$PYTHON" -c '
import json, sys
for table in json.load(sys.stdin)["tables"]:
    print("\t".join(c["name"] for c in table["columns"]))
    for row in table["rows"]:
        print("\t".join("" if v is None else str(v) for v in row))
'
