#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO_ROOT"

# Build before the readiness deadline. A clean Rust build can take several
# minutes, and a missing crate should fail before any services start.
for tool in cargo curl openssl npm; do
  if ! command -v "$tool" >/dev/null; then
    echo "Pages with backends requires $tool. See docs/getting-started/README.md or run npm run dev:pwa for just the app." >&2
    exit 1
  fi
done
if ! cargo build --offline -p opensesame-cli --bin opensesame; then
  echo "Host build failed. If offline crates are missing, run cargo fetch and retry." >&2
  exit 1
fi

export OPENSESAME_ENV="${OPENSESAME_ENV:-development}"
export OPENSESAME_ALLOW_DEV_DEFAULTS="${OPENSESAME_ALLOW_DEV_DEFAULTS:-1}"
# Prefer :18787/:18788 so a foreign process on the classic :8787/:8788 ports
# cannot silently steal Authority / Connections auth (common on shared hosts).
export OPENSESAME_LISTEN="${OPENSESAME_LISTEN:-127.0.0.1:18787}"
export OPENSESAME_PUBLIC_URL="${OPENSESAME_PUBLIC_URL:-http://127.0.0.1:18787}"
export VITE_HOST_API="${VITE_HOST_API:-$OPENSESAME_PUBLIC_URL}"
export OPENSESAME_RESOURCE="${OPENSESAME_RESOURCE:-$OPENSESAME_PUBLIC_URL}"
export OPENSESAME_CONTROL_PLANE_PORT="${OPENSESAME_CONTROL_PLANE_PORT:-18788}"
IDENTITY_URL="${OPENSESAME_IDENTITY_API:-http://127.0.0.1:${OPENSESAME_CONTROL_PLANE_PORT}}"
export OPENSESAME_ISSUER="${OPENSESAME_ISSUER:-$IDENTITY_URL}"
export OPENSESAME_CORS_ORIGINS="${OPENSESAME_CORS_ORIGINS:-http://127.0.0.1:5180,http://localhost:5180}"
# Every ceremony link the Identity API prints opens on this Vite server
# (ADR 0140 §4): the /i/<ref> launcher and a claim's verificationUri.
export OPENSESAME_CLIENT_APP_URL="${OPENSESAME_CLIENT_APP_URL:-http://localhost:5180${VITE_BASE:-/OpenSesame/}}"
export OPENSESAME_DEV_BOOTSTRAP="${OPENSESAME_DEV_BOOTSTRAP:-false}"
# Persist local keys across restarts without committing or printing them.
umask 077
dev_secret_dir="${OPENSESAME_DEV_SECRET_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/opensesame/development}"
mkdir -p "$dev_secret_dir"
chmod 700 "$dev_secret_dir"
for secret_name in OPENSESAME_OPERATOR_TOKEN OPENSESAME_CLAIM_PEPPER OPENSESAME_CONNECTION_KEY OPENSESAME_RECEIPT_SIGNING_KEY; do
  if [[ -z "${!secret_name:-}" ]]; then
    secret_path="$dev_secret_dir/$secret_name"
    if [[ ! -e "$secret_path" ]]; then
      # noclobber preserves a concurrent launcher's already-created key.
      (set -o noclobber; openssl rand -base64 32 > "$secret_path") || exit 1
    fi
    [[ -f "$secret_path" && ! -L "$secret_path" && -O "$secret_path" ]] || exit 1
    chmod 600 "$secret_path"
    export "$secret_name=$(<"$secret_path")"
  fi
done
mkdir -p .tools/run
export OPENSESAME_DB="${OPENSESAME_DB:-sqlite://$REPO_ROOT/.tools/run/opensesame.db?mode=rwc}"
# Optional: seal GitHub history without an OAuth App (Settings PAT form also works).
# export GITHUB_TOKEN=ghp_…
# OAuth App path (Authorize button): OPENSESAME_PROVIDER_GITHUB_CLIENT_ID / _CLIENT_SECRET
#
# Social sign-in (dev): four branded providers, each backed by its own local
# mock IdP instance, so every button completes a real leg against the seeded
# account. shoo.dev is the production broker and stays out of the dev catalog —
# the Google button here is the first-party `google` registry entry.
# Production gets these from OPENSESAME_PROVIDERS + real OAuth client
# credentials instead, e.g.
#   export OPENSESAME_PROVIDERS=google,github
#   export OPENSESAME_PROVIDER_GOOGLE_CLIENT_ID=…  (+ _CLIENT_SECRET)
export OPENSESAME_MOCK_IDP_PORT="${OPENSESAME_MOCK_IDP_PORT:-9090}"
MOCK_IDP_URL="http://127.0.0.1:${OPENSESAME_MOCK_IDP_PORT}"
if [[ ! "$OPENSESAME_MOCK_IDP_PORT" =~ ^[1-9][0-9]{0,4}$ ]] || (( OPENSESAME_MOCK_IDP_PORT > 65535 )); then
  echo "Set OPENSESAME_MOCK_IDP_PORT to a port from 1 to 65535." >&2
  exit 1
fi
if (( OPENSESAME_MOCK_IDP_PORT >= 9091 && OPENSESAME_MOCK_IDP_PORT <= 9094 )); then
  echo "Ports 9091 to 9094 run the social providers. Choose another OPENSESAME_MOCK_IDP_PORT." >&2
  exit 1
fi
export OPENSESAME_TRUSTED_UPSTREAMS="${OPENSESAME_TRUSTED_UPSTREAMS:-$MOCK_IDP_URL,http://localhost:${OPENSESAME_MOCK_IDP_PORT}}"
export OPENSESAME_PROVIDERS="${OPENSESAME_PROVIDERS:-google,github,apple,microsoft}"
export OPENSESAME_PROVIDER_GOOGLE_ISSUER="${OPENSESAME_PROVIDER_GOOGLE_ISSUER:-http://127.0.0.1:9091}"
export OPENSESAME_PROVIDER_GITHUB_ISSUER="${OPENSESAME_PROVIDER_GITHUB_ISSUER:-http://127.0.0.1:9092}"
export OPENSESAME_PROVIDER_GITHUB_AUTHORIZE_URL="${OPENSESAME_PROVIDER_GITHUB_AUTHORIZE_URL:-http://127.0.0.1:9092/login/oauth/authorize}"
export OPENSESAME_PROVIDER_GITHUB_TOKEN_URL="${OPENSESAME_PROVIDER_GITHUB_TOKEN_URL:-http://127.0.0.1:9092/login/oauth/access_token}"
export OPENSESAME_PROVIDER_GITHUB_USERINFO_URL="${OPENSESAME_PROVIDER_GITHUB_USERINFO_URL:-http://127.0.0.1:9092/api/user}"
export OPENSESAME_PROVIDER_GITHUB_EMAILS_URL="${OPENSESAME_PROVIDER_GITHUB_EMAILS_URL:-http://127.0.0.1:9092/api/user/emails}"
export OPENSESAME_PROVIDER_GITHUB_CLIENT_ID="${OPENSESAME_PROVIDER_GITHUB_CLIENT_ID:-mock-oauth2-app}"
export OPENSESAME_PROVIDER_GITHUB_CLIENT_SECRET="${OPENSESAME_PROVIDER_GITHUB_CLIENT_SECRET:-mock-oauth2-dev-secret}"
export OPENSESAME_PROVIDER_APPLE_ISSUER="${OPENSESAME_PROVIDER_APPLE_ISSUER:-http://127.0.0.1:9093}"
export OPENSESAME_PROVIDER_MICROSOFT_ISSUER="${OPENSESAME_PROVIDER_MICROSOFT_ISSUER:-http://127.0.0.1:9094}"
# Brokered sign-in runs as origin-profile public clients (ADR 0050) — without
# this the hosted page refuses every social button with invalid_client.
export OPENSESAME_ORIGIN_CLIENTS_ENABLED="${OPENSESAME_ORIGIN_CLIENTS_ENABLED:-true}"
export VITE_IDENTITY_API="${VITE_IDENTITY_API:-$IDENTITY_URL}"

cargo run --offline -p opensesame-cli -- host run --listen "$OPENSESAME_LISTEN" &
HOST_PID=$!
OPENSESAME_PUBLIC_URL="$IDENTITY_URL" \
OPENSESAME_ISSUER="$IDENTITY_URL" \
OPENSESAME_HOST_API="$VITE_HOST_API" \
OPENSESAME_CONTROL_PLANE_PORT="$OPENSESAME_CONTROL_PLANE_PORT" \
OPENSESAME_CORS_ORIGINS="$OPENSESAME_CORS_ORIGINS" \
OPENSESAME_CLIENT_APP_URL="$OPENSESAME_CLIENT_APP_URL" \
npm run start -w @opensesame/control-plane &
IDENTITY_PID=$!
npm run dev -w @opensesame/mock-upstream-idp &
MOCK_IDP_PID=$!
# One mock instance per demo social provider (issuers above). The GitHub leg is
# OAuth2-shaped, so its instance shares the client the registry is configured
# with; the OIDC ones need nothing but their port.
SOCIAL_IDP_PIDS=()
OPENSESAME_MOCK_IDP_PORT=9091 npm run dev -w @opensesame/mock-upstream-idp &
SOCIAL_IDP_PIDS+=($!)
OPENSESAME_MOCK_IDP_PORT=9092 \
OPENSESAME_MOCK_IDP_OAUTH2_CLIENT_ID="$OPENSESAME_PROVIDER_GITHUB_CLIENT_ID" \
OPENSESAME_MOCK_IDP_OAUTH2_CLIENT_SECRET="$OPENSESAME_PROVIDER_GITHUB_CLIENT_SECRET" \
  npm run dev -w @opensesame/mock-upstream-idp &
SOCIAL_IDP_PIDS+=($!)
OPENSESAME_MOCK_IDP_PORT=9093 npm run dev -w @opensesame/mock-upstream-idp &
SOCIAL_IDP_PIDS+=($!)
OPENSESAME_MOCK_IDP_PORT=9094 npm run dev -w @opensesame/mock-upstream-idp &
SOCIAL_IDP_PIDS+=($!)
trap 'kill "$HOST_PID" "$IDENTITY_PID" "$MOCK_IDP_PID" "${SOCIAL_IDP_PIDS[@]}" 2>/dev/null || true' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

wait_for() {
  local service="$1" pid="$2" url="$3" body=""
  local deadline=$((SECONDS + 60))
  while (( SECONDS < deadline )); do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "$service exited during startup. Check its output above and make sure its port is free." >&2
      return 1
    fi
    # The Identity endpoint must answer with OpenSesame's status, even if
    # another service on the same port happens to return HTTP 200.
    if body="$(curl --fail --silent --max-time 2 "$url")"; then
      if [[ "$service" != Identity || "$body" == *'"status":"ok"'* || "$body" == *'"status": "ok"'* ]]; then
        return 0
      fi
    fi
    sleep 0.1
  done
  echo "$service did not become ready within 60 seconds. Check its log and port in docs/getting-started/README.md." >&2
  return 1
}

wait_for Host "$HOST_PID" "$VITE_HOST_API/health/live"
wait_for Identity "$IDENTITY_PID" "$IDENTITY_URL/v1/health/live"
wait_for "Mock IdP" "$MOCK_IDP_PID" "$MOCK_IDP_URL/.well-known/openid-configuration"
for index in "${!SOCIAL_IDP_PIDS[@]}"; do
  port=$((9091 + index))
  wait_for "Mock IdP on $port" "${SOCIAL_IDP_PIDS[index]}" "http://127.0.0.1:${port}/health"
done

# WebAuthn rejects IP origins (`127.0.0.1`) with "This is an invalid domain."
# Prefer http://localhost:5180 for passkey enroll/unlock (CORS allows both).
echo "Pages UI: http://localhost:5180${VITE_BASE:-/OpenSesame/}  (use localhost, not 127.0.0.1, for passkeys)" >&2
echo "Mock IdP (guest claim): $MOCK_IDP_URL" >&2

npm run dev:web -w @opensesame/pages "$@"
