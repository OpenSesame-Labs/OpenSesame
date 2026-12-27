#!/usr/bin/env bash
# Exercise the launcher without a network listener, Rust build or developer keys.
set -euo pipefail
cd "$(dirname "$0")/../.."
fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
mkdir -p "$fixture/scripts/dev" "$fixture/bin"
cp scripts/dev/pages-dev.sh "$fixture/scripts/dev/"
cd "$fixture"
export PATH="$fixture/bin:$PATH"
export OPENSESAME_DEV_SECRET_DIR="$fixture/state"
export OPENSESAME_CONTROL_PLANE_PORT=18789
export VITE_BASE=/demo/
export OPENSESAME_MOCK_IDP_PORT=9190
unset OPENSESAME_TRUSTED_UPSTREAMS
unset OPENSESAME_ISSUER OPENSESAME_IDENTITY_API VITE_IDENTITY_API

cat > bin/cargo <<'STUB'
#!/bin/bash
if [[ "$1" == build ]]; then
  [[ "$CASE" != build-failure ]]
  exit
fi
echo "$OPENSESAME_ISSUER" > issuer
exec sleep 10
STUB
cat > bin/npm <<'STUB'
#!/bin/bash
echo "$*" >> launches
if [[ "$2" == start ]]; then echo "$OPENSESAME_TRUSTED_UPSTREAMS" > trusted; fi
if [[ "$2" == dev:web ]]; then
  echo "$VITE_IDENTITY_API" > identity
  exit 0
fi
if [[ "$CASE" == stopped && "$2" == start ]]; then exit 1; fi
exec sleep 10
STUB
cat > bin/curl <<'STUB'
#!/bin/bash
echo "$*" >> probes
if [[ "$*" == */v1/health/live ]]; then
  if [[ ! -e retry ]]; then
    touch retry
    echo '{"status":"other"}'
  else
    echo '{"status":"ok"}'
  fi
fi
STUB
cat > bin/openssl <<'STUB'
#!/bin/bash
echo fixture
STUB
chmod +x bin/*

if CASE=build-failure bash scripts/dev/pages-dev.sh 2>log; then exit 1; fi
grep -q 'cargo fetch' log
[[ ! -f launches ]]

for invalid in 0 65536 9092 bad; do
  if OPENSESAME_MOCK_IDP_PORT="$invalid" CASE=ready bash scripts/dev/pages-dev.sh 2>log; then exit 1; fi
  grep -q OPENSESAME_MOCK_IDP_PORT log
  [[ ! -f launches ]]
done

if CASE=stopped bash scripts/dev/pages-dev.sh 2>log; then exit 1; fi
grep -q 'Identity exited during startup' log
if grep -q 'dev:web' launches; then exit 1; fi

rm -f retry probes
CASE=ready bash scripts/dev/pages-dev.sh 2>log
grep -q 'http://localhost:5180/demo/' log
grep -qx 'http://127.0.0.1:18789' issuer
cmp issuer identity
[[ "$(grep -c '18789/v1/health/live' probes)" == 2 ]]
[[ "$(grep -c '909[1-4]/health' probes)" == 4 ]]
grep -qx 'run dev:web -w @opensesame/pages' launches
grep -qxF 'http://127.0.0.1:9190,http://localhost:9190' trusted
grep -qF 'http://127.0.0.1:9190/.well-known/openid-configuration' probes
OPENSESAME_TRUSTED_UPSTREAMS=http://localhost:9190 CASE=ready bash scripts/dev/pages-dev.sh 2>log
grep -qxF 'http://localhost:9190' trusted
