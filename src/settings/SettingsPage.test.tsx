import { MemoryRouter } from 'react-router-dom'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { createSyncApi, createSyncEngine, type SyncEngine } from '../lib/sync'
import { MockSyncServer } from '../lib/sync/testing'
import { openProgressStore, SYNCED_STORES } from '../lib/store'
import { ProgressStoreProvider, type ProgressStore } from '../store'
import { SyncEngineProvider } from '../sync'
import { SettingsPage } from './SettingsPage'

const PASS = 'settings-test-passphrase'
let store: ProgressStore
let server: MockSyncServer
let engine: SyncEngine
let online = true

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'settings-ui' })
  server = new MockSyncServer(PASS)
  online = true
  engine = createSyncEngine({
    getStore: async () => store,
    api: createSyncApi({ fetch: vi.fn(server.fetch) }),
    isOnline: () => online,
    backoff: async () => {},
    debounceMs: 10,
  })
})

afterEach(() => {
  engine.dispose()
  store.close()
  vi.restoreAllMocks()
})

function renderPage() {
  return render(
    <ProgressStoreProvider store={store}>
      <SyncEngineProvider engine={engine}>
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      </SyncEngineProvider>
    </ProgressStoreProvider>,
  )
}

const region = (name: string) => screen.getByRole('region', { name })

describe('Sync section', () => {
  it('has a masked passphrase field that allows paste and never autofills', async () => {
    renderPage()
    const field = await screen.findByLabelText('Sync passphrase')
    expect(field).toHaveAttribute('type', 'password')
    expect(field).toHaveAttribute('autocomplete', 'off')
    expect(field).not.toHaveAttribute('onpaste')
    expect(screen.getByText(/stored on this device unencrypted/)).toBeInTheDocument()
  })

  it('shows the form with an error when the saved passphrase cannot be read', async () => {
    vi.spyOn(store, 'getSyncPassphrase').mockRejectedValue(new Error('idb gone'))
    renderPage()
    expect(await screen.findByLabelText('Sync passphrase')).toBeInTheDocument()
    expect(await screen.findByText(/Could not read the saved passphrase/)).toBeInTheDocument()
  })

  it('shows an error for a wrong passphrase and stores nothing', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.type(await screen.findByLabelText('Sync passphrase'), 'wrong-passphrase')
    await user.click(screen.getByRole('button', { name: 'Save passphrase' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/rejected/)
    expect(await store.getSyncPassphrase()).toBeNull()
    expect(screen.getByLabelText('Sync passphrase')).toHaveAttribute('aria-invalid', 'true')
    expect(server.count('PUT')).toBe(0)
  })

  it('saves a good passphrase, hides it, and offers Change and Remove', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.type(await screen.findByLabelText('Sync passphrase'), PASS)
    await user.click(screen.getByRole('button', { name: 'Save passphrase' }))
    expect(await screen.findByText('Passphrase saved')).toBeInTheDocument()
    expect(await store.getSyncPassphrase()).toBe(PASS)
    expect(screen.queryByLabelText('Sync passphrase')).toBeNull()
    expect(document.body.innerHTML).not.toContain(PASS)
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument()
    await waitFor(() => expect(region('Sync')).toHaveTextContent(/Last sync:/))
  })

  it('removes the passphrase', async () => {
    const user = userEvent.setup()
    await store.setSyncPassphrase(PASS)
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Remove' }))
    expect(await screen.findByLabelText('Sync passphrase')).toBeInTheDocument()
    expect(await store.getSyncPassphrase()).toBeNull()
  })

  it('changes the passphrase only after the new one checks out', async () => {
    const user = userEvent.setup()
    await store.setSyncPassphrase(PASS)
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Change' }))
    await user.type(screen.getByLabelText('Sync passphrase'), 'nope-nope')
    await user.click(screen.getByRole('button', { name: 'Save passphrase' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(await store.getSyncPassphrase()).toBe(PASS)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('Passphrase saved')).toBeInTheDocument()
  })

  it('syncs now and shows the last sync time', async () => {
    const user = userEvent.setup()
    await store.setSyncPassphrase(PASS)
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Sync now' }))
    await waitFor(() => expect(server.count('GET')).toBe(1))
    await waitFor(() => expect(region('Sync')).toHaveTextContent(/Last sync:/))
    expect(region('Sync')).toHaveTextContent('Up to date')
  })

  it('reports an auth error from the server', async () => {
    const user = userEvent.setup()
    await store.setSyncPassphrase('old-wrong-passphrase')
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Sync now' }))
    await waitFor(() => expect(region('Sync')).toHaveTextContent('Wrong passphrase'))
  })

  it('reports offline and server errors', async () => {
    const user = userEvent.setup()
    await store.setSyncPassphrase(PASS)
    online = false
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Sync now' }))
    await waitFor(() => expect(region('Sync')).toHaveTextContent('Offline'))
    online = true
    server.forceStatus = 500
    await user.click(screen.getByRole('button', { name: 'Sync now' }))
    await waitFor(() => expect(region('Sync')).toHaveTextContent(/unexpected response/))
  })
})

describe('Study section', () => {
  it('saves the new card limit, exam date and daily goals', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.type(await screen.findByLabelText('New cards per day'), '15')
    await user.type(screen.getByLabelText('Exam date (optional)'), '2027-03-01')
    await user.type(screen.getByLabelText('Questions per day'), '30')
    await user.click(screen.getByRole('button', { name: 'Save study settings' }))
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(await store.getSettings()).toMatchObject({
      newCardLimit: 15,
      examDate: '2027-03-01',
      dailyGoals: { questions: 30 },
    })
  })

  it('shows existing values and clears a field back to unset', async () => {
    const user = userEvent.setup()
    await store.updateSettings({ newCardLimit: 5, dailyGoals: { cards: 10 } })
    renderPage()
    const limit = await screen.findByLabelText('New cards per day')
    expect(limit).toHaveValue(5)
    expect(screen.getByLabelText('Cards per day')).toHaveValue(10)
    await user.clear(limit)
    await user.click(screen.getByRole('button', { name: 'Save study settings' }))
    await screen.findByText('Saved.')
    expect((await store.getSettings())?.newCardLimit).toBeUndefined()
  })

  it('rejects out-of-range numbers with an error and saves nothing', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.type(await screen.findByLabelText('New cards per day'), '99999')
    await user.type(screen.getByLabelText('Cards per day'), '-3')
    await user.click(screen.getByRole('button', { name: 'Save study settings' }))
    const alerts = await screen.findAllByRole('alert')
    expect(alerts).toHaveLength(2)
    expect(screen.getByLabelText('New cards per day')).toHaveAccessibleDescription(/or less/)
    expect(await store.getSettings()).toBeUndefined()
  })
})

describe('Backup section', () => {
  const file = (content: string, name = 'backup.json') =>
    new File([content], name, { type: 'application/json' })

  it('exports a JSON download named with the local date', async () => {
    const user = userEvent.setup()
    await store.recordQuestionAttempt('q-1', { correct: true })
    let captured: Blob | undefined
    const create = vi.fn((b: Blob) => ((captured = b), 'blob:fake'))
    const revoke = vi.fn()
    const original = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL }
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke })
    let name = ''
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      name = this.download
    })
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Export progress' }))
    await waitFor(() => expect(click).toHaveBeenCalled())
    expect(name).toMatch(/^secplus-progress-\d{4}-\d{2}-\d{2}\.json$/)
    expect(captured?.type).toBe('application/json')
    const parsed = JSON.parse(await captured!.text())
    expect(parsed.records.questionProgress).toHaveLength(1)
    // The URL stays valid for a while so the browser can finish the download.
    expect(revoke).not.toHaveBeenCalled()
    Object.assign(URL, original)
  })

  it('previews counts and replaces progress only after confirming', async () => {
    const user = userEvent.setup()
    // Build a backup from a second store, then import it into the first.
    globalThis.indexedDB = new IDBFactory()
    const other = await openProgressStore({ dbName: 'other-device' })
    await other.recordQuestionAttempt('q-a', { correct: true })
    await other.recordQuestionAttempt('q-b', { correct: false })
    await other.updateSettings({ newCardLimit: 7 })
    await other.saveFlag('q-a', { reason: 'typo' })
    const backup = JSON.stringify(await other.exportAll())
    other.close()
    await store.recordQuestionAttempt('q-local', { correct: true })

    renderPage()
    await user.upload(await fileInput(), file(backup))
    const preview = await screen.findByRole('group', { name: /Import preview/ })
    expect(within(preview).getByText('2 questions with attempts')).toBeInTheDocument()
    expect(within(preview).getByText('1 flagged item')).toBeInTheDocument()
    expect(within(preview).getByText('Study settings included')).toBeInTheDocument()
    expect(preview).toHaveTextContent(/replaces all progress on this device/)
    // Nothing changed yet.
    expect((await store.list('questionProgress')).map((r) => r.id)).toEqual(['q-local'])

    await user.click(screen.getByRole('button', { name: 'Replace my progress with this file' }))
    expect(await screen.findByText(/Your progress was replaced/)).toBeInTheDocument()
    expect((await store.list('questionProgress')).map((r) => r.id)).toEqual(['q-a', 'q-b'])
    expect((await store.getSettings())?.newCardLimit).toBe(7)
  })

  it('cancelling the preview changes nothing', async () => {
    const user = userEvent.setup()
    await store.recordQuestionAttempt('q-local', { correct: true })
    const empty = JSON.stringify(await store.exportAll()).replace(/"q-local"/g, '"q-x"')
    renderPage()
    await user.upload(await fileInput(), file(empty))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('group', { name: /Import preview/ })).toBeNull()
    expect((await store.list('questionProgress')).map((r) => r.id)).toEqual(['q-local'])
  })

  it.each([
    ['not json', 'not valid JSON'],
    [JSON.stringify({ hello: 'world' }), 'Not a secplus-trainer progress export'],
  ])('rejects a bad file (%s) with an error and no preview', async (content, expected) => {
    const user = userEvent.setup({ applyAccept: false })
    renderPage()
    await user.upload(await fileInput(), file(content))
    expect(await screen.findByRole('alert')).toHaveTextContent(expected)
    expect(screen.queryByRole('group', { name: /Import preview/ })).toBeNull()
  })
})

describe('Danger zone', () => {
  it('cannot reset with a single tap, and needs the typed word', async () => {
    const user = userEvent.setup()
    await store.recordQuestionAttempt('q-1', { correct: true })
    await store.updateSettings({ newCardLimit: 9 })
    await store.setReadDone('read-001', true)
    await store.setFavourite('read-001', true)
    renderPage()
    await user.click(await screen.findByRole('button', { name: /Reset local progress/ }))
    const confirm = screen.getByRole('button', { name: 'Reset all local progress' })
    expect(confirm).toBeDisabled()
    await user.type(screen.getByLabelText(/to confirm/), 'rese')
    expect(confirm).toBeDisabled()
    expect(await store.list('questionProgress')).toHaveLength(1)

    await user.type(screen.getByLabelText(/to confirm/), 't')
    expect(confirm).toBeEnabled()
    await user.click(confirm)
    expect(await screen.findByText('Local progress was reset.')).toBeInTheDocument()
    expect(await store.list('questionProgress')).toHaveLength(0)
    expect(await store.getSettings()).toBeUndefined()
    // Every synced store is emptied, including ones added later.
    for (const name of SYNCED_STORES) expect(await store.list(name)).toEqual([])
  })

  it('says it does not clear the synced copy, and keeps the passphrase', async () => {
    await store.setSyncPassphrase(PASS)
    const user = userEvent.setup()
    renderPage()
    expect(region('Danger zone')).toHaveTextContent(/does not clear the synced copy/)
    await user.click(await screen.findByRole('button', { name: /Reset local progress/ }))
    await user.type(screen.getByLabelText(/to confirm/), 'reset')
    await user.click(screen.getByRole('button', { name: 'Reset all local progress' }))
    await screen.findByText('Local progress was reset.')
    expect(await store.getSyncPassphrase()).toBe(PASS)
  })

  it('can be cancelled', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: /Reset local progress/ }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText(/to confirm/)).toBeNull()
    await act(async () => {})
  })
})

/** The import input is disabled until the store opens; uploads to a disabled input are ignored. */
async function fileInput() {
  const el = await screen.findByLabelText('Import from a backup file')
  await waitFor(() => expect(el).toBeEnabled())
  return el
}
