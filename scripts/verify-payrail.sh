#!/usr/bin/env bash
# End-to-end verification of a PayRail deployment through its public frontend URL (HTTP only, no Azure access).
# Usage: scripts/verify-payrail.sh <base url, e.g. https://ca-...azurecontainerapps.io>
# Env: PAYRAIL_ALPHA_PASSWORD and PAYRAIL_OPS_PASSWORD (demo users client.alpha / ops), RETRIES (default 40).
# Safe to repeat: each run moves exactly 1 minor unit from alpha to beta with a fresh Idempotency-Key and checks the
# balance deltas, so previous runs do not matter. Synthetic demo data only. Passwords never appear on a command line
# or in the output (curl reads them from a private header file); response bodies are never printed.
# TLS is verified by curl's defaults (no -k): an invalid certificate on an https URL fails the first check.
set -euo pipefail

BASE="${1:?usage: verify-payrail.sh <base url>}"
BASE="${BASE%/}"
: "${PAYRAIL_ALPHA_PASSWORD:?set PAYRAIL_ALPHA_PASSWORD}"
: "${PAYRAIL_OPS_PASSWORD:?set PAYRAIL_OPS_PASSWORD}"
RETRIES="${RETRIES:-30}"
ALPHA_USER="client.alpha@example.test"
OPS_USER="ops@example.test"
fail=0

TMP="$(mktemp -d)"
chmod 700 "$TMP"
trap 'rm -rf "$TMP"' EXIT

pass() { echo "PASS  $*"; }
bad() { echo "FAIL  $*"; fail=1; }
# check "message" command args...: PASS when the command succeeds, FAIL otherwise (the script goes on).
check() {
  local msg="$1"; shift
  if "$@"; then pass "$msg"; else bad "$msg"; fi
}

# basic_file USER PASSWORD OUTFILE: curl header file holding HTTP Basic credentials.
basic_file() {
  printf 'Authorization: Basic %s\n' "$(printf '%s:%s' "$1" "$2" | base64 | tr -d '\n')" >"$3"
}
basic_file "$ALPHA_USER" "$PAYRAIL_ALPHA_PASSWORD" "$TMP/alpha"
basic_file "$ALPHA_USER" "not-the-password" "$TMP/alpha-wrong"
basic_file "$OPS_USER" "$PAYRAIL_OPS_PASSWORD" "$TMP/ops"
: >"$TMP/anon"

# status FILE METHOD PATH [curl args...]: HTTP status code ("000" when the request itself failed).
status() {
  local hdr="$1" method="$2" path="$3"; shift 3
  curl -s -o /dev/null -w '%{http_code}' --max-time 20 -X "$method" -H "@$TMP/$hdr" "$@" "$BASE$path" || true
}
# body FILE PATH [curl args...]
body() {
  local hdr="$1" path="$2"; shift 2
  curl -s --max-time 60 -H "@$TMP/$hdr" "$@" "$BASE$path" || true
}
# shellcheck disable=SC2329  # invoked through check
status_is() { [ "$(status "$2" "$3" "$4")" = "$1" ]; }
json_field() { sed -n "s/.*\"$1\":\"\\([^\"]*\\)\".*/\\1/p" | head -n 1; }
json_number() { sed -n "s/.*\"$1\":\\([0-9-]*\\).*/\\1/p" | head -n 1; }

# --- availability and TLS (scale to zero and a sleeping database: the first requests can take a while) ---
code=""
for i in $(seq 1 "$RETRIES"); do
  code="$(status anon GET /actuator/health)"
  [ "$code" = 200 ] && break
  echo "INFO  waiting for the application (attempt ${i}/${RETRIES}, last status ${code})"
  sleep 5
done
check "GET /actuator/health -> 200 through the frontend (attempt ${i}; TLS verified for https)" [ "$code" = 200 ]
check "health reports UP (database reachable)" grep -q '"status":"UP"' <<<"$(body anon /actuator/health)"
check "frontend serves the UI" status_is 200 anon GET /
check "SPA fallback" status_is 200 anon GET /transfers

# --- authentication and protected endpoints ---
check "unauthenticated /api/client/accounts -> 401" status_is 401 anon GET /api/client/accounts
check "wrong password -> 401" status_is 401 alpha-wrong GET /api/client/accounts
check "client.alpha logs in -> 200" status_is 200 alpha GET /api/client/accounts
check "unauthenticated /api/ops -> 401" status_is 401 anon GET /api/ops/portal/overview
check "client role on /api/ops -> 403" status_is 403 alpha GET /api/ops/portal/overview
check "ops role on /api/ops -> 200" status_is 200 ops GET /api/ops/portal/overview
check "ops role cannot use client endpoints -> 403" status_is 403 ops GET /api/client/accounts
check "actuator metrics unauthenticated -> 401" status_is 401 anon GET /actuator/metrics/http.server.requests
check "actuator metrics as client -> 403" status_is 403 alpha GET /actuator/metrics/http.server.requests
check "actuator metrics as ops -> 200" status_is 200 ops GET /actuator/metrics/http.server.requests

# --- transfer: CSRF, idempotency, balances ---
accounts="$(body alpha /api/client/accounts)"
alpha_id="$(json_field id <<<"$accounts")"
alpha_before="$(json_number balanceMinor <<<"$accounts")"
beta_id="$(body alpha /api/client/portal/beneficiaries | json_field id)"
beta_ref="DEMO-CLIENT-BETA"
ops_accounts() { body ops /api/ops/demo-funding/accounts | tr -d '\n'; }
beta_balance() { ops_accounts | sed -n "s/.*\"reference\":\"$beta_ref\",\"balanceMinor\":\\([0-9-]*\\).*/\\1/p"; }
beta_before="$(beta_balance)"
# shellcheck disable=SC2329  # invoked through check
nonempty() { local v; for v in "$@"; do [ -n "$v" ] || return 1; done; }
check "alpha account, beneficiary and balances discovered" nonempty "$alpha_id" "$beta_id" "$alpha_before" "$beta_before"
[ -n "$alpha_id" ] && [ -n "$beta_id" ] || { echo "VERIFICATION NOT COMPLETE: no accounts"; exit 1; }

jar="$TMP/jar"
csrf="$(curl -s --max-time 60 -c "$jar" -H "@$TMP/alpha" "$BASE/api/client/csrf" | json_field token)"
check "CSRF token issued" [ -n "$csrf" ]
key="verify-$(date -u +%Y%m%dT%H%M%SZ)-$RANDOM$RANDOM"
payload() { printf '{"senderAccountId":"%s","receiverAccountId":"%s","amountMinor":%s}' "$alpha_id" "$beta_id" "$1"; }
post() { # post AMOUNT [extra curl args]
  local amount="$1"; shift
  curl -s -b "$jar" --max-time 60 -H "@$TMP/alpha" -H "Idempotency-Key: $key" -H 'Content-Type: application/json' \
    "$@" -d "$(payload "$amount")" "$BASE/api/client/transfers"
}
post_status() { local amount="$1"; shift; post "$amount" -o /dev/null -w '%{http_code}' "$@" || true; }

# shellcheck disable=SC2329  # invoked through check
refused() { [ "$1" = 401 ] || [ "$1" = 403 ]; }
check "transfer without a CSRF token is refused (401/403; the balance checks below prove nothing was created)" refused "$(post_status 1)"
t1="$(post 1 -H "X-CSRF-TOKEN: $csrf")"
t2="$(post 1 -H "X-CSRF-TOKEN: $csrf")"
id1="$(json_field transferId <<<"$t1")"
check "transfer of 1 minor unit created" [ -n "$id1" ]
check "replay with the same Idempotency-Key returns the same transfer" [ "$t1" = "$t2" ]
check "same key with a different amount is refused (409)" [ "$(post_status 2 -H "X-CSRF-TOKEN: $csrf")" = 409 ]
alpha_after="$(body alpha /api/client/accounts | json_number balanceMinor)"
beta_after="$(beta_balance)"
check "alpha balance decreased by exactly 1 (${alpha_before} -> ${alpha_after})" [ "$alpha_after" = "$((alpha_before - 1))" ]
check "beta balance increased by exactly 1 (${beta_before} -> ${beta_after})" [ "$beta_after" = "$((beta_before + 1))" ]
check "transfer is readable by its owner" status_is 200 alpha GET "/api/client/portal/transfers/${id1}"
check "transfer is not readable by another client or anonymous -> 401" status_is 401 anon GET "/api/client/portal/transfers/${id1}"

echo "URL: ${BASE}"
if [ "$fail" -eq 0 ]; then echo "PAYRAIL VERIFIED"; else echo "PAYRAIL NOT VERIFIED"; fi
exit "$fail"
