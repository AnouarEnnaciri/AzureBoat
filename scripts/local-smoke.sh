#!/usr/bin/env bash
# Build the smoke image, run it locally, and assert its behaviour.
# Needs: docker, curl. Safe: touches only a local container named azureboat-smoke-local.
set -euo pipefail

IMAGE="azureboat-smoke:local"
NAME="azureboat-smoke-local"
HOST_PORT="${HOST_PORT:-18000}"
BASE="http://127.0.0.1:${HOST_PORT}"

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

cd "$(dirname "$0")/.."

status() { curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$BASE$1" || true; }
assert_status() {
  local path="$1" want="$2" got
  got="$(status "$path")"
  if [ "$got" = "$want" ]; then echo "PASS  GET $path -> $got"; else echo "FAIL  GET $path -> $got (wanted $want)"; exit 1; fi
}

echo "Building image..."
docker build -q -t "$IMAGE" app >/dev/null
cleanup

echo "Starting container on ${BASE} ..."
docker run -d --name "$NAME" \
  -e APP_ENV=local -e GIT_SHA=local-smoke \
  -p "127.0.0.1:${HOST_PORT}:8000" "$IMAGE" >/dev/null

# Wait (bounded) for startup instead of sleeping blindly.
for _ in $(seq 1 30); do
  [ "$(status /healthz)" = "200" ] && break
  sleep 1
done

assert_status /healthz 200
assert_status /readyz 200
assert_status /version 200
assert_status /does-not-exist 404

if grep -q '"app_env":"local"' <<<"$(curl -s --max-time 3 "$BASE/version")"; then
  echo "PASS  /version reports app_env=local"
else
  echo "FAIL  /version did not report app_env=local"; exit 1
fi

configured_user="$(docker inspect --format '{{.Config.User}}' "$NAME")"
running_uid="$(docker exec "$NAME" id -u)"
if [ "$running_uid" != "0" ] && [ "$configured_user" = "10001:10001" ]; then
  echo "PASS  runs as non-root (configured ${configured_user}, uid ${running_uid})"
else
  echo "FAIL  not non-root (configured '${configured_user}', uid ${running_uid})"; exit 1
fi

echo "ALL CHECKS PASSED"
