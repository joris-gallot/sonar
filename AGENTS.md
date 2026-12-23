# sonar

Guidance for agents in this repo.

## What this is

Self-hosted, single-tenant observability for my own apps (reviu, kinora...). One lightweight app that replaces:

- **Logs**: container stdout shipped by Vector from each VPS over Tailscale.
- **Errors**: Sentry's ingest protocol, so apps keep their Sentry SDKs and bundler plugins with a sonar DSN.
- **Traffic**: an Umami-compatible tracker (`/script.js`), so a site switches by changing the script URL.
- **Uptime and server metrics**: URL checks, host and container metrics from Vector (Beszel replacement).
- **Inbox**: feedback and crash reports relayed by the apps' backends.

Alerts go to Telegram. Agents read everything through the MCP endpoint (`/mcp`).

## Deployment model

Two VPS on a tailnet: ops (Dokploy, sonar) and apps. The UI is public behind its login, behind Cloudflare. Vector routes (`/ingest/logs`, `/ingest/metrics`, `/ingest/containers`) are tailnet only: Traefik excludes them and port 3100 is bound to the Tailscale IP. Error, traffic and inbox ingest are public.

`Dockerfile` builds one image (server + `packages/web/dist`), migrations run on every start. `.github/workflows/deploy.yml` (manual) builds, pushes to the private registry and triggers Dokploy. Compose files and Vector config are in `deploy/`, see `deploy/README.md`.

## Server (`packages/server`)

Hono, pino, Postgres. Env is parsed with zod in `src/lib/env.ts`.

- No build step: Node runs the TS sources (type stripping). Relative imports need `.ts` extensions, and only erasable syntax is allowed (no enums, no parameter properties).
- Knex owns migrations (`migrations/`, raw SQL where Drizzle can't express it); Drizzle is for queries only (`src/db/schemas`).
- `logs` is range-partitioned by UTC day with no default partition: a day's partition must exist before inserting into it (`src/logs/maintenance.ts` creates and drops them).
- `matchesFilters` (live tail, `src/logs/live.ts`) mirrors the SQL log filters: keep them in sync.
- Live tail and alert state are in memory: single instance only.

### Auth and API

- Better Auth, single account. Better Auth tables come from a knex migration and are mirrored in `src/db/schemas/auth.ts` for the Drizzle adapter: when adding a Better Auth plugin, compare with `npx auth@latest generate` (`auth migrate` doesn't apply).
- Every new `/api` router must be registered in `app.ts` behind `requireSession` or `requireSessionOrKey`.
- API keys (`x-api-key`) are for agents and read-only. Writes allowed with a key are limited to changing an inbox item's or an issue's status; never rules, settings, error projects, uptime checks or the Kaneo export.
- Handlers return explicit status codes so the typed client can tell success from errors.
- `CLIENT_IP_HEADER` is `cf-connecting-ip` in production: behind Cloudflare, X-Forwarded-For holds the edge IP (it feeds the sign-in rate limit and the visitor hash).
- Strict CSP: scripts from `'self'` only, no inline script.

### Ingest

- Every refusal on a public ingest route must carry a reason (`detail` or `error` in the body): `src/ingest/rejections.ts` logs it. Never log the query string, it can hold a DSN key.
- `/script.js` must keep `Cross-Origin-Resource-Policy: cross-origin` (middleware registered before `secureHeaders`), or sites can't load it.
- Nothing named "analytics" in URLs or file names served to the browser: ad blockers block it (the UI page is `/traffic`).
- Source map uploads go through Sentry's API under `/api/0`: sentry-cli talks to sonar with `SENTRY_URL` = sonar and a sonar API key as auth token.

### MCP (`src/mcp`)

Stateless Streamable HTTP, authenticated by an API key. Its tools call the API in-process through the typed Hono client, so a key's rights are the API's. When a feature adds data agents would debug with, add MCP tools for it and let API keys read its routes.

## Web (`packages/web`)

Vue 3, vue-router, Tailwind v4, shadcn-vue (new-york, neutral), TanStack Vue Query. API calls go through the Hono RPC client typed from the server (`src/lib/api.ts`) with `unwrap()`.

- Add shadcn components only through the CLI: `pnpm dlx shadcn-vue@latest add <name> --yes` from `packages/web`, then `pnpm lint:fix`. If it stops on a prompt, ask me to run it.
- `components.json` has no `font` key on purpose: with it, `add` re-inserts a Google Fonts import (fonts are self-hosted with fontsource).
- Log filters live in the URL query (`useLogFilters`) so every view can be bookmarked.
- Design: IBM Plex Sans for the UI, IBM Plex Mono for log data only. `--sonar` is the accent; `--level-*` colors warn/error/fatal only, so problems stand out. Use the frontend-design skill for new screens.

Add a `shared` package only when server and web actually share code.

## Vector

- In `deploy/vector/vector.yaml`, a literal `$` must be doubled: Vector interpolates `${VAR}` everywhere, comments included.
- Vector 0.59+ needs `VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION=true` (set in its compose file).

## Commands

Run from the repo root.

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm lint                # lint:fix to autofix
pnpm test:integration    # server tests against Postgres (recreates the sonar_test DB)
```

Database (from `packages/server`): copy `.env.example` to `.env`, `docker compose up -d` (Postgres on :5437), `pnpm migrate` (`pnpm migrate make <name>`, `rollback`, `unlock`). `pnpm seed` creates the dev account (`dev@sonar.local` / `password123`) and sample data.

## Dev servers

They run under portcall (`portcall.json`: server :3100, web :5175). Never start them yourself (no `pnpm dev`, `vite`, `node --watch`...).

- `portcall status` before assuming a server is down, `portcall up [service]` to start what is missing.
- `portcall restart <service>` after env, config or dependency changes (code reloads by itself).
- `portcall logs <service> --errors` / `--since 2m` / `--grep <regex>` to read their output.
- Leave them running when done.
