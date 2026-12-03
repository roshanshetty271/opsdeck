# OpsDeck in one image: the API, the built web app, the carrier portal site and a headless
# Chromium for the Portal agent. `docker compose up` runs it with Postgres and Mailpit.

FROM oven/bun:1.3.14 AS base
WORKDIR /app

# Only the workspace manifests and the lockfile, so `bun install` is cached until they change.
FROM base AS manifests
COPY . /src
RUN cd /src && mkdir /out && cp bun.lock /out/ \
  && find . -name package.json -not -path "*/node_modules/*" -exec cp --parents {} /out \;

# Build the web app (needs dev dependencies such as Vite).
FROM base AS build
COPY --from=manifests /out ./
RUN bun install --frozen-lockfile
COPY . .
RUN cd apps/web && bun run build

FROM base AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    PORTAL_PORT=4100 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=manifests /out ./
RUN bun install --frozen-lockfile --production
# Chromium (headless shell) and its system libraries, for the Portal agent's browser.
RUN cd packages/mcp-servers/portal \
  && bunx playwright install --with-deps --only-shell chromium \
  && rm -rf /var/lib/apt/lists/*
COPY . .
COPY --from=build /app/apps/web/dist apps/web/dist
RUN mkdir -p apps/api/data/screens && chown -R bun:bun apps/api/data
USER bun
EXPOSE 3000 4100
HEALTHCHECK --interval=5s --timeout=3s --start-period=20s --retries=12 \
  CMD bun -e "fetch('http://localhost:3000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["bun", "apps/api/src/index.ts"]
