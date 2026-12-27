# Client CLI (@opensesame/cli release layout).
# Context is the repository root:
#   docker build -f ops/containers/cli/Dockerfile -t cli:local .
# CI publishes linux/amd64. arm64: docker buildx build --platform linux/amd64,linux/arm64
# The native host binary is ghcr.io/opensesame-labs/opensesame, not this image.
FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS manifests
WORKDIR /src
# Project only install inputs so source edits leave the dependency layer reusable.
RUN --mount=type=bind,target=/run/context \
  cd /run/context \
  && cp -a package.json package-lock.json patches /src/ \
  && if [ -f .npmrc ]; then cp .npmrc /src/; fi \
  && find apps packages examples tests tools -type f -name package.json -exec cp --parents -t /src/ {} +

FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY --from=manifests /src ./
RUN --mount=type=cache,target=/root/.npm \
  npm ci --ignore-scripts
RUN --mount=type=bind,target=/run/context \
  cp -a --no-preserve=ownership /run/context/. /src/ \
  && npm rebuild --workspaces --ignore-scripts --offline
ARG VERSION=0.0.0-local
ENV CLI_RELEASE_PACK=1 \
  VERSION=${VERSION}
RUN npm run build -w @opensesame/cli \
  && node scripts/release/prepare-cli-release.mjs
# Alpine runtime: no Debian dpkg/status for OSV container scans.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
# The pinned base can predate Alpine security fixes; take them from the
# release's own repository (docs/security/alert-triage.md, source images).
RUN apk upgrade --no-cache \
  && adduser -D -u 10001 app
WORKDIR /opt/opensesame-cli
COPY --from=build /src/packages/cli/release/package.json ./package.json
# Committed shrinkwrap for the release manifest from prepare-cli-release.mjs.
# package-lock.json is gitignored; agent-browser's install script downloads a browser.
COPY ops/containers/cli/npm-shrinkwrap.json ./npm-shrinkwrap.json
RUN --mount=type=cache,target=/root/.npm \
  npm ci --omit=dev --ignore-scripts \
  && find node_modules -name '.package-lock.json' -delete \
  && rm -rf node_modules/@typescript node_modules/typescript \
  && chown -R app:app /opt/opensesame-cli
COPY --from=build --chown=10001:10001 /src/packages/cli/release/ ./
ARG VERSION=0.0.0-local
LABEL org.opencontainers.image.source="https://github.com/OpenSesame-Labs/OpenSesame" \
  org.opencontainers.image.version="${VERSION}" \
  org.opencontainers.image.licenses="MIT" \
  org.opencontainers.image.title="cli" \
  dev.opensesame.env.documentation="https://github.com/OpenSesame-Labs/OpenSesame/blob/main/docs/operators/ghcr-images.md"
USER 10001
ENTRYPOINT ["node", "dist/bin.js"]