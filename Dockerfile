# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:24-alpine

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY tsconfig.json tsr.config.json vite.config.ts ./
COPY public/ ./public/
COPY src/ ./src/
RUN pnpm build

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
RUN apk add --no-cache ca-certificates su-exec
COPY --from=build /app/.output ./.output
RUN chmod -R a+rX /app/.output
COPY --chmod=0755 docker/entrypoint.sh /usr/local/bin/listarr-entrypoint

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    NITRO_HOST=0.0.0.0 \
    NITRO_PORT=8080 \
    DATA_DIR=/data \
    PUID=1000 \
    PGID=1000

EXPOSE 8080
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/bin/sh", "/usr/local/bin/listarr-entrypoint"]
CMD ["node", "/app/.output/server/index.mjs"]
