# The desk and the runner, from one build (RELE-59). Two targets:
#   desk    relevo-desk: the HTTP desk and the web, with git, no Docker client
#   runner  relevo-runner: the same files plus the Docker client
# Every base image is pinned by digest. The build reads an optional
# secret `ca` (a PEM bundle) for a build behind a TLS-inspecting proxy.

FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /srv/relevo

FROM base AS build
COPY package.json package-lock.json ./
COPY web/package.json web/package-lock.json web/
RUN --mount=type=secret,id=ca,required=false \
  if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi \
  && npm ci --ignore-scripts --no-audit --no-fund \
  && npm --prefix web ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build && npm --prefix web run build
RUN --mount=type=secret,id=ca,required=false \
  if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi \
  && npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM base AS desk
ENV NODE_ENV=production
COPY --from=build /srv/relevo/package.json /srv/relevo/JOIN.md /srv/relevo/desk.config.json ./
COPY --from=build /srv/relevo/node_modules node_modules
COPY --from=build /srv/relevo/dist dist
COPY --from=build /srv/relevo/web/dist web/dist
COPY --from=build /srv/relevo/scripts/desk-token.mjs scripts/
COPY deploy/entrypoint.sh /usr/local/bin/relevo-entrypoint
ENTRYPOINT ["tini", "--", "relevo-entrypoint"]
CMD ["node", "dist/http/main.js"]

FROM desk AS runner
COPY --from=docker:27.5.1-cli@sha256:851f91d241214e7c6db86513b270d58776379aacc5eb9c4a87e5b47115e3065c \
  /usr/local/bin/docker /usr/local/bin/docker
CMD ["node", "dist/runner-service/main.js"]
