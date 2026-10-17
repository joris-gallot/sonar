# sonar

Guidance for agents in this repo.

## What this is

sonar is a self-hosted, single-tenant observability app for my own projects (reviu, kinora). It aims to replace, in one lightweight app:

- **Logs**: container stdout collected by Vector on each VPS and pushed over Tailscale (private ingest).
- **Errors**: Sentry-compatible ingest, so apps keep using `@sentry/node`, `@sentry/vue`, `@sentry/hono` and `@sentry/vite-plugin` (public ingest).
- **Product analytics**: events and visitors, replacing Umami (public ingest).

Later: alerts and server metrics (Beszel replacement). Logs come first.

## Deployment model

Two VPS on a Tailscale network: an ops VPS (Dokploy, sonar) and an apps VPS. The UI is public behind its login; log ingest is reachable only on the tailnet. The future error and event ingest endpoints will be public, since browsers send them.

## Stack

pnpm workspace monorepo. Node 26, ESM-only, TypeScript strict, ESLint via `@antfu/eslint-config`.

- `packages/server`: Hono on `@hono/node-server`, pino logger, env parsed with zod (`src/lib/env.ts`). No build step: Node runs the TypeScript sources directly (type stripping), so relative imports need explicit `.ts` extensions and only erasable TS syntax is allowed (no enums, no parameter properties).
- Database: Postgres. Knex runs the migrations (`packages/server/migrations`, raw SQL where Drizzle can't express it, e.g. partitioning); Drizzle is used for queries (`src/db/schemas`).
- Logs live in `logs`, range-partitioned by UTC day on `ts`, with no default partition: a day's partition must exist before rows for it can be inserted. `src/logs/maintenance.ts` runs at startup (before serving) and every 6 hours: it creates partitions from yesterday to a week ahead and drops the days older than `LOG_RETENTION_DAYS` (a dropped partition is instant, no DELETE). Levels use pino's numeric scale (10 trace … 60 fatal). Access goes through the `LogStore` interface (`src/logs/store.ts`) so the engine can change later.
- Log ingest: `POST /ingest/logs` (`src/ingest/logs.ts`) takes raw Vector `docker_logs` events (JSON array or NDJSON, optionally gzip) with a bearer token from `LOG_INGEST_TOKENS`; the token's name becomes the `host`. `src/logs/normalize.ts` turns each event into a row: pino/JSON lines are split into level/msg/requestId/attrs, plain-text lines are kept whole with a best-effort level. Service comes from the `sonar.service` container label, then the Swarm service, the compose project/service, the container name. Timestamps older than yesterday (UTC) or in the future fall back to the reception time. Vector re-sends a container's last line when it stops or restarts: ingest drops repeats by (container, nanosecond timestamp, stream, line) with a bounded in-memory set (`src/logs/dedupe.ts`), filled only once a batch is stored so Vector's retries of a failed batch go through. NUL bytes are stripped: Postgres rejects them and one would fail the whole batch.
- Live tail: ingest publishes the inserted rows on an in-process bus (`src/logs/live.ts`); `GET /api/logs/tail` streams the ones matching the filters over SSE (`matchesFilters` mirrors the SQL filters, keep them in sync). Single instance only; several replicas would need Postgres LISTEN/NOTIFY.
- Auth: Better Auth email + password (`src/auth`), single account. Sign-up needs the setup code logged at startup while no account exists (sent as the `x-setup-code` header), and a user-create hook refuses any second user. `/api/logs`, `/api/alerts` and `/api/settings` require a session (register any new `/api` router behind `requireSession` in `app.ts`); `/health`, `/api/setup` and the bearer-token ingest don't. API keys (`@better-auth/api-key`, `x-api-key` header, created in Settings) are for agents and read-only: `requireSessionOrKey` accepts them on `/api/logs`, `/api/inbox` and `/api/errors` for reads, plus changing an inbox item's or an issue's status; never rules, settings, error projects or the Kaneo export. The sign-in rate limit (Better Auth's, 3 tries per 10 s per IP, production only) reads the client IP from `CLIENT_IP_HEADER` (`cf-connecting-ip` in the deploy compose: the domain is behind Cloudflare, so X-Forwarded-For holds Cloudflare's edge and every try would land in a new bucket). `app.ts` sets security headers and a strict CSP (scripts from `'self'` only, no inline script). Auth tables come from a knex migration; `src/db/schemas/auth.ts` mirrors them for the Drizzle adapter (compare with `npx auth@latest generate` when adding a Better Auth plugin; `auth migrate` doesn't apply to the Drizzle adapter).
- Alerts (`src/alerts`): rules live in `alert_rule`, every notification attempt in `alert_event`. `createAlertEngine` takes its dependencies (rules loader, log count, notifier, clock) so it is unit-tested without DB or network. Threshold rules are evaluated on each ingested batch from the live bus; silence rules on a 30 s timer (fire once, then a recovery message when logs resume). Engine state is in memory; the API reloads it after any rule change. Telegram is the only channel: bot token + chat id in the `setting` table, the token is never returned to the UI.
- Inbox (`src/inbox`): user feedback and crash reports. The apps' backends relay them to `POST /ingest/feedback` and `/ingest/crashes` with a bearer key from `INBOX_APP_KEYS` (its name is the app); browsers never call sonar directly. Fields sonar reads are validated, anything else is kept in the report (`inbox_report.payload`). `inbox_item` is one feedback (`kind` bug or feature) or one crash group: same app and fingerprint (message + location unless the app sends one), with a count, the app versions seen, and its latest 50 reports. Statuses new / handled / ignored: a handled crash that happens again goes back to new and notifies (regression), an ignored one stays quiet. Telegram is notified for new feedback, new crash groups and regressions. "Create Kaneo task" (`src/inbox/kaneo.ts`, connection in Settings, stored in `setting`) posts the item with its latest report, links it, marks it handled and remembers the project per app.
- Errors (`src/errors`, v2): Sentry's ingest protocol, so apps keep their Sentry SDKs with a sonar DSN (`https://<public key>@<host>/<project id>`, projects created in Settings, `error_project`). `src/ingest/sentry.ts` serves `POST /api/<project id>/envelope/` (and the legacy `/store/`): auth by `X-Sentry-Auth`, the `sentry_key` query parameter (browser SDKs) or the envelope's `dsn` header; gzip/deflate/br bodies; CORS for browsers. Only `event` items are stored (`error_event`, deduplicated on the SDK's event id, full payload kept); transactions, sessions, client reports, replays and attachments are accepted and dropped. `normalizeEvent` derives the title (raised exception, or message), the culprit (innermost in-app frame), the request id (a `requestId` tag) and the trace id. A project gets at most 120 events a minute, then a 429 with `X-Sentry-Rate-Limits` that SDKs honour. Events are deleted after `ERROR_RETENTION_DAYS`, with the issues not seen since.
- Source maps (`src/errors/sourcemaps.ts`, `src/ingest/sentry-upload.ts`): the bundler plugins run sentry-cli, which uploads artifact bundles through Sentry's API under `/api/0` (`SENTRY_URL` = sonar, the auth token = a sonar API key, any org): `GET …/chunk-upload/` (options; `accept` must list `release_files` for chunked uploads), `POST …/artifactbundle/assemble/` (answers the missing chunks), gzipped chunks named by their sha1, then assemble again. The bundle zip's manifest maps each script to its map and debug id; maps are stored in `source_map`, purged when unused for `ERROR_RETENTION_DAYS`. Release endpoints are acknowledged and ignored. At ingest, `symbolicate` maps frames back to the source (by the debug id in the event's `debug_meta.images`, else by release and URL) before grouping, so issues group on original code; the minified stack stays in `raw_stacktrace`. A frame's original function name is the token its caller calls (a source map only names the token at a position).
- Issues (`error_issue`): events grouped by `eventFingerprint` (`src/errors/fingerprint.ts`): the SDK's `fingerprint` if set (`{{ default }}` included), else the raised exception type plus its in-app frames (function and file, without line numbers, query strings or bundle hashes, so a new release groups with the old one), else the message template with ids and numbers masked. Statuses unresolved / resolved / ignored: a resolved issue that gets an event goes back to unresolved (regression). New issues and regressions notify Telegram (`src/errors/notify.ts`); repeats and ignored issues don't. The Errors page (`/errors`) lists issues and shows the latest event's stack trace, with a link to the request's logs when the app tags errors with `requestId`.
- Read API under `/api` (`src/api`). Handlers return explicit status codes so the typed client can tell success from errors.
- `packages/web`: Vue 3 + vue-router, Tailwind v4, shadcn-vue (new-york, neutral). Vite proxies `/api` to the server in dev.
  - Always add shadcn components through the CLI (`pnpm dlx shadcn-vue@latest add <name> --yes` from `packages/web`), never by writing them by hand. If it stops on a prompt (e.g. overwriting an existing component), ask the user to run the command instead of working around it. Run `pnpm lint:fix` afterwards: the CLI writes double quotes.
  - `components.json` has no `font` key on purpose: with it, every `add` re-inserts a Google Fonts import into `style.css` (fonts are self-hosted with fontsource).
  - API calls go through the Hono RPC client typed from the server (`src/lib/api.ts`, `AppType` exported by `@sonar/server`), with `unwrap()` and TanStack Vue Query.
  - Log filters live in the URL query (`useLogFilters`), so every view can be bookmarked. Relative ranges are pinned when filters change or on refresh (`useLogData`).
  - Design: IBM Plex Sans for the UI, IBM Plex Mono for log data only. `--sonar` is the accent; `--level-*` tokens color warn/error/fatal, while info/debug/trace stay neutral so problems stand out. The volume histogram (`EchoStrip`) is the signature element: severe levels at the bottom of each bar, click to zoom. Use the frontend-design skill for new screens.

- `packages/mcp`: stdio MCP server for coding agents (`SONAR_URL` + `SONAR_TOKEN`, an API key), calling `/api/logs` through the same typed Hono client. Run from source like the server; setup in its README. When a feature adds data agents would debug with (inbox, errors), add its tools here, and let API keys read its routes.

Add a `shared` package only when server and web actually share code.

## Deployment files

`Dockerfile` (repo root) builds one image: the server runs its TS sources and serves `packages/web/dist` (`WEB_DIST_DIR`), and migrations run on every start. `.github/workflows/deploy.yml` (manual) builds it for linux/amd64, pushes it to the private registry and triggers the Dokploy deploy. `deploy/` holds the Dokploy compose files for sonar + Postgres (UI through Traefik labels that exclude `/ingest/logs`, port 3100 bound to the Tailscale IP for Vector) and for Vector (`deploy/vector`); see `deploy/README.md`. Vector 0.59+ only interpolates `${VAR}` in its config with `VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION=true`, set in its compose file.

## Commands

Run from the repo root.

```bash
pnpm install
pnpm dev:server    # server on :3100 (node --watch)
pnpm dev:web       # web on :5175
pnpm build
pnpm typecheck
pnpm lint          # lint:fix to autofix
pnpm test:integration  # server tests against Postgres (recreates the sonar_test DB)
pnpm test          # unit tests (packages/mcp)
```

Server database (from `packages/server`): copy `.env.example` to `.env`, `docker compose up -d` (Postgres on :5437), then `pnpm migrate` (`pnpm migrate make <name>` to add a migration, `rollback`, `unlock`). `pnpm seed` creates the dev account (`dev@sonar.local` / `password123`) when none exists and inserts a day of realistic logs.
