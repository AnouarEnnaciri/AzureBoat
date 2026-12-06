#!/usr/bin/env bash
# Local rehearsal of the AB6 contract: PostgreSQL 17, the published PayRail backend and frontend images
# (pinned by digest), the same environment variables and nginx template the Container Apps will use.
# Needs: docker, curl, openssl, envsubst. Touches only containers and a network named azureboat-payrail-*.
# No Azure access. Usage: scripts/payrail-local.sh   (KEEP=1 leaves the stack running for inspection)
set -euo pipefail
cd "$(dirname "$0")/.."

BACKEND_IMAGE="${BACKEND_IMAGE:-ghcr.io/anouarennaciri/payrail-backend@sha256:4ce6b8a0dacda345ab4698ed138973b8cd59e6332ce14b8732f0f025f61d5093}"
FRONTEND_IMAGE="${FRONTEND_IMAGE:-ghcr.io/anouarennaciri/payrail-frontend@sha256:da81d64428c29154cdb482d1ecc5a4a6441594cbb43271b7d4999f3006a42549}"
POSTGRES_IMAGE="postgres:17"
NET="azureboat-payrail-net"; PG="azureboat-payrail-pg"; BE="azureboat-payrail-backend"; FE="azureboat-payrail-frontend"
FE_PORT="${FE_PORT:-18080}"; BE_PORT="${BE_PORT:-18081}"
mkdir -p scratch
TMP="$(mktemp -d -p scratch)"
# Docker on Windows needs a native path for bind mounts; pwd -W exists only in Git Bash.
TMP_ABS="$(cd "$TMP" && { pwd -W 2>/dev/null || pwd; })"

cleanup() {
  if [ "${KEEP:-0}" = 1 ]; then echo "KEEP=1: stack left running (frontend http://127.0.0.1:${FE_PORT})"; return; fi
  docker rm -f "$FE" "$BE" "$PG" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

fail() {
  echo "FAIL  $*"
  docker logs --tail 5 "$BE" 2>&1 | cut -c1-300 | sed 's/^/      backend: /' || true
  exit 1
}
# check "message" command args...: PASS when the command succeeds, FAIL (and stop) otherwise.
check() {
  local msg="$1"; shift
  if "$@"; then echo "PASS  $msg"; else fail "$msg"; fi
}
secret() { openssl rand -hex 16; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$@" || true; }
# status_is WANT curl-args...: the HTTP status of the request equals WANT.
status_is() { local want="$1"; shift; [ "$(code "$@")" = "$want" ]; }
# psql_app SQL: run a query as the application role.
psql_app() {
  docker exec -e PGPASSWORD="$APP_PW" "$PG" psql -h localhost -U payrail_app -d payrail -Atc "$1"
}

ADMIN_PW="$(secret)"; APP_PW="$(secret)"; ALPHA_PW="$(secret)"; BETA_PW="$(secret)"; OPS_PW="$(secret)"
docker rm -f "$FE" "$BE" "$PG" >/dev/null 2>&1 || true
docker network rm "$NET" >/dev/null 2>&1 || true
docker network create "$NET" >/dev/null

echo "Starting PostgreSQL ($POSTGRES_IMAGE) ..."
docker run -d --name "$PG" --network "$NET" -e POSTGRES_USER=pgadmin -e POSTGRES_PASSWORD="$ADMIN_PW" \
  -e POSTGRES_DB=postgres "$POSTGRES_IMAGE" >/dev/null
for _ in $(seq 1 30); do docker exec "$PG" pg_isready -U pgadmin -q && break; sleep 1; done

echo "Bootstrapping role and database (ops/payrail/bootstrap-db.sql, twice to prove idempotence) ..."
for _ in 1 2; do
  docker exec -i -e PGPASSWORD="$ADMIN_PW" "$PG" psql -q -v ON_ERROR_STOP=1 -v VERBOSITY=terse -U pgadmin \
    -d postgres -v app_password="$APP_PW" <ops/payrail/bootstrap-db.sql >/dev/null 2>&1
done
sup="$(docker exec -e PGPASSWORD="$ADMIN_PW" "$PG" psql -U pgadmin -d postgres -Atc \
  "select rolsuper::text||rolcreatedb::text||rolcreaterole::text from pg_roles where rolname='payrail_app'")"
check "payrail_app has no superuser/createdb/createrole" [ "$sup" = "falsefalsefalse" ]
owner="$(docker exec -e PGPASSWORD="$ADMIN_PW" "$PG" psql -U pgadmin -d postgres -Atc \
  "select pg_get_userbyid(datdba) from pg_database where datname='payrail'")"
check "database payrail is owned by payrail_app" [ "$owner" = "payrail_app" ]

echo "Starting backend (digest-pinned, env contract of the Container Apps) ..."
docker run -d --name "$BE" --network "$NET" -p "127.0.0.1:${BE_PORT}:8080" \
  -e SPRING_PROFILES_ACTIVE=demo \
  -e SPRING_DATASOURCE_URL="jdbc:postgresql://${PG}:5432/payrail?sslmode=${PG_SSLMODE:-disable}" \
  -e PAYRAIL_DB_NAME=payrail -e PAYRAIL_DB_USER=payrail_app -e PAYRAIL_DB_PASSWORD="$APP_PW" \
  -e PAYRAIL_DEMO_CLIENT_ALPHA_PASSWORD="$ALPHA_PW" -e PAYRAIL_DEMO_CLIENT_BETA_PASSWORD="$BETA_PW" \
  -e PAYRAIL_DEMO_OPS_PASSWORD="$OPS_PW" \
  -e SPRINGDOC_API_DOCS_ENABLED=false -e SPRINGDOC_SWAGGER_UI_ENABLED=false \
  "$BACKEND_IMAGE" >/dev/null

BASE="http://127.0.0.1:${BE_PORT}"
for _ in $(seq 1 90); do status_is 200 "$BASE/actuator/health" && break; sleep 2; done
check "GET /actuator/health -> 200 (unauthenticated)" status_is 200 "$BASE/actuator/health"
check "health body reports UP (database reachable)" grep -q '"status":"UP"' <<<"$(curl -s "$BASE/actuator/health")"

# Spring only permits the exact path /actuator/health without a login: probes on the sub-paths would get 401.
for p in liveness readiness; do
  check "GET /actuator/health/$p -> 401: unusable as an unauthenticated probe path" status_is 401 "$BASE/actuator/health/$p"
done

n="$(psql_app "select count(*) from flyway_schema_history where success")"
check "Flyway applied $n migrations (13 expected) as payrail_app" [ "$n" -ge 13 ]

# Frontend: nginx template rendered with the internal backend address (envsubst gets a literal variable list).
# shellcheck disable=SC2016
BACKEND_URL="http://${BE}:8080" BACKEND_HOST="$BE" envsubst '${BACKEND_URL} ${BACKEND_HOST}' \
  <ops/payrail/frontend.nginx.conf.tpl >"$TMP/default.conf"
absent() { ! grep -q "$1" "$2"; }
check "old hard-coded backend host is gone from the rendered config" absent happystone "$TMP/default.conf"
docker run -d --name "$FE" --network "$NET" -p "127.0.0.1:${FE_PORT}:8080" \
  -v "$TMP_ABS/default.conf:/etc/nginx/conf.d/default.conf:ro" "$FRONTEND_IMAGE" >/dev/null
FB="http://127.0.0.1:${FE_PORT}"
for _ in $(seq 1 30); do status_is 200 "$FB/" && break; sleep 1; done
check "frontend / -> 200" status_is 200 "$FB/"
check "frontend SPA fallback -> 200" status_is 200 "$FB/some/spa/route"
check "frontend proxies /actuator/health -> 200" status_is 200 "$FB/actuator/health"
check "frontend proxies /api (unauthenticated -> 401 from the backend)" status_is 401 "$FB/api/client/me"
check "login through the frontend proxy as client.alpha -> 200" \
  status_is 200 -u "client.alpha@example.test:${ALPHA_PW}" "$FB/api/client/me"
check "wrong password -> 401" status_is 401 -u "client.alpha@example.test:wrong" "$FB/api/client/me"

# One transfer through the frontend proxy: session cookie + CSRF token + idempotency key.
A="client.alpha@example.test:${ALPHA_PW}"; JAR="$TMP/jar"
alpha_id="$(psql_app "select id from accounts where reference='DEMO-CLIENT-ALPHA'")"
beta_id="$(psql_app "select id from accounts where reference='DEMO-CLIENT-BETA'")"
csrf="$(curl -s -c "$JAR" -u "$A" "$FB/api/client/csrf" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')"
check "CSRF token obtained" [ -n "$csrf" ]
key="rehearsal-$(secret)"
post() {
  curl -s -b "$JAR" -u "$A" -H "X-CSRF-TOKEN: $csrf" -H "Idempotency-Key: $key" -H 'Content-Type: application/json' \
    -d "{\"senderAccountId\":\"$alpha_id\",\"receiverAccountId\":\"$beta_id\",\"amountMinor\":500}" \
    "$FB/api/client/transfers"
}
t1="$(post)"; t2="$(post)"
id1="$(sed -n 's/.*"transferId":"\([^"]*\)".*/\1/p' <<<"$t1")"
check "transfer of 500 minor units created through the proxy" [ -n "$id1" ]
check "replay with the same Idempotency-Key returns the same transfer" [ "$t1" = "$t2" ]
bal="$(curl -s -u "ops@example.test:${OPS_PW}" "$FB/api/ops/demo-funding/accounts" | tr -d '\n')"
check "alpha balance 99500 after one transfer" grep -q '"DEMO-CLIENT-ALPHA","balanceMinor":99500' <<<"$bal"
check "beta balance 25500 after one transfer" grep -q '"DEMO-CLIENT-BETA","balanceMinor":25500' <<<"$bal"

docker restart "$BE" >/dev/null
for _ in $(seq 1 90); do status_is 200 "$FB/actuator/health" && break; sleep 2; done
check "backend restarts cleanly on the existing schema (Flyway validate)" status_is 200 "$FB/actuator/health"
echo "ALL CHECKS PASSED"
