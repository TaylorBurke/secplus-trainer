// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequest as notFound } from '../api/[[path]]'
import { bytesToHex, hashPassphrase, parseSecretHash, timingSafeEqual } from './passphrase'
import { AUTH_FAILURE_DELAY_MS, MAX_BODY_BYTES, SYNC_KEY, handleSync, type SyncEnv } from './sync'

const ORIGIN = 'https://sync.test'
const URL_ = `${ORIGIN}/api/sync`
const PASSPHRASE = 'test-only passphrase, generated per test run'

/** In-memory stand-in for the two KV methods the function uses. */
class MemoryKV {
  store = new Map<string, { value: string; metadata: unknown }>()

  async getWithMetadata(key: string) {
    const entry = this.store.get(key)
    return entry
      ? { value: entry.value, metadata: entry.metadata }
      : { value: null, metadata: null }
  }

  async put(key: string, value: string, options?: { metadata?: unknown }) {
    this.store.set(key, { value, metadata: options?.metadata ?? null })
  }
}

let kv: MemoryKV
let env: SyncEnv
let sleep: ReturnType<typeof vi.fn<(ms: number) => Promise<void>>>
let versions: number

async function testSecretHash(passphrase: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return `${bytesToHex(salt)}:${bytesToHex(await hashPassphrase(passphrase, salt))}`
}

beforeEach(async () => {
  kv = new MemoryKV()
  env = {
    SYNC_KV: kv as unknown as KVNamespace,
    SYNC_SECRET_HASH: await testSecretHash(PASSPHRASE),
  }
  sleep = vi.fn(async () => {})
  versions = 0
})

function call(init: RequestInit & { headers?: Record<string, string> } = {}, e: SyncEnv = env) {
  const request = new Request(URL_, init)
  return handleSync(request, e, {
    sleep,
    newVersion: () => `v${++versions}`,
    now: () => new Date('2026-12-01T12:00:00Z'),
  })
}

const auth = { Authorization: `Bearer ${PASSPHRASE}` }

function put(body: string, headers: Record<string, string> = {}) {
  return call({
    method: 'PUT',
    body,
    headers: { ...auth, 'Content-Type': 'application/json', ...headers },
  })
}

describe('passphrase helpers', () => {
  it('parses salt:hash and rejects malformed values', async () => {
    expect(parseSecretHash(env.SYNC_SECRET_HASH)).not.toBeNull()
    for (const bad of [
      undefined,
      '',
      'abc',
      'zz'.repeat(16) + ':' + '0'.repeat(64),
      '00:' + '0'.repeat(64),
    ]) {
      expect(parseSecretHash(bad)).toBeNull()
    }
    expect(parseSecretHash('00'.repeat(16) + ':' + '0'.repeat(63))).toBeNull()
  })

  it('compares without regard to where bytes differ', () => {
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true)
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false)
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false)
  })
})

describe('auth', () => {
  it('returns 401 without a passphrase, after the fixed delay', async () => {
    const res = await call()
    expect(res.status).toBe(401)
    expect(res.headers.get('WWW-Authenticate')).toBe('Bearer')
    expect(await res.json()).toEqual({ error: 'unauthorized' })
    expect(sleep).toHaveBeenCalledWith(AUTH_FAILURE_DELAY_MS)
  })

  it('returns 401 with a wrong passphrase, after the fixed delay', async () => {
    const res = await call({ headers: { Authorization: 'Bearer not the passphrase' } })
    expect(res.status).toBe(401)
    expect(sleep).toHaveBeenCalledWith(AUTH_FAILURE_DELAY_MS)
  })

  it('returns 401 for a non-Bearer scheme', async () => {
    const res = await call({ headers: { Authorization: `Basic ${PASSPHRASE}` } })
    expect(res.status).toBe(401)
  })

  it('returns 401 for an empty Bearer token', async () => {
    for (const value of ['Bearer', 'Bearer ', 'Bearer    ']) {
      const res = await call({ headers: { Authorization: value } })
      expect(res.status).toBe(401)
    }
    expect(sleep).toHaveBeenCalledTimes(3)
  })

  it('accepts SYNC_SECRET_HASH in uppercase hex (hex is case-insensitive)', async () => {
    const upper = { ...env, SYNC_SECRET_HASH: env.SYNC_SECRET_HASH!.toUpperCase() }
    expect((await call({ headers: auth }, upper)).status).toBe(200)
    const wrong = await call({ headers: { Authorization: 'Bearer nope' } }, upper)
    expect(wrong.status).toBe(401)
  })

  it('does not delay a correct passphrase', async () => {
    const res = await call({ headers: auth })
    expect(res.status).toBe(200)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('fails closed with 503 when the hash or KV binding is missing or malformed', async () => {
    const configs: SyncEnv[] = [
      { SYNC_KV: env.SYNC_KV },
      { SYNC_KV: env.SYNC_KV, SYNC_SECRET_HASH: 'not-a-hash' },
      { SYNC_SECRET_HASH: env.SYNC_SECRET_HASH },
    ]
    for (const config of configs) {
      const res = await call({ headers: auth }, config)
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual({ error: 'sync is not configured' })
    }
  })
})

describe('GET and PUT', () => {
  it('GET on an empty store returns null data and no ETag', async () => {
    const res = await call({ headers: auth })
    expect(res.status).toBe(200)
    expect(res.headers.get('ETag')).toBeNull()
    expect(await res.json()).toEqual({ version: null, updatedAt: null, data: null })
  })

  it('PUT then GET round-trips the blob with its version', async () => {
    const created = await put('{"cards":{"c-1":{"due":"2026-12-02"}}}', { 'If-None-Match': '*' })
    expect(created.status).toBe(200)
    expect(created.headers.get('ETag')).toBe('"v1"')
    expect(await created.json()).toEqual({ version: 'v1', updatedAt: '2026-12-01T12:00:00.000Z' })

    const res = await call({ headers: auth })
    expect(res.status).toBe(200)
    expect(res.headers.get('ETag')).toBe('"v1"')
    expect(await res.json()).toEqual({
      version: 'v1',
      updatedAt: '2026-12-01T12:00:00.000Z',
      data: { cards: { 'c-1': { due: '2026-12-02' } } },
    })

    const updated = await put('{"cards":{}}', { 'If-Match': '"v1"' })
    expect(updated.status).toBe(200)
    expect(await updated.json()).toMatchObject({ version: 'v2' })
  })

  it('accepts a weak ETag in If-Match', async () => {
    await put('{}', { 'If-None-Match': '*' })
    expect((await put('{"a":1}', { 'If-Match': 'W/"v1"' })).status).toBe(200)
  })

  it('returns 412 with the current version when If-Match is stale', async () => {
    await put('{"n":1}', { 'If-None-Match': '*' })
    await put('{"n":2}', { 'If-Match': '"v1"' })

    const res = await put('{"n":3}', { 'If-Match': '"v1"' })
    expect(res.status).toBe(412)
    expect(res.headers.get('ETag')).toBe('"v2"')
    expect(await res.json()).toEqual({ error: 'version mismatch', version: 'v2' })
    expect(kv.store.get(SYNC_KEY)?.value).toBe('{"n":2}')
  })

  it('returns 412 for If-Match on an empty store and If-None-Match: * on a full one', async () => {
    expect((await put('{}', { 'If-Match': '"v1"' })).status).toBe(412)
    await put('{}', { 'If-None-Match': '*' })
    expect((await put('{}', { 'If-None-Match': '*' })).status).toBe(412)
  })

  it('If-Match: * overwrites whatever is stored, but not an empty store', async () => {
    expect((await put('{"n":0}', { 'If-Match': '*' })).status).toBe(412)
    await put('{"n":1}', { 'If-None-Match': '*' })
    await put('{"n":2}', { 'If-Match': '"v1"' })

    const res = await put('{"n":3}', { 'If-Match': '*' })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ version: 'v3' })
    expect(kv.store.get(SYNC_KEY)?.value).toBe('{"n":3}')
  })

  it('returns 412 when a weak or listed If-None-Match tag is the current version', async () => {
    await put('{"n":1}', { 'If-None-Match': '*' })
    expect((await put('{}', { 'If-None-Match': 'W/"v1"' })).status).toBe(412)
    expect((await put('{}', { 'If-None-Match': '"other", "v1"' })).status).toBe(412)
    expect((await put('{}', { 'If-None-Match': '"other", W/"v0"' })).status).toBe(200)
  })

  it('returns 428 when PUT has no precondition', async () => {
    expect((await put('{}')).status).toBe(428)
    expect(kv.store.size).toBe(0)
  })

  it('checks Content-Type (415) before preconditions (428)', async () => {
    const res = await put('{}', { 'Content-Type': 'text/plain' })
    expect(res.status).toBe(415)
  })
})

describe('body limits', () => {
  it('rejects a body over 2 MB', async () => {
    const big = `{"x":"${'a'.repeat(MAX_BODY_BYTES)}"}`
    const res = await put(big, { 'If-None-Match': '*' })
    expect(res.status).toBe(413)
    expect(kv.store.size).toBe(0)
  })

  it('rejects early on a Content-Length over 2 MB', async () => {
    const res = await put('{}', {
      'If-None-Match': '*',
      'Content-Length': String(MAX_BODY_BYTES + 1),
    })
    expect(res.status).toBe(413)
  })

  it('accepts a body of exactly 2 MB', async () => {
    const body = `{"x":"${'a'.repeat(MAX_BODY_BYTES - 8)}"}`
    expect(body.length).toBe(MAX_BODY_BYTES)
    expect((await put(body, { 'If-None-Match': '*' })).status).toBe(200)
  })

  it('rejects a non-JSON content type with 415', async () => {
    const res = await put('{}', { 'If-None-Match': '*', 'Content-Type': 'text/plain' })
    expect(res.status).toBe(415)
  })

  it('accepts application/json with a charset parameter', async () => {
    const res = await put('{}', {
      'If-None-Match': '*',
      'Content-Type': 'application/json; charset=utf-8',
    })
    expect(res.status).toBe(200)
  })

  it('rejects invalid JSON and non-object JSON with 400', async () => {
    for (const body of ['{"a":', '[1,2]', 'null', '"text"']) {
      const res = await put(body, { 'If-None-Match': '*' })
      expect(res.status).toBe(400)
    }
    expect(kv.store.size).toBe(0)
  })
})

describe('same-origin only', () => {
  it('rejects a cross-origin Origin header before checking auth', async () => {
    const res = await call({ headers: { ...auth, Origin: 'https://evil.test' } })
    expect(res.status).toBe(403)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('rejects Sec-Fetch-Site cross-site and same-site', async () => {
    for (const site of ['cross-site', 'same-site']) {
      const res = await call({ headers: { ...auth, 'Sec-Fetch-Site': site } })
      expect(res.status).toBe(403)
    }
  })

  it('allows a same-origin request', async () => {
    const res = await call({
      headers: { ...auth, Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin' },
    })
    expect(res.status).toBe(200)
  })

  it('never sends CORS headers and never caches', async () => {
    for (const res of [
      await call({ headers: auth }),
      await call(),
      await call({ method: 'OPTIONS', headers: { Origin: ORIGIN } }),
    ]) {
      expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
      expect(res.headers.get('Cache-Control')).toBe('no-store')
      expect(res.headers.get('Content-Type')).toBe('application/json; charset=utf-8')
    }
  })

  it('returns 405 for other methods', async () => {
    const res = await call({ method: 'POST', headers: auth, body: '{}' })
    expect(res.status).toBe(405)
    expect(res.headers.get('Allow')).toBe('GET, PUT')
  })
})

describe('/api catch-all', () => {
  it('answers unknown API paths with a JSON 404', async () => {
    const context = { request: new Request(`${ORIGIN}/api/nope`) } as unknown as Parameters<
      typeof notFound
    >[0]
    const res = await notFound(context)
    expect(res.status).toBe(404)
    expect(res.headers.get('Content-Type')).toBe('application/json; charset=utf-8')
    expect(await res.json()).toEqual({ error: 'not found' })
  })
})
