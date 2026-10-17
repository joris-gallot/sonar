# @sonar/mcp

MCP server giving coding agents read access to sonar's logs, to debug production from the editor.

## Tools

- `list_services`: services and hosts that sent logs in a range.
- `search_logs`: logs newest first, filtered by service, host, minimum level and message text, with the request id and an explorer link on each result.
- `get_request`: every log of one request, oldest first.
- `log_volume`: logs per time bucket and level, to see when errors started or a service went quiet.

Ranges take `since` (`30m`, `6h`, `7d`) or explicit `from` / `to`.

## Setup

1. In sonar, Settings → API keys, create a key. Keys can only read logs.
2. Run `pnpm install` in this repo (Node 26 runs the TypeScript sources directly, no build).
3. Add the server to Claude Code, for every project:

   ```sh
   claude mcp add sonar --scope user \
     -e SONAR_URL=https://sonar.example.com \
     -e SONAR_TOKEN=sonar_… \
     -- node /absolute/path/to/sonar/packages/mcp/src/index.ts
   ```

   The name comes first: `-e` takes several values and would swallow it. Check it with `claude mcp list`. Revoking the key in sonar cuts access right away.
