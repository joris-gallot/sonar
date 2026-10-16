# One image: the server runs its TypeScript sources directly and serves the built web app.
# Build from the repo root: docker build -t sonar .
FROM node:26.12.0-alpine AS builder
RUN npm i -g corepack@latest && corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @sonar/web build
# Self-contained server package with production node_modules -> /prod.
RUN pnpm deploy --filter=@sonar/server --prod /prod

FROM node:26.12.0-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3100
ENV WEB_DIST_DIR=/app/web
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 sonar
COPY --from=builder --chown=sonar:nodejs /prod /app
COPY --from=builder --chown=sonar:nodejs /repo/packages/web/dist /app/web
USER sonar
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3100/health || exit 1
# Migrations run on every start; they are a no-op when the schema is current.
CMD ["sh", "-c", "node scripts/migrate.ts latest && exec node src/index.ts"]
