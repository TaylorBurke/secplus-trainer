import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { openProgressStore } from '../../lib/store'
import { ProgressStoreProvider, type ProgressStore } from '../../store'
import { FlagButton } from './FlagButton'

const { requestSync } = vi.hoisted(() => ({ requestSync: vi.fn() }))
vi.mock('../../sync', () => ({ requestSync }))

let store: ProgressStore
let t = 1_000

beforeEach(async () => {
  t = 1_000
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'flag-button', now: () => ++t })
})
afterEach(() => store.close())

const renderButton = () =>
  render(
    <ProgressStoreProvider store={store}>
      <FlagButton itemId="q-1.1-001" />
    </ProgressStoreProvider>,
  )

describe('FlagButton', () => {
  it('labels the dialog action Update flag for an open flag', async () => {
    await store.saveFlag('q-1.1-001', { reason: 'typo', note: 'old' })
    const user = userEvent.setup()
    renderButton()
    await user.click(await screen.findByRole('button', { name: /^Flagged/ }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Update flag' })).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Reason')).toHaveValue('typo')
    expect(within(dialog).getByLabelText(/Note/)).toHaveValue('old')
  })

  it('shows Flag again once the flag is resolved elsewhere', async () => {
    await store.saveFlag('q-1.1-001', { reason: 'typo' })
    renderButton()
    await screen.findByRole('button', { name: /^Flagged/ })
    await act(() => store.setFlagResolved('q-1.1-001', true))
    expect(await screen.findByRole('button', { name: 'Flag this item' })).toBeInTheDocument()
  })

  it('shows Flag after a delete (tombstone)', async () => {
    await store.saveFlag('q-1.1-001', { reason: 'typo' })
    renderButton()
    await screen.findByRole('button', { name: /^Flagged/ })
    await act(() => store.deleteFlag('q-1.1-001'))
    expect(await screen.findByRole('button', { name: 'Flag this item' })).toBeInTheDocument()
  })

  it('re-seeds an untouched dialog when the stored flag changes', async () => {
    await store.saveFlag('q-1.1-001', { reason: 'typo', note: 'one' })
    const user = userEvent.setup()
    renderButton()
    await user.click(await screen.findByRole('button', { name: /^Flagged/ }))
    await act(() => store.saveFlag('q-1.1-001', { reason: 'unclear', note: 'two' }))
    await waitFor(() => expect(screen.getByLabelText(/Note/)).toHaveValue('two'))
    expect(screen.getByLabelText('Reason')).toHaveValue('unclear')
  })

  it('keeps what the user typed when the stored flag changes', async () => {
    await store.saveFlag('q-1.1-001', { reason: 'typo', note: 'one' })
    const user = userEvent.setup()
    renderButton()
    await user.click(await screen.findByRole('button', { name: /^Flagged/ }))
    await user.type(screen.getByLabelText(/Note/), ' mine')
    await act(() => store.saveFlag('q-1.1-001', { reason: 'unclear', note: 'two' }))
    await waitFor(() =>
      expect(store.get('flags', 'q-1.1-001')).resolves.toMatchObject({ note: 'two' }),
    )
    expect(screen.getByLabelText(/Note/)).toHaveValue('one mine')
  })

  it('does not reopen a flag resolved elsewhere when updating, and keeps createdAt', async () => {
    const first = await store.saveFlag('q-1.1-001', { reason: 'typo', note: 'one' })
    const user = userEvent.setup()
    renderButton()
    await user.click(await screen.findByRole('button', { name: /^Flagged/ }))
    // Editing the open flag keeps its createdAt.
    await user.type(screen.getByLabelText(/Note/), ' more')
    await user.click(screen.getByRole('button', { name: 'Update flag' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await store.get('flags', 'q-1.1-001')).toMatchObject({
      note: 'one more',
      createdAt: first.createdAt,
    })

    // Resolved elsewhere while the dialog is open: Save now means "flag afresh", asked explicitly.
    await user.click(await screen.findByRole('button', { name: /^Flagged/ }))
    await act(() => store.setFlagResolved('q-1.1-001', true))
    expect(await screen.findByRole('button', { name: 'Save flag' })).toBeInTheDocument()
    expect((await store.get('flags', 'q-1.1-001'))?.resolved).toBe(true)
    // The store itself refuses a blind edit of a settled flag.
    await expect(
      store.saveFlag('q-1.1-001', { reason: 'typo' }, { onlyIfOpen: true }),
    ).rejects.toThrow(RangeError)
    expect((await store.get('flags', 'q-1.1-001'))?.resolved).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Save flag' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await store.get('flags', 'q-1.1-001'))?.resolved).toBe(false)
  })

  it('traps focus, closes on Escape and returns focus to the button', async () => {
    const user = userEvent.setup()
    renderButton()
    const opener = await screen.findByRole('button', { name: 'Flag this item' })
    await user.click(opener)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByLabelText('Reason')).toHaveFocus()

    await user.tab({ shift: true }) // wraps to the last control
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.tab() // wraps back to the first
    expect(within(dialog).getByLabelText('Reason')).toHaveFocus()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(opener).toHaveFocus()
  })

  it('shows an error and stays open when saving fails', async () => {
    vi.spyOn(store, 'saveFlag').mockRejectedValueOnce(new Error('disk full'))
    const user = userEvent.setup()
    renderButton()
    await user.click(await screen.findByRole('button', { name: 'Flag this item' }))
    await user.click(screen.getByRole('button', { name: 'Save flag' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the flag.')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
