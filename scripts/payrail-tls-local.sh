#!/usr/bin/env bash
# Local proof that the PayRail backend verifies the database certificate. A PostgreSQL with a private CA is reached
# with the URL form the Container Apps use for a public-CA database:
#   sslmode=verify-full&sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory
# (the driver's own verify-full reads ~/.postgresql/root.crt and ignores the JVM trust store, which is where public
# CAs such as ISRG live). Cases: (a) right host name, CA in the JVM trust store: accepted; (b) host name missing from
# the certificate: refused; (c) CA not in the trust store: refused.
# Needs docker and openssl. Touches only containers, a network and a volume named azureboat-tls-*. No Azure access.
# Real Neon certificate acceptance is not covered here: the JRE in the backend image trusts ISRG Root X1, the root of
# the Let's Encrypt chain Neon presents (checked separately, see docs).
set -euo pipefail
# Git Bash on Windows would rewrite arguments such as -subj /CN=...; harmless elsewhere.
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."

BACKEND_IMAGE="${BACKEND_IMAGE:-ghcr.io/anouarennaciri/payrail-backend@sha256:4ce6b8a0dacda345ab4698ed138973b8cd59e6332ce14b8732f0f025f61d5093}"
NET="azureboat-tls-net"; PG="azureboat-tls-pg"; VOL="azureboat-tls-certs"; BE="azureboat-tls-backend"
HOST_OK="db.demo.test"
mkdir -p scratch
TMP="$(mktemp -d -p scratch)"
PW="$(openssl rand -hex 16)"

remove_all() {
  docker rm -f "$BE" "$PG" "$PG-seed" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  docker volume rm "$VOL" >/dev/null 2>&1 || true
}
cleanup() { remove_all; rm -rf "$TMP"; }
trap cleanup EXIT
remove_all

pass() { echo "PASS  $*"; }
fail() { echo "FAIL  $*"; exit 1; }

# Private CA and a server certificate for HOST_OK only.
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$TMP/ca.key" -out "$TMP/ca.crt" -days 2 \
  -subj "/CN=azureboat-test-ca" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -keyout "$TMP/server.key" -out "$TMP/server.csr" -subj "/CN=${HOST_OK}" 2>/dev/null
printf 'subjectAltName=DNS:%s\n' "$HOST_OK" >"$TMP/san.ext"
openssl x509 -req -in "$TMP/server.csr" -CA "$TMP/ca.crt" -CAkey "$TMP/ca.key" -CAcreateserial \
  -out "$TMP/server.crt" -days 2 -extfile "$TMP/san.ext" 2>/dev/null

docker network create "$NET" >/dev/null
docker volume create "$VOL" >/dev/null
# Copy the files into the volume with the owner and mode PostgreSQL requires (no bind mounts: Windows-safe).
docker create --name "$PG-seed" -v "$VOL:/certs" postgres:17 true >/dev/null
for f in ca.crt server.crt server.key; do docker cp "$TMP/$f" "$PG-seed:/certs/$f"; done
docker rm "$PG-seed" >/dev/null
docker run --rm -v "$VOL:/certs" --entrypoint sh postgres:17 -c \
  'chown 999:999 /certs/* && chmod 600 /certs/server.key && chmod 644 /certs/ca.crt /certs/server.crt'

# JVM trust store holding only the test CA (what the JRE default store provides for public CAs).
docker run --rm -u 0 -v "$VOL:/certs" --entrypoint keytool "$BACKEND_IMAGE" -importcert -noprompt -alias test-ca \
  -file /certs/ca.crt -keystore /certs/ts.p12 -storetype PKCS12 -storepass changeit >/dev/null 2>&1 ||
  fail "could not build the trust store"
docker run --rm -u 0 -v "$VOL:/certs" --entrypoint chmod "$BACKEND_IMAGE" 644 /certs/ts.p12

docker run -d --name "$PG" --network "$NET" --network-alias "$HOST_OK" --network-alias "other.demo.test" \
  -v "$VOL:/certs:ro" -e POSTGRES_USER=app -e POSTGRES_PASSWORD="$PW" -e POSTGRES_DB=payrail postgres:17 \
  -c ssl=on -c ssl_cert_file=/certs/server.crt -c ssl_key_file=/certs/server.key >/dev/null
for _ in $(seq 1 40); do docker exec "$PG" pg_isready -h 127.0.0.1 -U app -q && break; sleep 1; done

# run_backend JDBC_HOST JAVA_TOOL_OPTIONS: start the backend; prints ACCEPTED when it reached the database
# (Flyway and the pool run before Tomcat listens) and REFUSED when it exits or never listens.
run_backend() {
  local host="$1" jopts="$2" verdict="REFUSED" running
  local url="jdbc:postgresql://${host}:5432/payrail?sslmode=verify-full&sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory"
  docker rm -f "$BE" >/dev/null 2>&1 || true
  docker run -d --name "$BE" --network "$NET" -v "$VOL:/certs:ro" \
    -e SPRING_PROFILES_ACTIVE=demo -e "JAVA_TOOL_OPTIONS=${jopts}" -e "SPRING_DATASOURCE_URL=${url}" \
    -e PAYRAIL_DB_NAME=payrail -e PAYRAIL_DB_USER=app -e PAYRAIL_DB_PASSWORD="$PW" \
    -e PAYRAIL_DEMO_CLIENT_ALPHA_PASSWORD=x1 -e PAYRAIL_DEMO_CLIENT_BETA_PASSWORD=x2 -e PAYRAIL_DEMO_OPS_PASSWORD=x3 \
    "$BACKEND_IMAGE" >/dev/null
  for _ in $(seq 1 60); do
    running="$(docker inspect -f '{{.State.Running}}' "$BE")"
    [ "$running" = true ] || break
    if docker exec "$BE" bash -c 'exec 3<>/dev/tcp/127.0.0.1/8080' 2>/dev/null; then verdict="ACCEPTED"; break; fi
    sleep 2
  done
  echo "$verdict"
}
reason() {
  docker logs "$BE" 2>&1 |
    grep -oiE "PKIX path building failed|No subject alternative DNS name|unable to find valid certification path|not verified|[Hh]ostname [^\"]{0,60}" |
    sort -u | head -2 | tr '\n' ';'
}

TRUST="-Djavax.net.ssl.trustStore=/certs/ts.p12 -Djavax.net.ssl.trustStorePassword=changeit"

v="$(run_backend "$HOST_OK" "$TRUST")"
if [ "$v" = ACCEPTED ]; then pass "verify-full, right host name, CA trusted: connection accepted"
else fail "right host name with a trusted CA was ${v}"; fi

v="$(run_backend "other.demo.test" "$TRUST")"
if [ "$v" = REFUSED ]; then pass "verify-full, host name missing from the certificate: refused ($(reason))"
else fail "wrong host name was ${v}"; fi

v="$(run_backend "$HOST_OK" "")"
if [ "$v" = REFUSED ]; then pass "verify-full, CA not trusted: refused ($(reason))"
else fail "untrusted CA was ${v}"; fi
echo "ALL CHECKS PASSED"
