# The build output is plain JS, so the builder always runs on the host's native
# platform and multi-arch images only differ in the runner's base layer.
FROM --platform=$BUILDPLATFORM node:22-alpine AS builder

RUN npm install -g pnpm@11.14.0

WORKDIR /app

# A release changes package.json's version without changing dependencies.
# Keep the download layer reusable, then validate the real manifest offline.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY package.json ./
RUN pnpm install --offline --frozen-lockfile

COPY . .

# Node's default heap scales with host RAM; the Vite build needs ~4 GB
RUN NODE_OPTIONS=--max-old-space-size=4096 pnpm build

FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0

# Keep app layers independent of the target architecture's base image so
# publishing can reuse the smoke build without unpacking the builder's dependencies.
COPY --link --from=builder /app/.output ./.output
COPY --link --from=builder /app/drizzle ./drizzle
# Preview mode loads PGlite and its wasm from node_modules at runtime
# (src/db/preview.ts). It has no dependencies of its own.
COPY --link --from=builder /app/node_modules/@electric-sql/pglite ./node_modules/@electric-sql/pglite
# The MCP PNG export loads resvg and wawoff2 from node_modules at runtime
# (src/features/mcp/export/png.ts). Neither needs its dependencies there.
COPY --link --from=builder /app/node_modules/@resvg/resvg-wasm ./node_modules/@resvg/resvg-wasm
COPY --link --from=builder /app/node_modules/wawoff2 ./node_modules/wawoff2

# The app runs plain node. npm, npx and corepack only bring their own CVEs.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

USER node

EXPOSE 3000

# /api/health answers 200 only when the app is serving and Postgres is reachable
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO /dev/null "http://127.0.0.1:${PORT}/api/health" || exit 1

CMD ["node", ".output/server/index.mjs"]
