import { IDBFactory } from 'fake-indexeddb'
import { EXPORT_FORMAT, openProgressStore, SCHEMA_VERSION, type ProgressStore } from '../store'
import { createSyncApi, SYNC_MAX_BODY_BYTES } from './api'
import { SyncError } from './errors'
import { runSync } from './run'
import { MockSyncServer } from './testing'

const PASS = 'test-passphrase-not-a-real-secret'
let open: ProgressStore[] = []
let server: MockSyncServer

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  server = new MockSyncServer(PASS)
})

afterEach(() => {
  for (const s of open) s.close()
  open = []
})

/** A device: its own store and clock, syncing against `server`. */
async function device(name: string, start = 1_000) {
  let t = start
  const store = await openProgressStore({ dbName: name, now: () => t })
  open.push(store)
  const api = createSyncApi({ fetch: server.fetch })
  return {
    store,
    api,
    at(v: number) {
      t = v
    },
    sync(maxAttempts?: number) {
      return runSync({
        store,
        api,
        passphrase: PASS,
        now: () => t,
        maxAttempts,
        backoff: async () => {},
      })
    },
  }
}

const caught = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error('expected a SyncError')
    },
    (e: unknown) => e as SyncError,
  )

describe('runSync', () => {
  it('makes the first upload with If-None-Match: * and later ones with If-Match', async () => {
    const a = await device('a')
    await a.store.recordQuestionAttempt('q-1', { correct: true })
    expect(await a.sync()).toMatchObject({ pushed: true, attempts: 1 })
    expect(server.requests).toEqual([
      { method: 'GET', ifMatch: null, ifNoneMatch: null },
      { method: 'PUT', ifMatch: null, ifNoneMatch: '*' },
    ])
    await a.store.recordQuestionAttempt('q-2', { correct: false })
    await a.sync()
    expect(server.requests.at(-1)).toEqual({ method: 'PUT', ifMatch: '"v1"', ifNoneMatch: null })
    expect(server.version).toBe('v2')
  })

  it('records lastSyncAt', async () => {
    const a = await device('a', 5_000)
    await a.store.recordQuestionAttempt('q-1', { correct: true })
    const result = await a.sync()
    expect(result.at).toBe(5_000)
    expect((await a.store.getMeta()).lastSyncAt).toBe(5_000)
  })

  it('uploads nothing when both sides are empty or already match', async () => {
    const a = await device('a')
    expect(await a.sync()).toMatchObject({ pushed: false })
    expect(server.count('PUT')).toBe(0)
    await a.store.recordActivity('questions')
    await a.sync()
    expect(server.count('PUT')).toBe(1)
    expect(await a.sync()).toMatchObject({ pushed: false })
    expect(server.count('PUT')).toBe(1)
  })

  it('converges two devices that studied offline, losing nothing', async () => {
    const a = await device('a')
    const b = await device('b')
    // Both answer the same question, review the same card and study the same day.
    a.at(10_000)
    await a.store.recordQuestionAttempt('q-1', { correct: false })
    await a.store.saveCardProgress('c-1', { due: 1 })
    await a.store.recordActivity('questions')
    b.at(20_000)
    await b.store.recordQuestionAttempt('q-1', { correct: true })
    await b.store.recordQuestionAttempt('q-2', { correct: true })
    await b.store.saveCardProgress('c-1', { due: 2 })
    await b.store.recordActivity('questions', 2)
    await b.store.recordPbqAttempt('p-1', { earned: 3, possible: 4 })

    await a.sync()
    await b.sync()
    await a.sync()

    const recordsA = (await a.store.exportAll()).records
    const recordsB = (await b.store.exportAll()).records
    expect(recordsA).toEqual(recordsB)
    expect(recordsA.questionProgress.find((r) => r.id === 'q-1')?.attempts).toEqual([
      { at: 10_000, correct: false },
      { at: 20_000, correct: true },
    ])
    expect(recordsA.cardProgress[0].fsrs).toEqual({ due: 2 })
    expect(recordsA.pbqProgress).toHaveLength(1)
    const totals = Object.values(recordsA.activity[0].byDevice).map((c) => c.questions)
    expect(totals.sort()).toEqual([1, 2])
    expect((server.data as { records: unknown }).records).toEqual(recordsA)
    // A further round on either device uploads nothing.
    const puts = server.count('PUT')
    await a.sync()
    await b.sync()
    expect(server.count('PUT')).toBe(puts)
  })

  it('re-pulls and re-merges on a 412, keeping both devices’ writes', async () => {
    const a = await device('a')
    const b = await device('b')
    await a.store.recordQuestionAttempt('q-1', { correct: true, at: 1 })
    await a.sync()
    await a.store.recordQuestionAttempt('q-1', { correct: false, at: 3 })
    await b.store.recordQuestionAttempt('q-1', { correct: true, at: 2 })
    // B syncs between A's GET and A's PUT, so A's If-Match is stale.
    server.beforePut = async () => {
      server.beforePut = undefined
      await b.sync()
    }
    const result = await a.sync()
    expect(result).toMatchObject({ pushed: true, attempts: 2 })
    const conflicts = server.requests.filter((r) => r.method === 'PUT' && r.ifMatch === '"v1"')
    expect(conflicts).toHaveLength(2) // A's stale PUT and B's PUT; only B's went through
    const stored = server.data as {
      records: { questionProgress: { attempts: { at: number }[] }[] }
    }
    expect(stored.records.questionProgress[0].attempts.map((x) => x.at)).toEqual([1, 2, 3])
    await b.sync()
    expect((await b.store.exportAll()).records).toEqual((await a.store.exportAll()).records)
  })

  it('gives up after the bounded retries when every PUT conflicts', async () => {
    const a = await device('a')
    await a.store.recordQuestionAttempt('q-1', { correct: true })
    server.overwrite({
      format: EXPORT_FORMAT,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: 0,
      deviceId: 'other',
      records: {},
    })
    server.beforePut = async () => {
      server.version = `${server.version}x` // another device wrote again
    }
    const err = await caught(a.sync(3))
    expect(err).toBeInstanceOf(SyncError)
    expect(err.reason).toBe('conflict')
    expect(server.count('PUT')).toBe(3)
    expect(server.count('GET')).toBe(3)
  })

  it('self-heals a write the server lost to a stale read', async () => {
    const a = await device('a')
    const b = await device('b')
    await a.store.recordQuestionAttempt('q-a', { correct: true })
    await a.sync()
    // B's PUT passed If-Match against a stale KV read and replaced A's data.
    await b.store.recordQuestionAttempt('q-b', { correct: true })
    server.overwrite(await b.store.exportAll())
    // A has changed nothing locally, yet its next sync puts its records back.
    expect(await a.sync()).toMatchObject({ pushed: true })
    const ids = (server.data as { records: { questionProgress: { id: string }[] } }).records
      .questionProgress
    expect(ids.map((r) => r.id)).toEqual(['q-a', 'q-b'])
  })

  it('never uploads over a copy it cannot read', async () => {
    const a = await device('a')
    await a.store.recordQuestionAttempt('q-1', { correct: true })
    server.overwrite({
      format: EXPORT_FORMAT,
      schemaVersion: SCHEMA_VERSION + 1,
      exportedAt: 0,
      deviceId: 'future',
      records: {},
    })
    const err = await caught(a.sync())
    expect(err.reason).toBe('app-outdated')
    expect(err.message).toMatch(/Update the app on this device/)
    expect(server.count('PUT')).toBe(0)
    expect((await a.store.getMeta()).lastSyncAt).toBeNull()
  })

  it('reports a damaged synced copy as remote-invalid, not an app update', async () => {
    const a = await device('a')
    server.overwrite({ format: 'something-else' })
    expect((await caught(a.sync())).reason).toBe('remote-invalid')
  })

  it.each([
    [401, 'auth'],
    [413, 'too-large'],
    [503, 'unavailable'],
    [500, 'server'],
  ])('reports HTTP %i as %s', async (status, reason) => {
    const a = await device('a')
    server.forceStatus = status
    const err = await caught(a.sync())
    expect(err.reason).toBe(reason)
    expect(err.status).toBe(status)
  })

  it('reports a wrong passphrase as auth', async () => {
    const a = await device('a')
    const err = await caught(
      runSync({ store: a.store, api: a.api, passphrase: 'wrong-passphrase' }),
    )
    expect(err.reason).toBe('auth')
  })

  it('reports a failed request as network', async () => {
    const a = await device('a')
    server.down = true
    expect((await caught(a.sync())).reason).toBe('network')
  })

  it('reports a network failure during the push and leaves the server and lastSyncAt alone', async () => {
    const a = await device('a')
    await a.store.recordQuestionAttempt('q-1', { correct: true })
    server.beforePut = async () => {
      throw new TypeError('connection reset')
    }
    expect((await caught(a.sync())).reason).toBe('network')
    expect(server.data).toBeNull()
    expect((await a.store.getMeta()).lastSyncAt).toBeNull()
    server.beforePut = undefined
    expect(await a.sync()).toMatchObject({ pushed: true })
  })

  it('compares the local side as the parser normalises it, so extras never force an upload', async () => {
    const a = await device('a')
    await a.store.recordQuestionAttempt('q-1', { correct: true })
    // A store whose export carries a field the parser drops (say, left by an older build).
    const withExtra = {
      ...a.store,
      mergeRecords: (blob: unknown) => a.store.mergeRecords(blob),
      setLastSyncAt: (at: number) => a.store.setLastSyncAt(at),
      exportAll: async () => {
        const blob = await a.store.exportAll()
        const questionProgress = blob.records.questionProgress.map((r) => ({ ...r, legacy: 1 }))
        return { ...blob, records: { ...blob.records, questionProgress } }
      },
    }
    const sync = () =>
      runSync({ store: withExtra, api: a.api, passphrase: PASS, backoff: async () => {} })
    expect(await sync()).toMatchObject({ pushed: true })
    expect(await sync()).toMatchObject({ pushed: false })
    expect(server.count('PUT')).toBe(1)
  })

  it('refuses to upload a blob over the server limit without sending it', async () => {
    const a = await device('a')
    // Card state is opaque JSON, so one big value pushes the export past 2 MiB.
    await a.store.saveCardProgress('c-big', 'x'.repeat(SYNC_MAX_BODY_BYTES))
    expect((await caught(a.sync())).reason).toBe('too-large')
    expect(server.count('PUT')).toBe(0)
  })

  it('reports a store failure as store', async () => {
    const a = await device('a')
    a.store.close()
    expect((await caught(a.sync())).reason).toBe('store')
  })
})

describe('createSyncApi', () => {
  const respond = (body: unknown, status = 200) =>
    createSyncApi({
      fetch: async () => new Response(JSON.stringify(body), { status }),
    })

  it('rejects malformed GET responses', async () => {
    for (const body of [null, [], { version: 1, data: null }, { version: null, data: {} }]) {
      const err = await caught(respond(body).pull(PASS))
      expect(err.reason).toBe('server')
    }
  })

  it('reports a passphrase a header cannot carry before sending', async () => {
    const fetch = vi.fn(server.fetch)
    const err = await caught(createSyncApi({ fetch }).pull('caf\u00e9\u2019'))
    expect(err.reason).toBe('invalid-passphrase')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('treats a PUT 200 without a version as a server error', async () => {
    const api = createSyncApi({
      fetch: async () => new Response(JSON.stringify({}), { status: 200 }),
    })
    const err = await caught(api.push(PASS, '{}', null))
    expect(err.reason).toBe('server')
    expect(err.status).toBe(200)
  })

  it('rejects a GET body that is not JSON', async () => {
    const api = createSyncApi({ fetch: async () => new Response('<html>', { status: 200 }) })
    expect((await caught(api.pull(PASS))).reason).toBe('server')
  })

  it('sends the passphrase as a Bearer token and asks not to cache', async () => {
    const seen: RequestInit[] = []
    const api = createSyncApi({
      fetch: async (_url, init) => {
        seen.push(init)
        return new Response(JSON.stringify({ version: null, updatedAt: null, data: null }))
      },
    })
    await api.pull(PASS)
    expect(new Headers(seen[0].headers).get('Authorization')).toBe(`Bearer ${PASS}`)
    expect(seen[0].cache).toBe('no-store')
  })
})
