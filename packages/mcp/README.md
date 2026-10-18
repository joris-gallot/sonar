# @sonar/mcp

MCP server giving coding agents access to sonar's logs, inbox, errors, website traffic, uptime and server metrics, to debug production from the editor.

## Tools

- `list_services`: services and hosts that sent logs in a range.
- `search_logs`: logs newest first, filtered by service, host, minimum level and message text, with the request id and an explorer link on each result.
- `get_request`: every log of one request, oldest first.
- `log_volume`: logs per time bucket and level, to see when errors started or a service went quiet.
- `list_inbox`: feedback and crash groups sent by the apps, new ones by default.
- `get_inbox_item`: one item with its latest reports (backtrace, context, recent logs).
- `update_inbox_status`: mark an item handled, ignored or new.
- `list_issues`: error issues from the apps' Sentry SDKs, unresolved by default.
- `get_issue`: one issue with its latest event (stack trace, tags, breadcrumbs) and the logs of its request.
- `update_issue_status`: mark an issue resolved, ignored or unresolved.
- `list_sites`: websites whose traffic sonar counts.
- `traffic_overview`: a site's visitors, visits, pageviews, bounce rate and top pages, referrers, countries and clients over a range, against the period before.
- `list_events`: a site's custom events, or one event's properties and their values.
- `uptime_status`: the uptime checks (state, last answer, uptime over 24 h and 30 days), or one check with its outages and answer times.
- `server_metrics`: CPU, memory, disk, load and network of each VPS, or one VPS's history over a range with its containers' CPU and memory.

Ranges take `since` (`30m`, `6h`, `7d`) or explicit `from` / `to`.

## Setup

1. In sonar, Settings → API keys, create a key. Keys can read logs, the inbox, errors, traffic, uptime and server metrics, and change the status of inbox items and issues; nothing else.
2. Run `pnpm install` in this repo (Node 26 runs the TypeScript sources directly, no build).
3. Add the server to Claude Code, for every project:

   ```sh
   claude mcp add sonar --scope user \
     -e SONAR_URL=https://sonar.example.com \
     -e SONAR_TOKEN=sonar_… \
     -- node /absolute/path/to/sonar/packages/mcp/src/index.ts
   ```

   The name comes first: `-e` takes several values and would swallow it. Check it with `claude mcp list`. Revoking the key in sonar cuts access right away.
