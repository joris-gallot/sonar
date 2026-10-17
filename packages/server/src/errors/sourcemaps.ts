import type { SourceMapInput } from '@jridgewell/trace-mapping'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping'
import { and, eq, inArray, lt } from 'drizzle-orm'
import { unzipSync } from 'fflate'
import { db } from '../db/index.ts'
import { sourceMap, uploadChunk } from '../db/schemas/index.ts'

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)
const sha1 = (data: Uint8Array): string => createHash('sha1').update(data).digest('hex')

// Lines of source shown around a frame, like the SDKs' own context lines.
const CONTEXT_LINES = 5
// Parsed maps kept in memory: a broken release produces many events from the same few bundles.
const CACHE_SIZE = 50

export class BundleError extends Error {}

/** Stores a chunk under the sha1 of its (decompressed) content, which must be the name it was sent with. */
export async function saveChunk(checksum: string, data: Buffer): Promise<void> {
  if (sha1(data) !== checksum)
    throw new BundleError(`chunk ${checksum} doesn't match its checksum`)
  await db.insert(uploadChunk).values({ checksum, data }).onConflictDoNothing()
}

export async function missingChunks(checksums: string[]): Promise<string[]> {
  if (!checksums.length)
    return []
  const present = await db.select({ checksum: uploadChunk.checksum }).from(uploadChunk).where(inArray(uploadChunk.checksum, checksums))
  const have = new Set(present.map(c => c.checksum))
  return checksums.filter(c => !have.has(c))
}

/**
 * Builds the artifact bundle (a zip with a manifest.json) from its chunks and stores its source maps,
 * by the debug id the bundler injected and by release and URL.
 */
export async function assembleBundle(checksum: string, chunks: string[], release: string | undefined): Promise<number> {
  const rows = await db.select().from(uploadChunk).where(inArray(uploadChunk.checksum, chunks))
  const byChecksum = new Map(rows.map(r => [r.checksum, r.data]))
  const data = Buffer.concat(chunks.map(c => byChecksum.get(c)!))
  if (sha1(data) !== checksum)
    throw new BundleError('the assembled bundle doesn\'t match its checksum')

  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(data)
  }
  catch {
    throw new BundleError('the bundle is not a zip archive')
  }
  const manifestFile = files['manifest.json']
  const manifest: unknown = manifestFile && JSON.parse(Buffer.from(manifestFile).toString('utf8'))
  if (!isObject(manifest) || !isObject(manifest.files))
    throw new BundleError('the bundle has no manifest')

  const bundleRelease = typeof manifest.release === 'string' ? manifest.release : release
  const entries = Object.entries(manifest.files).filter((e): e is [string, Json] => isObject(e[1]) && !!files[e[0]])
  const headersOf = (entry: Json): Json => isObject(entry.headers) ? entry.headers : {}
  const debugIdOf = (entry: Json): string | null => {
    const id = headersOf(entry)['debug-id']
    return typeof id === 'string' ? id.toLowerCase() : null
  }
  const mapsByPath = new Map(entries.filter(([, e]) => e.type === 'source_map'))
  const mapsById = new Map([...mapsByPath].flatMap(([path, e]) => debugIdOf(e) ? [[debugIdOf(e)!, path] as const] : []))

  // Each script with its map, so a map is also found by the script's URL (events without debug ids).
  const maps = new Map<string, { debugId: string | null, release: string | null, url: string, content: string }>()
  for (const [path, entry] of entries) {
    if (entry.type !== 'minified_source' || typeof entry.url !== 'string')
      continue
    const debugId = debugIdOf(entry)
    const sourcemap = headersOf(entry).sourcemap
    const mapPath = (debugId && mapsById.get(debugId))
      ?? (typeof sourcemap === 'string' ? `${path.slice(0, path.lastIndexOf('/') + 1)}${sourcemap}` : undefined)
    if (!mapPath || !files[mapPath])
      continue
    maps.set(mapPath, { debugId: debugId ?? debugIdOf(mapsByPath.get(mapPath) ?? {}), release: bundleRelease ?? null, url: entry.url, content: Buffer.from(files[mapPath]).toString('utf8') })
  }
  // Maps whose script wasn't in the bundle still work by debug id.
  for (const [path, entry] of mapsByPath) {
    if (!maps.has(path) && debugIdOf(entry) && typeof entry.url === 'string')
      maps.set(path, { debugId: debugIdOf(entry), release: bundleRelease ?? null, url: entry.url, content: Buffer.from(files[path]!).toString('utf8') })
  }

  for (const map of maps.values()) {
    if (map.debugId)
      await db.insert(sourceMap).values(map).onConflictDoUpdate({ target: sourceMap.debugId, set: { content: map.content, url: map.url, release: map.release, lastUsedAt: new Date() } })
    else
      await db.insert(sourceMap).values(map)
  }
  await db.delete(uploadChunk).where(inArray(uploadChunk.checksum, chunks))
  return maps.size
}

/** Drops chunks never assembled, and maps neither uploaded nor used since `mapsBefore`. */
export async function purgeSourceMaps(mapsBefore: Date, chunksBefore: Date): Promise<void> {
  await db.delete(uploadChunk).where(lt(uploadChunk.createdAt, chunksBefore))
  await db.delete(sourceMap).where(lt(sourceMap.lastUsedAt, mapsBefore))
}

const cache = new Map<string, TraceMap | null>()

async function loadMap(key: string, where: ReturnType<typeof and>): Promise<TraceMap | null> {
  if (cache.has(key))
    return cache.get(key)!
  const [row] = await db.select({ id: sourceMap.id, content: sourceMap.content }).from(sourceMap).where(where).limit(1)
  let map: TraceMap | null = null
  if (row) {
    // Once per load into the cache: enough to keep a map in use from being purged.
    await db.update(sourceMap).set({ lastUsedAt: new Date() }).where(eq(sourceMap.id, row.id))
    try {
      map = new TraceMap(JSON.parse(row.content) as SourceMapInput)
    }
    catch {}
  }
  cache.set(key, map)
  if (cache.size > CACHE_SIZE)
    cache.delete(cache.keys().next().value!)
  return map
}

/** `https://app.example.com/assets/index-x.js?v=1` → `~/assets/index-x.js`, how sentry-cli names files. */
function tildeUrl(absPath: string): string | undefined {
  try {
    return `~${new URL(absPath).pathname}`
  }
  catch {
    return undefined
  }
}

function cleanSource(source: string): string {
  return source.replace(/^webpack:\/\/[^/]*\//, '').replace(/^(?:\.\.\/)+/, '').replace(/^\.\//, '')
}

/** The frame at its original position, and the name of the token there (what the frame calls, not its own name). */
function mapFrame(frame: Json, map: TraceMap): { frame: Json, token: string | null } | undefined {
  if (typeof frame.lineno !== 'number')
    return undefined
  const column = typeof frame.colno === 'number' ? frame.colno - 1 : 0
  const position = originalPositionFor(map, { line: frame.lineno, column })
  if (!position.source || position.line === null)
    return undefined
  const source = cleanSource(position.source)
  const index = map.resolvedSources.indexOf(position.source)
  const content = index >= 0 ? map.sourcesContent?.[index] : undefined
  const lines = typeof content === 'string' ? content.split('\n') : undefined
  const at = position.line - 1
  return {
    frame: {
      ...frame,
      filename: source,
      abs_path: source,
      lineno: position.line,
      colno: (position.column ?? 0) + 1,
      in_app: !/(?:^|\/)node_modules\//.test(source),
      ...(lines && {
        pre_context: lines.slice(Math.max(0, at - CONTEXT_LINES), at),
        context_line: lines[at],
        post_context: lines.slice(at + 1, at + 1 + CONTEXT_LINES),
      }),
    },
    token: position.name,
  }
}

/**
 * Maps minified frames back to the original source with the uploaded source maps: found by the debug
 * id the SDK reports for the script (debug_meta.images), else by release and URL. The minified
 * stack stays in `raw_stacktrace`. Returns whether any frame changed.
 */
export async function symbolicate(event: Json): Promise<boolean> {
  const exception = event.exception
  const values = isObject(exception) ? exception.values : exception
  if (!Array.isArray(values))
    return false

  const debugMeta = isObject(event.debug_meta) ? event.debug_meta : {}
  const images = Array.isArray(debugMeta.images) ? debugMeta.images.filter(isObject) : []
  const debugIds = new Map(images
    .filter(i => i.type === 'sourcemap' && typeof i.code_file === 'string' && typeof i.debug_id === 'string')
    .map(i => [i.code_file as string, (i.debug_id as string).toLowerCase()]))
  const release = typeof event.release === 'string' ? event.release : undefined

  let changed = false
  for (const value of values.filter(isObject)) {
    const stacktrace = isObject(value.stacktrace) ? value.stacktrace : undefined
    if (!stacktrace || !Array.isArray(stacktrace.frames))
      continue
    const frames = stacktrace.frames.filter(isObject)
    const results = await Promise.all(frames.map(async (frame) => {
      const absPath = typeof frame.abs_path === 'string' ? frame.abs_path : typeof frame.filename === 'string' ? frame.filename : undefined
      if (!absPath)
        return undefined
      const debugId = debugIds.get(absPath)
      const url = tildeUrl(absPath)
      const map = debugId
        ? await loadMap(`id:${debugId}`, eq(sourceMap.debugId, debugId))
        : release && url ? await loadMap(`url:${release}:${url}`, and(eq(sourceMap.release, release), eq(sourceMap.url, url))) : null
      return map ? mapFrame(frame, map) : undefined
    }))
    // Frames run from caller to callee: a function's original name is the token its caller calls.
    const mapped = frames.map((frame, i) => {
      const result = results[i]
      if (!result)
        return frame
      const callerToken = i > 0 ? results[i - 1]?.token : undefined
      return callerToken ? { ...result.frame, function: callerToken } : result.frame
    })
    if (mapped.some((frame, i) => frame !== frames[i])) {
      value.raw_stacktrace = { ...stacktrace }
      value.stacktrace = { ...stacktrace, frames: mapped }
      changed = true
    }
  }
  return changed
}
