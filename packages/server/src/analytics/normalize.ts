import { detect } from 'detect-browser'
import { z } from 'zod'

const MAX_TEXT = 500
const MAX_NAME = 50
const MAX_PROPERTIES = 50

const text = (max: number) => z.string().max(10_000).transform(v => v.trim().slice(0, max)).optional()

// What the tracker sends ({ type, payload }); extra fields are ignored.
export const trackSchema = z.object({
  type: z.enum(['event', 'identify']),
  payload: z.object({
    website: z.uuid(),
    hostname: text(MAX_TEXT),
    url: z.string().max(10_000),
    referrer: text(2_000),
    title: text(MAX_TEXT),
    language: text(35),
    screen: text(20),
    name: text(MAX_NAME),
    data: z.record(z.string(), z.unknown()).optional(),
  }),
})

export type TrackPayload = z.infer<typeof trackSchema>['payload']

/** Path and query of a page URL, whether absolute or a path. */
export function splitUrl(url: string): { path: string, query: string | null } {
  try {
    const parsed = new URL(url, 'https://placeholder.invalid')
    return { path: parsed.pathname.slice(0, MAX_TEXT) || '/', query: parsed.search ? parsed.search.slice(1, MAX_TEXT + 1) : null }
  }
  catch {
    return { path: url.slice(0, MAX_TEXT) || '/', query: null }
  }
}

/** Where the visitor came from: another site's domain (www. dropped), never the site itself. */
export function parseReferrer(referrer: string | undefined, hostname: string | undefined): { domain: string | null, path: string | null } {
  if (!referrer || referrer.startsWith('/'))
    return { domain: null, path: null }
  try {
    const url = new URL(referrer)
    const domain = url.hostname.replace(/^www\./, '')
    if (!domain || domain === hostname?.replace(/^www\./, ''))
      return { domain: null, path: null }
    return { domain, path: url.pathname.slice(0, MAX_TEXT) }
  }
  catch {
    return { domain: null, path: null }
  }
}

/** Browser, OS and device class from the user agent and screen; undefined for bots. */
// Native apps that post events themselves name themselves `App/1.2.3 (os)`. Requiring the
// parenthesised OS keeps scripts like curl/x or python-requests/x out.
const APP_AGENT = /^([\w.-]+)\/[\w.+-]+ \(([^;)]+)\)/
const APP_OS: Record<string, string> = { macos: 'Mac OS', windows: 'Windows', linux: 'Linux' }

export function parseClient(userAgent: string, screen: string | undefined): { browser: string | null, os: string | null, device: string } | undefined {
  const client = detect(userAgent)
  const app = !client && userAgent.match(APP_AGENT)
  if (app)
    return { browser: app[1]!.toLowerCase(), os: APP_OS[app[2]!.toLowerCase()] ?? app[2]!, device: 'desktop' }
  if (!client || client.type === 'bot' || client.type === 'bot-device' || /bot|crawler|spider|headless/i.test(userAgent))
    return undefined
  const os = client.os ?? null
  const width = Number(screen?.split('x')[0])
  const mobileOs = os === 'iOS' || os === 'Android OS' || os === 'BlackBerry OS' || os === 'Windows Mobile'
  const device = mobileOs ? (width >= 768 ? 'tablet' : 'mobile') : (width && width < 768 ? 'mobile' : 'desktop')
  return { browser: client.type === 'browser' || client.type === 'react-native' ? client.name : null, os, device }
}

/** Event properties as sent, capped: 50 keys, strings of 500 characters, nested values as JSON text. */
export function cleanProperties(data: Record<string, unknown> | undefined): Record<string, string | number | boolean> | null {
  if (!data)
    return null
  const entries = Object.entries(data).slice(0, MAX_PROPERTIES).flatMap(([key, value]): [string, string | number | boolean][] => {
    const name = key.slice(0, MAX_NAME)
    if (typeof value === 'number' || typeof value === 'boolean')
      return [[name, value]]
    if (typeof value === 'string')
      return [[name, value.slice(0, MAX_TEXT)]]
    if (value === null || value === undefined)
      return []
    return [[name, JSON.stringify(value).slice(0, MAX_TEXT)]]
  })
  return entries.length ? Object.fromEntries(entries) : null
}
