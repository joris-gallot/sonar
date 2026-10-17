#!/usr/bin/env node
import process from 'node:process'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createClient } from './client.ts'
import { registerTools } from './tools.ts'

const USAGE = `sonar-mcp: MCP server giving coding agents access to sonar logs and inbox.

Environment:
  SONAR_URL    sonar's URL, e.g. https://sonar.example.com
  SONAR_TOKEN  an API key from sonar's Settings page`

const url = process.env.SONAR_URL
const token = process.env.SONAR_TOKEN
if (!url || !token) {
  process.stderr.write(`sonar-mcp: SONAR_URL and SONAR_TOKEN are required.\n\n${USAGE}\n`)
  process.exit(1)
}

const server = new McpServer({ name: 'sonar', version: '0.0.0' })
registerTools(server, createClient(url, token), url)
server.connect(new StdioServerTransport()).then(() => {
  // stdout is the protocol channel.
  process.stderr.write(`sonar-mcp running (server: ${url})\n`)
}, (err: unknown) => {
  process.stderr.write(`sonar-mcp: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
})
