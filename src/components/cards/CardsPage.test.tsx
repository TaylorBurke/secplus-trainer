import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { review } from '../../lib/cards'
import type { Deck } from '../../lib/content'
import { openProgressStore } from '../../lib/store'
import { ProgressStoreProvider, type ProgressStore } from '../../store'
import { CardsPage } from './CardsPage'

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

let store: ProgressStore

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'cards-ui' })
})

afterEach(() => store.close())

function renderPage(d: Deck[] = decks) {
  return render(
    <ProgressStoreProvider store={store}>
      <CardsPage decks={d} objectiveTitles={new Map([['1.1', 'Compare controls']])} />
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
    expect(screen.getByText(/Your next review is due in/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Study All due' })).toBeDisabled()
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

  it('ends with a summary, updates the picker counts and allows undo', async () => {
    const user = await startAll()
    await user.keyboard(' 3')
    await screen.findByText('Card 2 of 3')
    await user.keyboard(' 3')
    await screen.findByText('Card 3 of 3')
    await user.keyboard(' 1')
    await screen.findByText('Session complete')
    expect(screen.getByText('You reviewed 3 cards.')).toBeInTheDocument()
    expect(screen.getByText(/Next review is due in/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Undo last grade' }))
    await screen.findByText('Card 3 of 3')
    await user.keyboard('4')
    await screen.findByText('Session complete')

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
    expect((await store.get('cardProgress', 'c-alpha-001'))?.fsrs).toMatchObject({ reps: 1 })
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
  })
})
