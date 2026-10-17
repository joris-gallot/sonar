import type { InboxItem, InboxReport, KaneoTaskLink } from '../db/schemas/index.ts'
import { eq } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { setting } from '../db/schemas/index.ts'
import { inboxUrl } from './notify.ts'

export interface KaneoConnection {
  url: string
  apiKey: string
  workspaceId: string
}

const CONNECTION_KEY = 'kaneo'
// Last project each app's items were sent to, preselected next time.
const PROJECTS_KEY = 'kaneo_projects'
const TIMEOUT_MS = 10_000
const BACKTRACE_MAX_CHARS = 12_000
const LOGS_MAX_CHARS = 15_000

export class KaneoError extends Error {}

export async function getKaneoConnection(): Promise<KaneoConnection | undefined> {
  const [row] = await db.select().from(setting).where(eq(setting.key, CONNECTION_KEY))
  return row?.value as KaneoConnection | undefined
}

export async function saveKaneoConnection(connection: KaneoConnection): Promise<void> {
  await db.insert(setting).values({ key: CONNECTION_KEY, value: connection }).onConflictDoUpdate({ target: setting.key, set: { value: connection, updatedAt: new Date() } })
}

export async function deleteKaneoConnection(): Promise<void> {
  await db.delete(setting).where(eq(setting.key, CONNECTION_KEY))
}

/** What the UI may see: never the API key, only its last characters. */
export function describeKaneoConnection(connection: KaneoConnection | undefined) {
  return connection
    ? { configured: true as const, url: connection.url, workspaceId: connection.workspaceId, apiKeyHint: `…${connection.apiKey.slice(-4)}` }
    : { configured: false as const }
}

export async function getDefaultProjects(): Promise<Record<string, string>> {
  const [row] = await db.select().from(setting).where(eq(setting.key, PROJECTS_KEY))
  return (row?.value as Record<string, string> | undefined) ?? {}
}

async function rememberProject(app: string, projectId: string): Promise<void> {
  const value = { ...await getDefaultProjects(), [app]: projectId }
  await db.insert(setting).values({ key: PROJECTS_KEY, value }).onConflictDoUpdate({ target: setting.key, set: { value, updatedAt: new Date() } })
}

async function kaneoRequest<T>(connection: KaneoConnection, path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${connection.url.replace(/\/$/, '')}${path}`, {
      ...init,
      headers: { 'authorization': `Bearer ${connection.apiKey}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  }
  catch (err) {
    throw new KaneoError(`Kaneo can't be reached: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new KaneoError(`Kaneo answered HTTP ${res.status}${body ? `: ${body.slice(0, 300)}` : ''}`)
  }
  return res.json() as Promise<T>
}

export async function listKaneoProjects(connection: KaneoConnection): Promise<{ id: string, name: string, slug: string }[]> {
  const projects = await kaneoRequest<{ id: string, name: string, slug: string }[]>(connection, `/api/project?workspaceId=${encodeURIComponent(connection.workspaceId)}`)
  return projects.map(({ id, name, slug }) => ({ id, name, slug }))
}

function field(label: string, value: unknown): string[] {
  return value === undefined || value === null || value === '' ? [] : [`- ${label}: \`${String(value)}\``]
}

function codeBlock(title: string, text: unknown, max: number, keep: 'start' | 'end'): string[] {
  if (typeof text !== 'string' || !text.trim())
    return []
  const trimmed = text.trim()
  const cut = trimmed.length <= max ? trimmed : keep === 'start' ? `${trimmed.slice(0, max)}\n…` : `…\n${trimmed.slice(-max)}`
  return ['', `## ${title}`, '', '```text', cut, '```']
}

const KNOWN_CRASH_FIELDS = new Set(['message', 'location', 'backtrace', 'appVersion', 'os', 'osVersion', 'arch', 'happenedAt', 'userEmail', 'recentLogs', 'fingerprint'])

/** Markdown task body: what the item is, then the latest report in full. */
export function taskDescription(item: InboxItem, latest: InboxReport): string {
  const p = latest.payload
  const link = `[Open in sonar](${inboxUrl(item.id)})`
  if (item.kind !== 'crash') {
    return [String(p.description ?? ''), '', ...field('Submitted by', p.userEmail), ...field('Version', p.appVersion), '', link].join('\n')
  }
  const extra = Object.fromEntries(Object.entries(p).filter(([key]) => !KNOWN_CRASH_FIELDS.has(key)))
  return [
    `- Message: ${String(p.message)}`,
    ...field('Location', p.location),
    `- Seen ${item.count} time${item.count === 1 ? '' : 's'}, first ${item.firstSeenAt.toISOString()}, last ${item.lastSeenAt.toISOString()}`,
    ...field('Versions', item.appVersions.join(', ')),
    '',
    '## Latest occurrence',
    '',
    ...field('Version', p.appVersion),
    ...field('Platform', [p.os, p.osVersion, p.arch].filter(Boolean).join(' ')),
    ...field('Happened at', p.happenedAt),
    ...field('Submitted by', p.userEmail),
    ...(Object.keys(extra).length ? ['', '```json', JSON.stringify(extra, null, 2), '```'] : []),
    ...codeBlock('Backtrace', p.backtrace, BACKTRACE_MAX_CHARS, 'start'),
    ...codeBlock('Recent logs', p.recentLogs, LOGS_MAX_CHARS, 'end'),
    '',
    link,
  ].join('\n')
}

function labelsOf(item: InboxItem): string[] {
  return item.kind === 'crash' ? ['crash'] : ['user-feedback', item.kind]
}

const LABEL_COLORS: Record<string, string> = { 'bug': '#ef4444', 'crash': '#ef4444', 'feature': '#3b82f6', 'user-feedback': '#8b5cf6' }

export async function createKaneoTask(connection: KaneoConnection, projectId: string, item: InboxItem, latest: InboxReport): Promise<KaneoTaskLink> {
  const task = await kaneoRequest<{ id: string }>(connection, `/api/task/${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify({ title: item.title, description: taskDescription(item, latest), status: 'to-do', priority: 'no-priority' }),
  })
  // Labels are a nicety: the task exists either way.
  await Promise.allSettled(labelsOf(item).map(name => kaneoRequest(connection, '/api/label', {
    method: 'POST',
    body: JSON.stringify({ name, color: LABEL_COLORS[name] ?? '#6b7280', workspaceId: connection.workspaceId, taskId: task.id }),
  })))
  await rememberProject(item.app, projectId)
  const url = `${connection.url.replace(/\/$/, '')}/dashboard/workspace/${connection.workspaceId}/project/${projectId}/task/${task.id}`
  return { id: task.id, url }
}
