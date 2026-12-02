# syntax=docker/dockerfile:1
# Neon Sequencer - production image for Bunny Magic Containers (linux/amd64 only).
# Build:  docker build --platform linux/amd64 -t neon-sequencer .

FROM node:26.5.0-bookworm-slim AS base
# Install the pinned pnpm straight from the npm registry tarball, verified against its published
# SHA-512. (Node 25+ no longer bundles corepack, and `npm install -g` fails in these images.)
ARG PNPM_VERSION=11.29.0
ARG PNPM_INTEGRITY=sha512-2RP5s3zV/meABS6Al3Ttq7e9z2mm5tm4/Ts4vAUvqKfYkbbCAaOPtQSgf/zi5ejCYu9U+49X22LyLTU6MLyKlg==
RUN node -e "\
const crypto = require('node:crypto'), fs = require('node:fs');\
fetch('https://registry.npmjs.org/pnpm/-/pnpm-' + process.env.PNPM_VERSION + '.tgz').then(r => r.arrayBuffer()).then(b => {\
  const buf = Buffer.from(b);\
  const got = 'sha512-' + crypto.createHash('sha512').update(buf).digest('base64');\
  if (got !== process.env.PNPM_INTEGRITY) { console.error('pnpm integrity mismatch'); process.exit(1); }\
  fs.writeFileSync('/tmp/pnpm.tgz', buf);\
});" \
 && mkdir -p /opt/pnpm && tar -xzf /tmp/pnpm.tgz -C /opt/pnpm --strip-components=1 && rm /tmp/pnpm.tgz \
 && printf '#!/bin/sh\nexec node /opt/pnpm/bin/pnpm.cjs "$@"\n' > /usr/local/bin/pnpm && chmod +x /usr/local/bin/pnpm \
 && pnpm -v
WORKDIR /app

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm prune --prod

FROM node:26.5.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    # sample uploads go up in batches of ~20 files
    BODY_SIZE_LIMIT=200M \
    # Bunny's CDN passes the visitor's protocol here (it does not send X-Forwarded-Host,
    # so set ORIGIN to the public URL when deploying)
    PROTOCOL_HEADER=x-forwarded-proto \
    ADDRESS_HEADER=x-real-ip \
    # give in-flight requests time to finish within Bunny's 30s shutdown grace period
    SHUTDOWN_TIMEOUT=25 \
    # samples live on the Magic Containers persistent volume mounted at /samples
    STORAGE_DRIVER=local \
    STORAGE_DIR=/samples
RUN mkdir -p /samples && chown node:node /samples
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/build ./build
# Starts as root only to hand a root-owned volume at /samples to the node user, then drops
# privileges (see scripts/docker-entrypoint.sh). If /samples still isn't writable, /healthz says so.
COPY --chmod=755 scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
EXPOSE 3000
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "build"]
