import { IDBFactory } from 'fake-indexeddb'
import { openProgressStore, type ProgressStore } from '../store'
import { createSyncApi } from './api'
import {
  createSyncEngine,
  type SyncEngine,
  type SyncEngineOptions,
  type SyncStatus,
} from './engine'
import { MockSyncServer } from './testing'

const PASS = 'engine-test-passphrase'
let store: ProgressStore
let server: MockSyncServer
let engines: SyncEngine[] = []

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'engine' })
  server = new MockSyncServer(PASS)
})

afterEach(() => {
  for (const e of engines) e.dispose()
  engines = []
  store.close()
})

function makeEngine(options: Partial<SyncEngineOptions> = {}) {
  const fetch = vi.fn(server.fetch)
  const engine = createSyncEngine({
    getStore: async () => store,
    api: createSyncApi({ fetch }),
    debounceMs: 20,
    backoff: async () => {},
    ...options,
  })
  engines.push(engine)
  const states: SyncStatus['state'][] = []
  engine.subscribe((s) => states.push(s.state))
  return { engine, fetch, states }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('sync engine', () => {
  it('makes no requests at all without a passphrase', async () => {
    const { engine, fetch } = makeEngine()
    await store.recordQuestionAttempt('q-1', { correct: true })
    expect(await engine.syncNow()).toEqual({ state: 'not-configured' })
    engine.requestSync()
    await wait(60)
    expect(engine.getStatus()).toEqual({ state: 'not-configured' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('goes from syncing to ok with the time, and records lastSyncAt', async () => {
    await store.setSyncPassphrase(PASS)
    await store.recordQuestionAttempt('q-1', { correct: true })
    const { engine, states } = makeEngine({ now: () => 12_345 })
    expect(engine.getStatus()).toEqual({ state: 'idle', lastSyncAt: null })
    expect(await engine.syncNow()).toEqual({ state: 'ok', at: 12_345 })
    expect(states).toEqual(['syncing', 'ok'])
    expect((await store.getMeta()).lastSyncAt).toBe(12_345)
    expect(server.count('PUT')).toBe(1)
  })

  it('debounces requests into one sync', async () => {
    await store.setSyncPassphrase(PASS)
    const { engine, fetch } = makeEngine()
    for (let i = 0; i < 5; i++) engine.requestSync()
    await vi.waitFor(() => expect(engine.getStatus().state).toBe('ok'))
    await wait(60)
    expect(fetch).toHaveBeenCalledTimes(1) // one GET; nothing to upload
  })

  it('never runs two syncs at once, and queues one rerun for requests made meanwhile', async () => {
    await store.setSyncPassphrase(PASS)
    let inFlight = 0
    let maxInFlight = 0
    const slowFetch: typeof server.fetch = async (url, init) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await wait(15)
      try {
        return await server.fetch(url, init)
      } finally {
        inFlight--
      }
    }
    const { engine } = makeEngine({ api: createSyncApi({ fetch: slowFetch }) })
    const first = engine.syncNow()
    await wait(5)
    // More asks while the first runs: they collapse into a single rerun.
    const second = engine.syncNow()
    const third = engine.syncNow()
    await store.recordQuestionAttempt('q-1', { correct: true })
    await Promise.all([first, second, third])
    await wait(60)
    expect(maxInFlight).toBe(1)
    expect(server.count('GET')).toBe(2)
    // The attempt made during the first sync is uploaded exactly once.
    expect(server.count('PUT')).toBe(1)
    expect(engine.getStatus().state).toBe('ok')
  })

  it('reports offline without making a request, and syncs once back online', async () => {
    await store.setSyncPassphrase(PASS)
    let online = false
    const { engine, fetch } = makeEngine({ isOnline: () => online })
    expect(await engine.syncNow()).toMatchObject({ state: 'error', reason: 'offline' })
    expect(fetch).not.toHaveBeenCalled()
    online = true
    engine.requestSync() // what the `online` event does
    await vi.waitFor(() => expect(engine.getStatus().state).toBe('ok'))
  })

  it('reports a network failure and recovers on the next trigger', async () => {
    await store.setSyncPassphrase(PASS)
    await store.setLastSyncAt(99)
    const { engine } = makeEngine()
    server.down = true
    expect(await engine.syncNow()).toEqual({
      state: 'error',
      reason: 'network',
      message: expect.stringMatching(/reach the sync server/),
      lastSyncAt: 99,
    })
    server.down = false
    expect((await engine.syncNow()).state).toBe('ok')
  })

  it('stops automatic retries after a 401 until the passphrase changes or the user asks', async () => {
    await store.setSyncPassphrase('wrong-passphrase')
    const { engine, fetch } = makeEngine()
    expect(await engine.syncNow()).toMatchObject({ state: 'error', reason: 'auth' })
    expect(fetch).toHaveBeenCalledTimes(1)
    engine.requestSync()
    await wait(60)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(engine.getStatus()).toMatchObject({ state: 'error', reason: 'auth' })
    // A manual sync still tries.
    await engine.syncNow()
    expect(fetch).toHaveBeenCalledTimes(2)
    // A new passphrase syncs at once.
    expect(await engine.setPassphrase(PASS)).toMatchObject({ state: 'ok' })
  })

  it('remembers a 401 for other tabs and reloads; a manual sync that succeeds clears it', async () => {
    await store.setSyncPassphrase(PASS)
    const first = makeEngine()
    server.forceStatus = 401
    expect(await first.engine.syncNow()).toMatchObject({ state: 'error', reason: 'auth' })
    expect(await store.isSyncPassphraseRejected(PASS)).toBe(true)

    // Another tab (or the app after a reload) has a fresh engine on the same store.
    const second = makeEngine()
    second.engine.requestSync()
    await vi.waitFor(() =>
      expect(second.engine.getStatus()).toMatchObject({ state: 'error', reason: 'auth' }),
    )
    expect(second.fetch).not.toHaveBeenCalled()

    // The server accepts it again (say the hash was fixed); a manual sync retries and clears it.
    server.forceStatus = undefined
    expect(await second.engine.syncNow()).toMatchObject({ state: 'ok' })
    expect(await store.isSyncPassphraseRejected(PASS)).toBe(false)
    second.engine.requestSync()
    await wait(60)
    expect(second.fetch).toHaveBeenCalledTimes(2)
  })

  it('checks a passphrase without saving it', async () => {
    const { engine, fetch } = makeEngine()
    expect(await engine.checkPassphrase('nope')).toMatchObject({ ok: false, reason: 'auth' })
    expect(await store.getSyncPassphrase()).toBeNull()
    expect(await engine.checkPassphrase(` ${PASS} `)).toEqual({ ok: true })
    expect(await store.getSyncPassphrase()).toBeNull()
    expect(fetch.mock.calls.every(([, init]) => (init.method ?? 'GET') === 'GET')).toBe(true)
  })

  it('rejects a passphrase a header cannot carry, without a request', async () => {
    const { engine, fetch } = makeEngine()
    for (const bad of ['', 'curly\u2019quote', 'line\nbreak']) {
      expect(await engine.checkPassphrase(bad)).toMatchObject({
        ok: false,
        reason: 'invalid-passphrase',
        message: expect.stringMatching(/printable ASCII/),
      })
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reports offline from checkPassphrase without a request', async () => {
    const { engine, fetch } = makeEngine({ isOnline: () => false })
    expect(await engine.checkPassphrase(PASS)).toMatchObject({ ok: false, reason: 'offline' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('saves a passphrase and syncs; removing it turns sync off', async () => {
    await store.recordQuestionAttempt('q-1', { correct: true })
    const { engine, fetch } = makeEngine()
    expect(await engine.setPassphrase(PASS)).toMatchObject({ state: 'ok' })
    expect(await store.getSyncPassphrase()).toBe(PASS)
    expect(server.count('PUT')).toBe(1)
    expect(await engine.setPassphrase(null)).toEqual({ state: 'not-configured' })
    const calls = fetch.mock.calls.length
    engine.requestSync()
    await wait(60)
    expect(fetch).toHaveBeenCalledTimes(calls)
  })

  it('passes an invalid passphrase error to the caller', async () => {
    const { engine } = makeEngine()
    await expect(engine.setPassphrase('')).rejects.toThrow(TypeError)
  })

  it('reports a store that fails to open', async () => {
    const { engine } = makeEngine({ getStore: () => Promise.reject(new Error('no IndexedDB')) })
    expect(await engine.syncNow()).toMatchObject({ state: 'error', reason: 'store' })
  })

  it('cancels a pending sync on dispose', async () => {
    await store.setSyncPassphrase(PASS)
    const { engine, fetch } = makeEngine()
    engine.requestSync()
    engine.dispose()
    await wait(60)
    expect(fetch).not.toHaveBeenCalled()
  })
})
