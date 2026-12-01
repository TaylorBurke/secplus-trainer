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

  it('skips disabled controls when trapping focus', async () => {
    await store.saveFlag('q-1.1-001', { reason: 'typo', note: 'old' })
    vi.spyOn(store, 'deleteFlag').mockReturnValue(new Promise(() => {}))
    const user = userEvent.setup()
    renderButton()
    await user.click(await screen.findByRole('button', { name: /^Flagged/ }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: /^Remove/ })) // busy: Remove, Update disable
    const disabled = within(dialog)
      .getAllByRole('button')
      .filter((b) => (b as HTMLButtonElement).disabled)
    expect(disabled.length).toBeGreaterThan(0)
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
    const reason = within(dialog).getByLabelText('Reason')
    reason.focus()
    await user.tab({ shift: true })
    expect(cancel).toHaveFocus() // the last enabled control, not the disabled Remove
    await user.tab()
    expect(reason).toHaveFocus()
  })

  describe('backdrop click', () => {
    const backdrop = () => screen.getByRole('dialog').parentElement!
    const clickBackdrop = (user: ReturnType<typeof userEvent.setup>) =>
      user.pointer({ keys: '[MouseLeft]', target: backdrop() })

    it('closes without asking when there is no unsaved note', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
      const user = userEvent.setup()
      renderButton()
      await user.click(await screen.findByRole('button', { name: 'Flag this item' }))
      await clickBackdrop(user)
      expect(confirm).not.toHaveBeenCalled()
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('with unsaved note text, stays open when the confirm is cancelled', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
      const user = userEvent.setup()
      renderButton()
      await user.click(await screen.findByRole('button', { name: 'Flag this item' }))
      await user.type(within(screen.getByRole('dialog')).getByLabelText(/Note/), 'half a thought')
      await clickBackdrop(user)
      expect(confirm).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(within(screen.getByRole('dialog')).getByLabelText(/Note/)).toHaveValue(
        'half a thought',
      )
    })

    it('with unsaved note text, closes when the discard is confirmed', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
      const user = userEvent.setup()
      renderButton()
      await user.click(await screen.findByRole('button', { name: 'Flag this item' }))
      await user.type(within(screen.getByRole('dialog')).getByLabelText(/Note/), 'half a thought')
      await clickBackdrop(user)
      expect(confirm).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('dialog')).toBeNull()
    })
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
