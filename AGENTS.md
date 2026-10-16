# sonar

Guidance for agents in this repo.

## What this is

sonar is a self-hosted, single-tenant observability app for my own projects (reviu, kinora). It aims to replace, in one lightweight app:

- **Logs**: container stdout collected by Vector on each VPS and pushed over Tailscale (private ingest).
- **Errors**: Sentry-compatible ingest, so apps keep using `@sentry/node`, `@sentry/vue`, `@sentry/hono` and `@sentry/vite-plugin` (public ingest).
- **Product analytics**: events and visitors, replacing Umami (public ingest).

Later: alerts and server metrics (Beszel replacement). Logs come first.

## Deployment model

Two VPS on a Tailscale network: an ops VPS (Dokploy, sonar) and an apps VPS. The UI and log ingest are reachable only on the tailnet; only the error and event ingest endpoints are exposed publicly, since browsers send them.

## Stack

pnpm workspace monorepo. Node 26, ESM-only, TypeScript strict, ESLint via `@antfu/eslint-config`.

- `packages/server`: Hono on `@hono/node-server`, pino logger, env parsed with zod (`src/lib/env.ts`). Built with tsdown.
- `packages/web`: Vue 3 + vue-router, Tailwind v4, shadcn-vue (new-york, neutral; add components with `pnpm dlx shadcn-vue@latest add <name>` from `packages/web`). Vite proxies `/api` to the server in dev.

Add a `shared` package only when server and web actually share code.

## Commands

Run from the repo root.

```bash
pnpm install
pnpm dev:server    # server on :3000 (tsx watch)
pnpm dev:web       # web on :5173
pnpm build
pnpm typecheck
pnpm lint          # lint:fix to autofix
```
