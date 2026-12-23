import type { Context } from 'hono'
import { Buffer } from 'node:buffer'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { createMiddleware } from 'hono/factory'
import { z } from 'zod'
import { validJson } from '../api/validate.ts'
import { auth } from '../auth/index.ts'
import { assembleBundle, BundleError, missingChunks, saveChunk } from '../errors/sourcemaps.ts'
import { env } from '../lib/env.ts'
import { logger } from '../lib/logger.ts'

const gunzipAsync = promisify(gunzip)

const CHUNK_SIZE = 8 * 1024 * 1024
const CHUNKS_PER_REQUEST = 4
const MAX_REQUEST_BYTES = CHUNK_SIZE * CHUNKS_PER_REQUEST + 1024 * 1024
const CHECKSUM = /^[0-9a-f]{40}$/

// sentry-cli sends the token as `Bearer`: a sonar API key (Settings → API keys).
const requireApiKey = createMiddleware(async (c, next) => {
  const key = c.req.header('authorization')?.match(/^Bearer (.+)$/)?.[1]
  const { valid } = key ? await auth.api.verifyApiKey({ body: { key } }) : { valid: false }
  if (!valid)
    return c.json({ detail: 'Invalid token: use a sonar API key as the auth token.' }, 401)
  return next()
})

// sentry-cli reads the release back after creating or finalizing it.
function release(c: Context, version: string | undefined) {
  return c.json({ version: version ?? '', ref: null, url: null, dateCreated: new Date().toISOString(), dateReleased: null, lastEvent: null, newGroups: 0, projects: [] }, 200)
}

/**
 * The part of Sentry's API that sentry-cli (and so the bundler plugins) uses to upload source maps:
 * chunked uploads assembled into artifact bundles. Releases are acknowledged; sonar reads them from events.
 */
export const sentryUpload = new Hono()
  .use(requireApiKey)
  .get('/organizations/:org/chunk-upload/', c => c.json({
    url: `${env.BASE_URL.replace(/\/$/, '')}/api/0/organizations/${c.req.param('org')}/chunk-upload/`,
    chunkSize: CHUNK_SIZE,
    chunksPerRequest: CHUNKS_PER_REQUEST,
    maxFileSize: 512 * 1024 * 1024,
    maxRequestSize: MAX_REQUEST_BYTES,
    concurrency: 4,
    hashAlgorithm: 'sha1',
    compression: ['gzip'],
    // sentry-cli only uploads in chunks when release files are accepted, then prefers artifact bundles.
    accept: ['release_files', 'artifact_bundles'],
  }, 200))
  .post('/organizations/:org/chunk-upload/', bodyLimit({ maxSize: MAX_REQUEST_BYTES, onError: c => c.json({ detail: 'request too large' }, 413) }), async (c) => {
    const form = await c.req.parseBody({ all: true })
    try {
      for (const [field, value] of Object.entries(form)) {
        for (const file of [value].flat()) {
          if (typeof file === 'string' || (field !== 'file' && field !== 'file_gzip'))
            continue
          if (!CHECKSUM.test(file.name))
            throw new BundleError(`chunk named ${file.name} isn't a sha1`)
          const raw = Buffer.from(await file.arrayBuffer())
          await saveChunk(file.name, field === 'file_gzip' ? await gunzipAsync(raw, { maxOutputLength: CHUNK_SIZE * 2 }) : raw)
        }
      }
    }
    catch (err) {
      if (err instanceof BundleError)
        return c.json({ detail: err.message }, 400)
      throw err
    }
    return c.json({}, 200)
  })
  .post('/organizations/:org/artifactbundle/assemble/', validJson(z.object({
    checksum: z.string().regex(CHECKSUM),
    chunks: z.array(z.string().regex(CHECKSUM)),
    version: z.string().optional(),
  })), async (c) => {
    const { checksum, chunks, version } = c.req.valid('json')
    const missing = await missingChunks(chunks)
    if (missing.length)
      return c.json({ state: 'not_found', missingChunks: missing }, 200)
    try {
      const count = await assembleBundle(checksum, chunks, version)
      logger.info({ release: version, sourceMaps: count }, 'source maps uploaded')
      return c.json({ state: 'ok', missingChunks: [] }, 200)
    }
    catch (err) {
      if (err instanceof BundleError)
        return c.json({ state: 'error', missingChunks: [], detail: err.message }, 200)
      throw err
    }
  })
  .post('/projects/:org/:project/releases/', async c => release(c, (await c.req.json().catch(() => ({})) as { version?: string }).version))
  .post('/organizations/:org/releases/', async c => release(c, (await c.req.json().catch(() => ({})) as { version?: string }).version))
  .on(['GET', 'PUT', 'POST'], ['/projects/:org/:project/releases/:version/*', '/organizations/:org/releases/:version/*'], c => release(c, c.req.param('version')))
  // sentry-cli also probes the rest of Sentry's API (users/me, organizations, repos): give it a reason to show and log.
  .all('*', c => c.json({ detail: `sonar only implements source map uploads, not ${c.req.method} ${c.req.path.replace(/^\/api\/0/, '')}` }, 404))
