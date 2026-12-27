# Static Pages PWA plus scripts/release/pages-pwa-serve.mjs.
# Context is the repository root:
#   docker build -f ops/containers/web-pwa/Dockerfile -t web-pwa:local .
# Default target (amd64 matrix): build on BUILDPLATFORM, runtime follows
# TARGETPLATFORM. npm ci, the Pages build, and prepare-pages-release.mjs
# stay in the build stage only.
#   docker buildx build --platform linux/amd64 \
#     -f ops/containers/web-pwa/Dockerfile --target runtime -t web-pwa:local .
# Arm64 fast path (--target runtime-from-prebuilt): pull PREBUILT_IMAGE as
# linux/amd64 and copy /opt/opensesame-web-pwa into the same node runtime.
#   docker buildx build --platform linux/arm64 --target runtime-from-prebuilt \
#     --build-arg PREBUILT_IMAGE=<published web-pwa image> \
#     -f ops/containers/web-pwa/Dockerfile -t web-pwa:local .
ARG PREBUILT_IMAGE=scratch
FROM --platform=$BUILDPLATFORM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS manifests
WORKDIR /src
# Project only install inputs so source edits leave the dependency layer reusable.
RUN --mount=type=bind,target=/run/context \
  cd /run/context \
  && cp -a package.json package-lock.json patches /src/ \
  && if [ -f .npmrc ]; then cp .npmrc /src/; fi \
  && find apps packages examples tests tools -type f -name package.json -exec cp --parents -t /src/ {} +

FROM --platform=$BUILDPLATFORM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git python3 make g++ zlib1g-dev \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY --from=manifests /src ./
RUN --mount=type=cache,target=/root/.npm \
  npm ci --ignore-scripts
# Copy the complete context and create workspace bin links in the same layer.
RUN --mount=type=bind,target=/run/context \
  cp -a --no-preserve=ownership /run/context/. /src/ \
  && npm rebuild --workspaces --ignore-scripts --offline
ARG VERSION=0.0.0-local
ENV VERSION=${VERSION} \
  NODE_OPTIONS=--max-old-space-size=4096
RUN npm run build -w @opensesame/pages \
  && node scripts/release/prepare-pages-release.mjs
FROM --platform=linux/amd64 ${PREBUILT_IMAGE} AS prebuilt
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS runtime-from-prebuilt
# The pinned base can predate Alpine security fixes; take them from the
# release's own repository (docs/security/alert-triage.md, source images).
RUN apk upgrade --no-cache \
  && adduser -D -u 10001 app
WORKDIR /opt/opensesame-web-pwa
COPY --from=prebuilt --chown=10001:10001 /opt/opensesame-web-pwa/ ./
ARG VERSION=0.0.0-local
LABEL org.opencontainers.image.source="https://github.com/OpenSesame-Labs/OpenSesame" \
  org.opencontainers.image.version="${VERSION}" \
  org.opencontainers.image.licenses="MIT" \
  org.opencontainers.image.title="web-pwa" \
  dev.opensesame.env.documentation="https://github.com/OpenSesame-Labs/OpenSesame/blob/main/docs/operators/ghcr-images.md"
ENV HOST=0.0.0.0 \
  PORT=5180
USER 10001
EXPOSE 5180
ENTRYPOINT ["node", "bin/serve.mjs"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:5180/').then((response)=>process.exit(response.status===200?0:1)).catch(()=>process.exit(1))"]
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS runtime
# The pinned base can predate Alpine security fixes; take them from the
# release's own repository (docs/security/alert-triage.md, source images).
RUN apk upgrade --no-cache \
  && adduser -D -u 10001 app
WORKDIR /opt/opensesame-web-pwa
COPY --from=build --chown=10001:10001 /src/apps/pages/release/ ./
ARG VERSION=0.0.0-local
LABEL org.opencontainers.image.source="https://github.com/OpenSesame-Labs/OpenSesame" \
  org.opencontainers.image.version="${VERSION}" \
  org.opencontainers.image.licenses="MIT" \
  org.opencontainers.image.title="web-pwa" \
  dev.opensesame.env.documentation="https://github.com/OpenSesame-Labs/OpenSesame/blob/main/docs/operators/ghcr-images.md"
ENV HOST=0.0.0.0 \
  PORT=5180
USER 10001
EXPOSE 5180
ENTRYPOINT ["node", "bin/serve.mjs"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:5180/').then((response)=>process.exit(response.status===200?0:1)).catch(()=>process.exit(1))"]