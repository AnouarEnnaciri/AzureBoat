#!/usr/bin/env bash
# Print the claims Azure matches against a federated credential (iss, sub, aud) for this job.
# The token is requested for a throwaway audience, so even if it leaked Azure would reject it,
# and only decoded claims are printed, never the token. Needs "permissions: id-token: write".
set -euo pipefail

: "${ACTIONS_ID_TOKEN_REQUEST_URL:?run inside a GitHub Actions job with id-token: write}"
: "${ACTIONS_ID_TOKEN_REQUEST_TOKEN:?run inside a GitHub Actions job with id-token: write}"

curl -fsS -H "Authorization: Bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}" \
  "${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=azureboat-subject-check" |
  python3 -c '
import base64, json, sys
token = json.load(sys.stdin)["value"]
payload = token.split(".")[1]
claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
for key in ("iss", "sub", "environment", "ref"):
    print(f"{key}: {claims.get(key)}")
'
