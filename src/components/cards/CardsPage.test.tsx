import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { review } from '../../lib/cards'
import type { Deck } from '../../lib/content'
import { openProgressStore } from '../../lib/store'
import { ProgressStoreProvider, type ProgressStore } from '../../store'
import { CardsPage } from './CardsPage'
import { ReviewSession } from './ReviewSession'

const card = (id: string, objective: string, front: string) => ({
  id,
  objective,
  front,
  back: `Answer to ${front}`,
  topics: ['Topic'],
})

const decks: Deck[] = [
  {
    deck: 'alpha',
    title: 'Alpha deck',
    cards: [card('c-alpha-001', '1.1', 'Alpha one'), card('c-alpha-002', '1.1', 'Alpha two')],
  },
  { deck: 'beta', title: 'Beta deck', cards: [card('c-beta-001', '2.2', 'Beta one')] },
]

const { requestSync } = vi.hoisted(() => ({ requestSync: vi.fn() }))
vi.mock('../../sync', () => ({ requestSync }))

let store: ProgressStore

beforeEach(async () => {
  requestSync.mockClear()
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'cards-ui' })
})

afterEach(() => store.close())

function renderPage(d: Deck[] = decks, initialObjective?: string) {
  return render(
    <ProgressStoreProvider store={store}>
      <CardsPage
        decks={d}
        objectiveTitles={new Map([['1.1', 'Compare controls']])}
        initialObjective={initialObjective}
      />
    </ProgressStoreProvider>,
  )
}

async function startAll() {
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Study All due' }))
  await screen.findByText('Card 1 of 3')
  return user
}

function tallies() {
  const list = screen.getByRole('list', { name: 'Grades given' })
  return Object.fromEntries(
    within(list)
      .getAllByRole('listitem')
      .map((li) => [li.children[1].textContent, li.children[0].textContent]),
  )
}

async function startBeta() {
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Study Beta deck' }))
  await screen.findByText('Card 1 of 1')
  return user
}

describe('deck picker', () => {
  it('shows due and new counts per deck and for all due', async () => {
    const past = Date.now() - 3 * 86_400_000
    await store.saveCardProgress('c-alpha-001', review(undefined, 'good', past - 86_400_000 * 5))
    renderPage()
    expect(await screen.findByTestId('all-new')).toHaveTextContent('2 new')
    expect(screen.getByTestId('all-due')).toHaveTextContent('1 due')
    expect(screen.getByTestId('alpha-due')).toHaveTextContent('1 due')
    expect(screen.getByTestId('alpha-new')).toHaveTextContent('1 new')
    expect(screen.getByTestId('beta-new')).toHaveTextContent('1 new')
    expect(screen.getByRole('option', { name: '1.1 Compare controls' })).toBeInTheDocument()
  })

  it('narrows the counts by objective', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('all-new')
    await user.selectOptions(screen.getByLabelText('Objective'), '2.2')
    expect(screen.getByTestId('all-new')).toHaveTextContent('1 new')
    expect(screen.getByTestId('alpha-new')).toHaveTextContent('0 new')
    expect(screen.getByRole('button', { name: 'Study Alpha deck' })).toBeDisabled()
  })

  it('shows an empty state when nothing is due', async () => {
    const future = review(undefined, 'easy', Date.now())
    await store.saveCardProgress('c-beta-001', future)
    renderPage([decks[1]])
    expect(await screen.findByText('Nothing due right now')).toBeInTheDocument()
    expect(screen.getByText(/Next review is due in/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Study All due' })).toBeDisabled()
  })
})

describe('starting a session', () => {
  it('passes the deck filter from a deck row', async () => {
    await startBeta()
    expect(screen.getByText('Beta one')).toBeInTheDocument()
    expect(screen.queryByText('Alpha one')).not.toBeInTheDocument()
  })

  it('passes the objective filter', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.selectOptions(await screen.findByLabelText('Objective'), '1.1')
    await user.click(screen.getByRole('button', { name: 'Study All due' }))
    await screen.findByText('Card 1 of 2')
  })

  it('shows an error and keeps the Study buttons usable if loading fails', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('list', { name: 'Decks' })
    const spy = vi.spyOn(store, 'getSettings').mockRejectedValueOnce(new Error('boom'))
    await user.click(screen.getByRole('button', { name: 'Study Alpha deck' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load the cards: boom/)
    expect(screen.getByRole('button', { name: 'Study Alpha deck' })).toBeEnabled()
    spy.mockRestore()
    await user.click(screen.getByRole('button', { name: 'Study Alpha deck' }))
    await screen.findByText('Card 1 of 2')
  })

  it('says so when there are no cards for the selection', async () => {
    renderPage([])
    expect(await screen.findByText('Nothing due right now')).toBeInTheDocument()
    expect(screen.getByText('There are no cards to review for this selection.')).toBeInTheDocument()
  })

  it('refreshes the due counts while the picker is open', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    try {
      const base = Date.now()
      const soon = { ...review(undefined, 'good', base), due: base + 60_000 }
      await store.saveCardProgress('c-beta-001', soon)
      renderPage([decks[1]])
      await screen.findByRole('list', { name: 'Decks' })
      expect(screen.getByTestId('beta-due')).toHaveTextContent('0 due')
      await act(() => vi.advanceTimersByTimeAsync(61_000))
      await waitFor(() => expect(screen.getByTestId('beta-due')).toHaveTextContent('1 due'))
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('review session', () => {
  it('flips the card, shows the intervals, grades and persists', async () => {
    const user = await startAll()
    expect(screen.getByText('Alpha one')).toBeInTheDocument()
    expect(screen.queryByText('Answer to Alpha one')).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Grade this card' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Show answer/ }))
    expect(screen.getByText('Answer to Alpha one')).toBeInTheDocument()
    const group = screen.getByRole('group', { name: 'Grade this card' })
    const buttons = within(group).getAllByRole('button')
    expect(buttons).toHaveLength(4)
    for (const b of buttons) expect(b).toHaveTextContent(/\d+[mhd]|<1m/)

    await user.click(within(group).getByRole('button', { name: /Good/ }))
    await screen.findByText('Card 2 of 3')
    const saved = await store.get('cardProgress', 'c-alpha-001')
    expect(saved?.fsrs).toMatchObject({ reps: 1 })
    expect(screen.getByRole('progressbar', { name: 'Session progress' })).toHaveAttribute(
      'aria-valuenow',
      '1',
    )
  })

  it('flips on a tap of the card', async () => {
    const user = await startAll()
    await user.click(screen.getByTestId('flashcard'))
    expect(screen.getByText('Answer to Alpha one')).toBeInTheDocument()
  })

  it('supports Space to reveal and 1 to 4 to grade', async () => {
    const user = await startAll()
    await user.keyboard('1')
    expect(screen.queryByText('Answer to Alpha one')).not.toBeInTheDocument()
    await user.keyboard(' ')
    expect(screen.getByText('Answer to Alpha one')).toBeInTheDocument()
    await user.keyboard('4')
    await screen.findByText('Card 2 of 3')
    await user.keyboard(' 1')
    await screen.findByText('Card 3 of 3')
    const again = await store.get('cardProgress', 'c-alpha-002')
    expect(again?.fsrs).toMatchObject({ lapses: 0, reps: 1 })
    const easy = await store.get('cardProgress', 'c-alpha-001')
    expect(easy?.fsrs).toMatchObject({ reps: 1 })
  })

  it('undoes the last grade and restores the card', async () => {
    const user = await startAll()
    await user.keyboard(' 3')
    await screen.findByText('Card 2 of 3')
    expect((await store.get('cardProgress', 'c-alpha-001'))?.fsrs).not.toBeNull()

    await user.click(screen.getByRole('button', { name: 'Undo last grade' }))
    await screen.findByText('Card 1 of 3')
    expect(screen.getByText('Answer to Alpha one')).toBeInTheDocument()
    await waitFor(async () =>
      expect((await store.get('cardProgress', 'c-alpha-001'))?.fsrs ?? null).toBeNull(),
    )
    expect(screen.queryByRole('button', { name: 'Undo last grade' })).not.toBeInTheDocument()

    // The card can be graded again after an undo.
    await user.keyboard('3')
    await screen.findByText('Card 2 of 3')
  })

  it('U undoes the last grade from the keyboard', async () => {
    const user = await startAll()
    await user.keyboard('u') // nothing to undo yet
    expect(screen.getByText('Card 1 of 3')).toBeInTheDocument()
    await user.keyboard(' 3')
    await screen.findByText('Card 2 of 3')
    await user.keyboard('u')
    await screen.findByText('Card 1 of 3')
    expect(screen.getByText('Answer to Alpha one')).toBeInTheDocument()
  })

  it('ends with a summary, updates the picker counts and allows undo', async () => {
    const user = await startAll()
    await user.keyboard(' 3')
    await screen.findByText('Card 2 of 3')
    await user.keyboard(' 3')
    await screen.findByText('Card 3 of 3')
    expect(requestSync).not.toHaveBeenCalled()
    await user.keyboard(' 1')
    await screen.findByText('Session complete')
    expect(requestSync).toHaveBeenCalledTimes(1)
    expect(screen.getByText('You reviewed 3 cards.')).toBeInTheDocument()
    expect(screen.getByText(/Next review is due in/)).toBeInTheDocument()
    expect(tallies()).toEqual({ Again: '1', Hard: '0', Good: '2', Easy: '0' })

    await user.click(screen.getByRole('button', { name: 'Undo last grade' }))
    await screen.findByText('Card 3 of 3')
    await user.keyboard('4')
    await screen.findByText('Session complete')
    expect(tallies()).toEqual({ Again: '0', Hard: '0', Good: '2', Easy: '1' })

    await user.click(screen.getByRole('button', { name: 'Back to decks' }))
    expect(await screen.findByText('Nothing due right now')).toBeInTheDocument()
    expect(screen.getByTestId('all-new')).toHaveTextContent('0 new')
    expect(screen.getByTestId('all-due')).toHaveTextContent('0 due')
  })

  it('skips a card that was graded elsewhere since it was shown', async () => {
    const user = await startAll()
    await user.keyboard(' ')
    await store.saveCardProgress('c-alpha-001', review(undefined, 'again', Date.now()))
    await user.keyboard('3')
    expect(await screen.findByRole('status')).toHaveTextContent(/already graded/)
    await screen.findByText('Card 2 of 3')
    // The other tab's grade was not overwritten.
    expect((await store.get('cardProgress', 'c-alpha-001'))?.fsrs).toMatchObject({ reps: 1 })
  })

  it('ignores a second grade while the first is being saved', async () => {
    const user = await startAll()
    await user.keyboard(' ')
    const good = screen.getByRole('button', { name: /Good/ })
    await Promise.all([user.click(good), user.click(good)])
    await screen.findByText('Card 2 of 3')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect((await store.get('cardProgress', 'c-alpha-001'))?.fsrs).toMatchObject({ reps: 1 })
  })

  it('shows an error when undo fails, keeping the tally and the undo button', async () => {
    const user = await startBeta()
    await user.keyboard(' 3')
    await screen.findByText('Session complete')
    const spy = vi.spyOn(store, 'saveCardProgress').mockRejectedValueOnce(new Error('disk full'))
    await user.click(screen.getByRole('button', { name: 'Undo last grade' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not undo: disk full/)
    expect(screen.getByText('Session complete')).toBeInTheDocument()
    expect(tallies().Good).toBe('1')
    expect((await store.get('cardProgress', 'c-beta-001'))?.fsrs).toMatchObject({ reps: 1 })
    spy.mockRestore()

    await user.click(screen.getByRole('button', { name: 'Undo last grade' }))
    await screen.findByText('Card 1 of 1')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('skips undo if the card changed elsewhere since it was graded', async () => {
    const user = await startBeta()
    await user.keyboard(' 3')
    await screen.findByText('Session complete')
    const other = review(undefined, 'easy', Date.now())
    await store.saveCardProgress('c-beta-001', other)
    await user.click(screen.getByRole('button', { name: 'Undo last grade' }))
    expect(await screen.findByRole('status')).toHaveTextContent(/undo was skipped/)
    expect(screen.getByText('Session complete')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Undo last grade' })).not.toBeInTheDocument()
    expect((await store.get('cardProgress', 'c-beta-001'))?.fsrs).toEqual(other)
  })

  it('shows an error and stays on the card if saving fails', async () => {
    const user = await startAll()
    await user.keyboard(' ')
    const spy = vi.spyOn(store, 'reviewCardProgress').mockRejectedValueOnce(new Error('disk full'))
    await user.keyboard('3')
    expect(await screen.findByRole('alert')).toHaveTextContent(/disk full/)
    expect(screen.getByText('Card 1 of 3')).toBeInTheDocument()
    spy.mockRestore()
    await user.keyboard('3')
    await screen.findByText('Card 2 of 3')
  })

  it('leaves the session with End session', async () => {
    const user = await startAll()
    await user.click(screen.getByRole('button', { name: 'End session' }))
    expect(await screen.findByRole('list', { name: 'Decks' })).toBeInTheDocument()
    expect(requestSync).toHaveBeenCalledTimes(1)
  })
})

const idle = { due: 0, newAvailable: 0, reviewedToday: 0 }

describe('empty session', () => {
  it('shows an empty state with a way back', async () => {
    const onExit = vi.fn()
    const user = userEvent.setup()
    render(
      <ReviewSession
        store={store}
        items={[]}
        summarize={(at) => ({ counts: idle, unseen: 0, nextDue: at + 3_600_000 })}
        onExit={onExit}
      />,
    )
    expect(screen.getByText('Nothing to review')).toBeInTheDocument()
    expect(screen.getByText(/Next review is due in 1h/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back to decks' }))
    expect(onExit).toHaveBeenCalled()
  })

  it('says the new-card limit was reached when unseen cards remain', () => {
    render(
      <ReviewSession
        store={store}
        items={[]}
        summarize={() => ({ counts: idle, unseen: 2 })}
        onExit={() => {}}
      />,
    )
    expect(screen.getByText('New-card limit reached for today')).toBeInTheDocument()
    expect(screen.getByText(/2 unseen cards remain/)).toBeInTheDocument()
    expect(screen.queryByText('Nothing to review')).not.toBeInTheDocument()
  })
})

describe('timing', () => {
  const items = [{ card: decks[1].cards[0], deck: 'beta' }]

  it('grades at the time of the click and summarises at the time it finishes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const summarize = vi.fn((at: number) => ({
        counts: idle,
        unseen: 0,
        nextDue: at + 120_000,
      }))
      const user = userEvent.setup()
      render(
        <ProgressStoreProvider store={store}>
          <ReviewSession store={store} items={items} summarize={summarize} onExit={() => {}} />
        </ProgressStoreProvider>,
      )
      const shown = Date.now()
      vi.setSystemTime(shown + 30 * 60_000)
      await user.keyboard(' 3')
      await screen.findByText('Session complete')
      const later = shown + 30 * 60_000
      const saved = (await store.get('cardProgress', 'c-beta-001'))?.fsrs as {
        lastReview: number
        due: number
      }
      expect(saved.lastReview).toBe(later)
      expect(saved.due).toBeGreaterThan(later)
      expect(summarize).toHaveBeenLastCalledWith(later)
      expect(screen.getByText(/Next review is due in 2m/)).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('new-card limit', () => {
  it('tells the picker apart from nothing at all', async () => {
    await store.updateSettings({ newCardLimit: 0 })
    renderPage()
    expect(await screen.findByText('New-card limit reached for today')).toBeInTheDocument()
    expect(screen.getByText(/3 unseen cards remain/)).toBeInTheDocument()
    expect(screen.queryByText('Nothing due right now')).not.toBeInTheDocument()
  })
})

describe('undo guard', () => {
  it('still undoes when the stored state only differs in key order', async () => {
    const user = await startBeta()
    await user.keyboard(' 3')
    await screen.findByText('Session complete')
    const stored = (await store.get('cardProgress', 'c-beta-001'))!.fsrs as Record<string, never>
    await store.saveCardProgress(
      'c-beta-001',
      Object.fromEntries(Object.entries(stored).reverse()) as never,
    )
    await user.click(screen.getByRole('button', { name: 'Undo last grade' }))
    await screen.findByText('Card 1 of 1')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})

describe('initialObjective', () => {
  it('preselects the objective', async () => {
    renderPage(decks, '2.2')
    expect(await screen.findByLabelText('Objective')).toHaveValue('2.2')
    expect(screen.getByTestId('all-new')).toHaveTextContent('1 new')
  })

  it('ignores an unknown objective', async () => {
    renderPage(decks, '9.9')
    expect(await screen.findByLabelText('Objective')).toHaveValue('')
  })
})

describe('flagging a card', () => {
  it('offers Flag only on the back, and saves a flag', async () => {
    const user = await startAll()
    expect(screen.queryByRole('button', { name: /^Flag/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: /Show answer/ }))

    await user.click(screen.getByRole('button', { name: /^Flag/ }))
    const dialog = screen.getByRole('dialog', { name: 'Flag this item' })
    await user.click(within(dialog).getByRole('button', { name: 'Save flag' }))

    expect(await screen.findByRole('button', { name: /^Flagged/ })).toBeInTheDocument()
    const [saved] = await store.list('flags')
    expect(saved).toMatchObject({ reason: 'wrong-answer', resolved: false })
    expect(saved.id).toMatch(/^c-/)
  })
})
