import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { sql } from 'drizzle-orm'
import { strToU8, zipSync } from 'fflate'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { app } from '../src/app.ts'
import { auth } from '../src/auth/index.ts'
import { db } from '../src/db/index.ts'
import { symbolicate } from '../src/errors/sourcemaps.ts'
import { sessionCookie } from './auth-helpers.ts'

// `function renderDiff(n){return n.hunks.length}renderDiff(null);` minified from src/diff.ts.
const MINIFIED = 'function renderDiff(n){return n.hunks.length}renderDiff(null);'
const SOURCE = 'export function renderDiff(diff) {\n  return diff.hunks.length\n}\nrenderDiff(null)\n'
const MAP = JSON.stringify({ version: 3, file: 'index.js', sources: ['../../src/diff.ts'], sourcesContent: [SOURCE], names: ['renderDiff', 'diff', 'hunks', 'length'], mappings: 'AAAO,SAASA,WAAWC,GACzB,OAAOA,EAAKC,MAAMC,MACpB,CACAH,WAAW' })
const DEBUG_ID = '497155ea-e3e0-5bae-8ce5-1a2e3df21c15'

const sha1 = (data: Uint8Array) => createHash('sha1').update(data).digest('hex')

function bundle(release: string): Buffer {
  return Buffer.from(zipSync({
    'manifest.json': strToU8(JSON.stringify({
      files: {
        'files/_/_/assets/index.js': { type: 'minified_source', url: '~/assets/index.js', headers: { 'debug-id': DEBUG_ID, 'sourcemap': 'index.js.map' } },
        'files/_/_/assets/index.js.map': { type: 'source_map', url: '~/assets/index.js.map', headers: { 'debug-id': DEBUG_ID } },
      },
      release,
    })),
    'files/_/_/assets/index.js': strToU8(MINIFIED),
    'files/_/_/assets/index.js.map': strToU8(MAP),
  }))
}

let token: string

function api(path: string, init: RequestInit = {}, key = token) {
  return app.request(`/api/0${path}`, { ...init, headers: { authorization: `Bearer ${key}`, ...init.headers } })
}

/** What sentry-cli does: options, assemble (learns the missing chunks), upload them gzipped, assemble again. */
async function upload(data: Buffer, version: string) {
  const checksum = sha1(data)
  const assemble = () => api('/organizations/any/artifactbundle/assemble/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ checksum, chunks: [checksum], projects: ['web'], version }) })
  const first = await (await assemble()).json() as { state: string, missingChunks: string[] }
  const form = new FormData()
  form.append('file_gzip', new Blob([gzipSync(data)]), checksum)
  const chunk = await api('/organizations/any/chunk-upload/', { method: 'POST', body: form })
  return { first, chunkStatus: chunk.status, second: await (await assemble()).json() as { state: string } }
}

const minifiedFrame = (column: number, fn: string) => ({ function: fn, abs_path: 'https://app.test/assets/index.js?v=2', lineno: 1, colno: column, in_app: true })
function event(extra: object = {}) {
  return {
    release: 'web@1',
    exception: { values: [{ type: 'TypeError', value: 'x', stacktrace: { frames: [minifiedFrame(MINIFIED.lastIndexOf('renderDiff') + 1, '?'), minifiedFrame(MINIFIED.indexOf('hunks') + 1, 'renderDiff')] } }] },
    ...extra,
  }
}

beforeAll(async () => {
  const cookie = await sessionCookie()
  token = (await auth.api.createApiKey({ body: { name: 'ci' }, headers: new Headers({ cookie }) })).key
})

beforeEach(async () => {
  await db.execute(sql`TRUNCATE source_map, upload_chunk`)
})

afterAll(async () => {
  await db.$client.end()
})

describe('source map upload', () => {
  it('tells sentry-cli to upload artifact bundles in chunks, with a sonar API key only', async () => {
    const options = await (await api('/organizations/any/chunk-upload/')).json() as { accept: string[], hashAlgorithm: string, url: string }
    expect(options).toMatchObject({ hashAlgorithm: 'sha1', url: 'http://localhost:5175/api/0/organizations/any/chunk-upload/' })
    expect(options.accept).toEqual(expect.arrayContaining(['release_files', 'artifact_bundles']))
    expect((await api('/organizations/any/chunk-upload/', {}, 'sntrys_wrong')).status).toBe(401)
  })

  it('assembles uploaded chunks into stored source maps, and acknowledges releases', async () => {
    const { first, chunkStatus, second } = await upload(bundle('web@1'), 'web@1')
    expect(first.state).toBe('not_found')
    expect(chunkStatus).toBe(200)
    expect(second.state).toBe('ok')
    const [map] = (await db.execute<{ debug_id: string, release: string, url: string }>(sql`SELECT debug_id, release, url FROM source_map`)).rows
    expect(map).toEqual({ debug_id: DEBUG_ID, release: 'web@1', url: '~/assets/index.js' })

    const created = await api('/projects/any/web/releases/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: 'web@1' }) })
    expect(await created.json()).toMatchObject({ version: 'web@1' })
  })

  it('refuses a chunk that doesn\'t match its name', async () => {
    const form = new FormData()
    form.append('file', new Blob([Buffer.from('hello')]), 'a'.repeat(40))
    expect((await api('/organizations/any/chunk-upload/', { method: 'POST', body: form })).status).toBe(400)
  })

  it('answers the rest of Sentry\'s API with a 404 that says why', async () => {
    const res = await api('/users/me/')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ detail: 'sonar only implements source map uploads, not GET /users/me/' })
    expect((await api('/users/me/', {}, 'sntrys_wrong')).status).toBe(401)
  })
})

describe('symbolicate', () => {
  it('maps minified frames by debug id, names functions after their caller and keeps the raw stack', async () => {
    await upload(bundle('web@1'), 'web@1')
    const e = event({ debug_meta: { images: [{ type: 'sourcemap', code_file: 'https://app.test/assets/index.js?v=2', debug_id: DEBUG_ID }] } })

    expect(await symbolicate(e)).toBe(true)
    const value = e.exception.values[0]! as unknown as { stacktrace: { frames: Record<string, unknown>[] }, raw_stacktrace: { frames: unknown[] } }
    expect(value.stacktrace.frames.map(f => [f.function, f.filename, f.lineno, f.context_line])).toEqual([
      ['?', 'src/diff.ts', 4, 'renderDiff(null)'],
      ['renderDiff', 'src/diff.ts', 2, '  return diff.hunks.length'],
    ])
    expect(value.raw_stacktrace.frames[1]).toMatchObject({ abs_path: 'https://app.test/assets/index.js?v=2' })
  })

  it('falls back to the release and the script URL, and leaves unknown scripts alone', async () => {
    await upload(bundle('web@1'), 'web@1')
    const byRelease = event()
    expect(await symbolicate(byRelease)).toBe(true)

    const otherRelease = event({ release: 'web@2' })
    expect(await symbolicate(otherRelease)).toBe(false)
  })
})
