import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SyncIndicator } from '../components/SyncIndicator'
import type { SyncEngine, SyncStatus } from '../lib/sync'
import { IDBFactory } from 'fake-indexeddb'
import { attachSyncTriggers, startSync, SyncEngineProvider } from '.'

/** A stand-in engine whose status the test sets. */
function fakeEngine(initial: SyncStatus) {
  let status = initial
  const listeners = new Set<(s: SyncStatus) => void>()
  const engine: SyncEngine = {
    getStatus: () => status,
    subscribe: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    requestSync: vi.fn(),
    syncNow: vi.fn(async () => status),
    checkPassphrase: vi.fn(async () => ({ ok: true as const })),
    setPassphrase: vi.fn(async () => status),
    dispose: vi.fn(),
  }
  const set = (next: SyncStatus) => {
    status = next
    for (const l of listeners) l(next)
  }
  return { engine, set }
}

describe('attachSyncTriggers', () => {
  it('requests a sync on reconnect, focus and when the tab becomes visible', () => {
    const { engine } = fakeEngine({ state: 'idle', lastSyncAt: null })
    const detach = attachSyncTriggers(engine)
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(engine.requestSync).toHaveBeenCalledTimes(4)
    detach()
    window.dispatchEvent(new Event('online'))
    expect(engine.requestSync).toHaveBeenCalledTimes(4)
  })

  it('ignores visibilitychange while the tab is hidden', () => {
    const { engine } = fakeEngine({ state: 'idle', lastSyncAt: null })
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const detach = attachSyncTriggers(engine)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(engine.requestSync).not.toHaveBeenCalled()
    detach()
    spy.mockRestore()
  })
})

describe('startSync', () => {
  it('syncs once on app open and attaches the triggers only once', () => {
    const { engine } = fakeEngine({ state: 'idle', lastSyncAt: null })
    const stop = startSync(engine)
    expect(startSync(engine)).toBe(stop)
    // App open is an automatic sync (it respects a rejected passphrase), not a manual one.
    expect(engine.requestSync).toHaveBeenCalledTimes(1)
    expect(engine.requestSync).toHaveBeenCalledWith({ immediate: true })
    expect(engine.syncNow).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('online'))
    expect(engine.requestSync).toHaveBeenCalledTimes(2)
    stop()
    window.dispatchEvent(new Event('online'))
    expect(engine.requestSync).toHaveBeenCalledTimes(2)
  })
})

describe('the app engine', () => {
  it('makes no network request on app open or triggers without a passphrase', async () => {
    // Fresh modules and a fresh database: no singleton state from other tests.
    globalThis.indexedDB = new IDBFactory()
    vi.resetModules()
    const { getSyncEngine, startSync } = await import('./browser')
    const { getProgressStore } = await import('../store')
    const fetch = vi.spyOn(globalThis, 'fetch')
    const engine = getSyncEngine()
    const stop = startSync()
    await vi.waitFor(() => expect(engine.getStatus()).toEqual({ state: 'not-configured' }))
    window.dispatchEvent(new Event('online'))
    expect(await engine.syncNow()).toEqual({ state: 'not-configured' })
    stop()
    expect(fetch).not.toHaveBeenCalled()
    fetch.mockRestore()
    engine.dispose()
    ;(await getProgressStore()).close()
  })

  it('does not retry a passphrase another tab or an earlier load had rejected', async () => {
    globalThis.indexedDB = new IDBFactory()
    vi.resetModules()
    const { getSyncEngine, startSync } = await import('./browser')
    const { getProgressStore } = await import('../store')
    const store = await getProgressStore()
    await store.setSyncPassphrase('rejected-earlier')
    await store.markSyncPassphraseRejected('rejected-earlier')
    const fetch = vi.spyOn(globalThis, 'fetch')
    const engine = getSyncEngine()
    const stop = startSync()
    await vi.waitFor(() =>
      expect(engine.getStatus()).toMatchObject({ state: 'error', reason: 'auth' }),
    )
    stop()
    expect(fetch).not.toHaveBeenCalled()
    fetch.mockRestore()
    engine.dispose()
    store.close()
  })
})

describe('SyncIndicator', () => {
  const renderWith = (status: SyncStatus) => {
    const fake = fakeEngine(status)
    render(
      <SyncEngineProvider engine={fake.engine}>
        <SyncIndicator />
      </SyncEngineProvider>,
    )
    return fake
  }

  it('shows "Sync off" and no button when not configured', () => {
    renderWith({ state: 'not-configured' })
    expect(screen.getByRole('status')).toHaveTextContent('Sync off')
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull()
  })

  it('follows status changes', () => {
    const { set } = renderWith({ state: 'idle', lastSyncAt: null })
    expect(screen.getByRole('status')).toHaveTextContent('Not synced yet')
    act(() => set({ state: 'syncing', lastSyncAt: null }))
    expect(screen.getByRole('status')).toHaveTextContent('Syncing…')
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull()
    act(() => set({ state: 'ok', at: Date.now() }))
    expect(screen.getByRole('status')).toHaveTextContent(/^Synced \d/)
  })

  it.each([
    ['offline', 'Offline'],
    ['auth', 'Sync: wrong passphrase'],
    ['network', 'Sync failed'],
  ] as const)('shows the %s error', (reason, label) => {
    renderWith({ state: 'error', reason, message: 'details', lastSyncAt: null })
    expect(screen.getByRole('status')).toHaveTextContent(label)
    expect(screen.getByRole('status')).toHaveAttribute('title', 'details')
  })

  it('syncs on demand', async () => {
    const { engine } = renderWith({ state: 'ok', at: 0 })
    await userEvent.click(screen.getByRole('button', { name: 'Sync now' }))
    expect(engine.syncNow).toHaveBeenCalledTimes(1)
  })
})
