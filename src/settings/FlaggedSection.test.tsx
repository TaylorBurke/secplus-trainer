import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { MemoryRouter } from 'react-router-dom'
import { openProgressStore } from '../lib/store'
import { ProgressStoreProvider, type ProgressStore } from '../store'
import { FlaggedSection } from './FlaggedSection'

const content = {
  questions: [{ id: 'q-1.1-001', objective: '1.1', stem: 'Which control detects?' }],
  cards: [{ id: 'c-2.1-001', objective: '2.1', front: 'Define phishing' }],
  pbqs: [],
}

let store: ProgressStore

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'flagged-ui', now: () => 5_000 })
})
afterEach(() => store.close())

function renderSection() {
  return render(
    <MemoryRouter>
      <ProgressStoreProvider store={store}>
        <FlaggedSection content={content} />
      </ProgressStoreProvider>
    </MemoryRouter>,
  )
}

describe('Flagged items section', () => {
  it('shows an empty state and disables export', async () => {
    renderSection()
    expect(await screen.findByText('No flagged items.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export flags' })).toBeDisabled()
  })

  it('lists flags with objective links, resolves, reopens and deletes', async () => {
    await store.saveFlag('q-1.1-001', { reason: 'wrong-answer', note: 'Key looks wrong' })
    await store.saveFlag('c-2.1-001', { reason: 'typo' })
    const user = userEvent.setup()
    renderSection()

    const list = await screen.findByRole('list', { name: 'Flagged items' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(rows[1]).getByText('Key looks wrong')).toBeInTheDocument()
    expect(within(rows[1]).getByRole('link', { name: /Objective 1.1/ })).toHaveAttribute(
      'href',
      '/quiz?objective=1.1',
    )
    expect(within(rows[0]).getByRole('link', { name: /Objective 2.1/ })).toHaveAttribute(
      'href',
      '/cards?objective=2.1',
    )

    await user.click(screen.getByRole('button', { name: 'Resolve flag on q-1.1-001' }))
    expect(await screen.findByText('Resolved')).toBeInTheDocument()
    expect((await store.get('flags', 'q-1.1-001'))?.resolved).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Reopen flag on q-1.1-001' }))
    await waitFor(() => expect(screen.queryByText('Resolved')).toBeNull())

    await user.click(screen.getByRole('button', { name: 'Delete flag on c-2.1-001' }))
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1))
    expect((await store.get('flags', 'c-2.1-001'))?.deleted).toBe(true)
  })

  it('hides deleted flags and shows an alert when an action fails', async () => {
    await store.saveFlag('q-1.1-001', { reason: 'typo' })
    await store.saveFlag('c-2.1-001', { reason: 'typo' })
    await store.deleteFlag('c-2.1-001')
    vi.spyOn(store, 'setFlagResolved').mockRejectedValueOnce(new Error('nope'))
    vi.spyOn(store, 'deleteFlag').mockRejectedValueOnce(new Error('nope'))
    const user = userEvent.setup()
    renderSection()

    const list = await screen.findByRole('list', { name: 'Flagged items' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Resolve flag on q-1.1-001' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not update that flag.')
    await user.click(screen.getByRole('button', { name: 'Delete flag on q-1.1-001' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete that flag.')
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
  })

  it('exports id, type, objective, reason, note and createdAt as JSON', async () => {
    await store.saveFlag('c-2.1-001', { reason: 'unclear', note: 'vague' })
    let blob: Blob | undefined
    URL.createObjectURL = vi.fn((b: Blob | MediaSource) => {
      blob = b as Blob
      return 'blob:flags'
    })
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const user = userEvent.setup()
    renderSection()

    const button = await screen.findByRole('button', { name: 'Export flags' })
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)

    expect(click).toHaveBeenCalled()
    expect(JSON.parse(await blob!.text())).toEqual([
      {
        id: 'c-2.1-001',
        type: 'card',
        objective: '2.1',
        reason: 'unclear',
        note: 'vague',
        createdAt: '1970-01-01T00:00:05.000Z',
        resolved: false,
      },
    ])
    click.mockRestore()
  })
})
