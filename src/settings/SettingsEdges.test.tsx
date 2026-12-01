import { MemoryRouter } from 'react-router-dom'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { createSyncApi, createSyncEngine, type SyncEngine } from '../lib/sync'
import { MockSyncServer } from '../lib/sync/testing'
import { openProgressStore } from '../lib/store'
import { ProgressStoreProvider, type ProgressStore } from '../store'
import { SyncEngineProvider } from '../sync'
import { SettingsPage } from './SettingsPage'
import { isValidDateKey as isValidDate } from '../lib/localDate'

const PASS = 'settings-edge-passphrase'
let store: ProgressStore
let engine: SyncEngine

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'settings-edges' })
  engine = createSyncEngine({
    getStore: async () => store,
    api: createSyncApi({ fetch: vi.fn(new MockSyncServer(PASS).fetch) }),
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

const jsonFile = (content: string, name = 'b.json') =>
  new File([content], name, { type: 'application/json' })

describe('Study section: refresh and validation', () => {
  it('follows stored settings changes while the form is untouched', async () => {
    renderPage()
    const limit = await screen.findByLabelText('New cards per day')
    expect(limit).toHaveValue(null)
    await act(() => store.updateSettings({ newCardLimit: 12, examDate: '2027-01-02' }))
    await waitFor(() => expect(limit).toHaveValue(12))
    expect(screen.getByLabelText('Exam date (optional)')).toHaveValue('2027-01-02')
    await act(() => store.updateSettings({ newCardLimit: undefined }))
    await waitFor(() => expect(limit).toHaveValue(null))
  })

  it('blocks saving stale values when settings change under an edited form', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.type(await screen.findByLabelText('Questions per day'), '5')
    await act(() => store.updateSettings({ newCardLimit: 30 }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/changed elsewhere/)
    expect(screen.getByRole('button', { name: 'Save study settings' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Load latest values' }))
    expect(screen.getByLabelText('New cards per day')).toHaveValue(30)
    expect(screen.getByLabelText('Questions per day')).toHaveValue(null)
    expect(screen.getByRole('button', { name: 'Save study settings' })).toBeEnabled()
    expect((await store.getSettings())?.dailyGoals).toBeUndefined()
  })

  it('keeps following settings after its own save', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.type(await screen.findByLabelText('Questions per day'), '5')
    await user.click(screen.getByRole('button', { name: 'Save study settings' }))
    await screen.findByText('Saved.')
    await act(() => store.updateSettings({ newCardLimit: 8 }))
    await waitFor(() => expect(screen.getByLabelText('New cards per day')).toHaveValue(8))
    expect(screen.queryByText(/changed elsewhere/)).toBeNull()
  })

  it('rejects an exam date the browser cannot read', async () => {
    const user = userEvent.setup()
    renderPage()
    const date = await screen.findByLabelText('Exam date (optional)')
    Object.defineProperty(date, 'validity', { value: { badInput: true }, configurable: true })
    fireEvent.change(date, { target: { value: '2027-01-05' } })
    await user.click(screen.getByRole('button', { name: 'Save study settings' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a valid date.')
    expect(await store.getSettings()).toBeUndefined()
  })

  it('does not clear a saved number when the input holds unreadable text', async () => {
    const user = userEvent.setup()
    await store.updateSettings({ newCardLimit: 5 })
    renderPage()
    const limit = await screen.findByLabelText('New cards per day')
    // A number input reports unreadable text as badInput with an empty value.
    Object.defineProperty(limit, 'validity', { value: { badInput: true }, configurable: true })
    fireEvent.change(limit, { target: { value: '' } })
    await user.click(screen.getByRole('button', { name: 'Save study settings' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a whole number')
    expect((await store.getSettings())?.newCardLimit).toBe(5)
  })

  it('reports a failed save', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByLabelText('New cards per day')
    vi.spyOn(store, 'updateSettings').mockRejectedValue(new Error('disk'))
    await user.click(screen.getByRole('button', { name: 'Save study settings' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save')
  })
})

describe('import re-stamps records', () => {
  it('stamps restored records with the current time so sync keeps the restore', async () => {
    const user = userEvent.setup()
    await store.recordQuestionAttempt('q-old', { correct: true, at: 1_000 })
    const backup = JSON.stringify(await store.exportAll())
    await store.recordQuestionAttempt('q-new', { correct: true })
    const before = Date.now()
    renderPage()
    await user.upload(await fileInput(), jsonFile(backup))
    expect(await screen.findByRole('group', { name: /Import preview/ })).toHaveTextContent(
      /may come back from the server on the next sync/,
    )
    await user.click(screen.getByRole('button', { name: /Replace my progress/ }))
    await screen.findByText(/Your progress was replaced/)
    const rows = await store.list('questionProgress')
    expect(rows.map((r) => r.id)).toEqual(['q-old'])
    expect(rows[0].updatedAt).toBeGreaterThanOrEqual(before)
  })

  it('shows the activity day count in the preview', async () => {
    const user = userEvent.setup()
    await store.recordActivity('questions', 3)
    const backup = JSON.stringify(await store.exportAll())
    renderPage()
    await user.upload(await fileInput(), jsonFile(backup))
    expect(await screen.findByText('1 day of study activity')).toBeInTheDocument()
  })
})

describe('own save and file handling', () => {
  it('does not report its own save as changed elsewhere when the text was not canonical', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.type(await screen.findByLabelText('Questions per day'), '007')
    await user.click(screen.getByRole('button', { name: 'Save study settings' }))
    await screen.findByText('Saved.')
    await waitFor(() => expect(screen.getByLabelText('Questions per day')).toHaveValue(7))
    expect(screen.queryByText(/changed elsewhere/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Save study settings' })).toBeEnabled()
  })

  it('shows a distinct message when the file cannot be read', async () => {
    const user = userEvent.setup()
    renderPage()
    const bad = jsonFile('{}')
    Object.defineProperty(bad, 'text', { value: () => Promise.reject(new Error('io')) })
    await user.upload(await fileInput(), bad)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't read that file")
  })

  it('disables the file input and Cancel while an import runs', async () => {
    const user = userEvent.setup()
    const backup = JSON.stringify(await store.exportAll())
    let release: () => void = () => {}
    vi.spyOn(store, 'importAll').mockImplementation(() => new Promise<void>((r) => (release = r)))
    renderPage()
    const input = await fileInput()
    await user.upload(input, jsonFile(backup))
    await user.click(await screen.findByRole('button', { name: /Replace my progress/ }))
    expect(input).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    release()
    await screen.findByText(/Your progress was replaced/)
    expect(input).toBeEnabled()
  })
})

describe('failure paths', () => {
  it('shows an error when the passphrase check throws and stores nothing', async () => {
    const user = userEvent.setup()
    vi.spyOn(engine, 'checkPassphrase').mockRejectedValue(new Error('boom'))
    renderPage()
    await user.type(await screen.findByLabelText('Sync passphrase'), 'whatever-pass')
    await user.click(screen.getByRole('button', { name: 'Save passphrase' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the passphrase')
    expect(await store.getSyncPassphrase()).toBeNull()
  })

  it('shows an error when removing the passphrase fails', async () => {
    const user = userEvent.setup()
    await store.setSyncPassphrase(PASS)
    vi.spyOn(engine, 'setPassphrase').mockRejectedValue(new Error('boom'))
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Remove' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not remove')
    expect(screen.getByText('Passphrase saved')).toBeInTheDocument()
  })

  it('shows an error when the export fails', async () => {
    const user = userEvent.setup()
    vi.spyOn(store, 'exportAll').mockRejectedValue(new Error('boom'))
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Export progress' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not export')
  })

  it('keeps progress and shows an error when the import fails', async () => {
    const user = userEvent.setup()
    await store.recordQuestionAttempt('q-local', { correct: true })
    const backup = JSON.stringify(await store.exportAll())
    vi.spyOn(store, 'importAll').mockRejectedValue(new Error('boom'))
    renderPage()
    await user.upload(await fileInput(), jsonFile(backup))
    await user.click(await screen.findByRole('button', { name: /Replace my progress/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Your progress was not changed')
    expect((await store.list('questionProgress')).map((r) => r.id)).toEqual(['q-local'])
  })

  it('rejects a file over the size limit', async () => {
    const user = userEvent.setup()
    renderPage()
    const big = jsonFile('{}', 'big.json')
    Object.defineProperty(big, 'size', { value: 6 * 1024 * 1024 })
    await user.upload(await fileInput(), big)
    expect(await screen.findByRole('alert')).toHaveTextContent('larger than 5 MB')
  })

  it('keeps the dialog open and progress intact when reset fails', async () => {
    const user = userEvent.setup()
    await store.recordQuestionAttempt('q-1', { correct: true })
    vi.spyOn(store, 'importAll').mockRejectedValue(new Error('boom'))
    renderPage()
    await user.click(await screen.findByRole('button', { name: /Reset local progress/ }))
    await user.type(screen.getByLabelText(/to confirm/), 'reset')
    await user.click(screen.getByRole('button', { name: 'Reset all local progress' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Your progress was not changed')
    expect(screen.getByLabelText(/to confirm/)).toBeInTheDocument()
    expect(await store.list('questionProgress')).toHaveLength(1)
  })
})

describe('isValidDate', () => {
  it('accepts real dates only', () => {
    for (const ok of ['2027-02-28', '2028-02-29']) expect(isValidDate(ok)).toBe(true)
    for (const bad of ['2027-02-31', '2027-13-01', '2027-1-1', 'tomorrow', ''])
      expect(isValidDate(bad)).toBe(false)
  })
})

/** The import input is disabled until the store opens; uploads to a disabled input are ignored. */
async function fileInput() {
  const el = await screen.findByLabelText('Import from a backup file')
  await waitFor(() => expect(el).toBeEnabled())
  return el
}
