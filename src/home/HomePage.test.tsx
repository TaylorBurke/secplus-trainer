import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { MemoryRouter } from 'react-router-dom'
import type { Deck } from '../lib/content'
import { matchFixture } from '../lib/pbq/testing'
import { makeBank } from '../lib/quiz/testing'
import { openProgressStore } from '../lib/store'
import { ProgressStoreProvider, recordAnswer, type ProgressStore } from '../store'
import { HomePage } from './HomePage'

const NOW = new Date(2026, 5, 15, 12, 0).getTime()
const DAY = 24 * 60 * 60 * 1000

const domains = [
  {
    id: '1',
    title: 'Concepts',
    weight: 40,
    objectives: [
      { id: '1.1', title: 'Controls', topics: [] },
      { id: '1.2', title: 'Fundamentals', topics: [] },
    ],
  },
  {
    id: '2',
    title: 'Threats',
    weight: 60,
    objectives: [{ id: '2.1', title: 'Actors', topics: [] }],
  },
]
const questions = makeBank({ '1.1': 4, '1.2': 4, '2.1': 4 })
const decks: Deck[] = [
  {
    deck: 'a',
    title: 'A',
    cards: [{ id: 'c-a-001', objective: '1.1', front: 'f', back: 'b', topics: ['t'] }],
  },
]

let store: ProgressStore
beforeEach(async () => {
  localStorage.clear()
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'home-ui' })
})
afterEach(() => store.close())

function renderHome(pbqs: unknown[] = [matchFixture]) {
  return render(
    <MemoryRouter>
      <ProgressStoreProvider store={store}>
        <HomePage
          questions={questions}
          pbqs={pbqs as never}
          decks={decks}
          domains={domains as never}
          now={NOW}
        />
      </ProgressStoreProvider>
    </MemoryRouter>,
  )
}

const answer = (id: string, correct: boolean, at: number) =>
  recordAnswer(store, { questionId: id, result: { correct } }, { now: at })

describe('HomePage', () => {
  it('shows the empty state for a brand-new user', async () => {
    renderHome()
    expect(await screen.findByText('Start with a 10-question quiz')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Start a 10-question quiz' })).toHaveAttribute(
      'href',
      '/quiz?mode=all&n=10&start=1',
    )
    expect(screen.queryByText('Estimated readiness')).not.toBeInTheDocument()
    // Cards and the exam date prompt are still available.
    expect(screen.getByRole('link', { name: 'Start' })).toHaveAttribute('href', '/cards')
    expect(screen.getByText(/Set your exam date/)).toBeInTheDocument()
  })

  it('disables the weak-area action with a hint until something has been attempted', async () => {
    renderHome()
    await screen.findByText('Start with a 10-question quiz')
    expect(screen.queryByRole('link', { name: '10 weak-area questions' })).not.toBeInTheDocument()
    expect(screen.getByText(/Answer a few questions first/)).toBeInTheDocument()
  })

  it('enables the weak-area action after a miss', async () => {
    await answer('q-1.1-001', false, NOW - 1000)
    renderHome()
    expect(await screen.findByRole('link', { name: '10 weak-area questions' })).toBeInTheDocument()
  })

  it('disables the PBQ action when there are no PBQs', async () => {
    renderHome([])
    await screen.findByText('Start with a 10-question quiz')
    expect(screen.queryByRole('link', { name: /^Continue PBQs/ })).not.toBeInTheDocument()
    expect(screen.getByText(/No PBQs available yet/)).toBeInTheDocument()
  })

  it('dismisses the exam date prompt and remembers it', async () => {
    const user = userEvent.setup()
    renderHome()
    await user.click(await screen.findByRole('button', { name: 'Dismiss exam date prompt' }))
    expect(screen.queryByText(/Set your exam date/)).not.toBeInTheDocument()
    expect(localStorage.getItem('secplus.examDatePromptDismissed')).toBe('1')
  })

  it('shows the estimate, domain bars, streak, goals and weakest objectives with progress', async () => {
    await store.updateSettings({
      examDate: '2026-06-25',
      dailyGoals: { questions: 5 },
    })
    // Activity today and the two days before: a 3-day streak.
    await answer('q-1.1-001', true, NOW - 1000)
    await answer('q-1.1-002', true, NOW - 2000)
    await answer('q-1.2-001', false, NOW - DAY)
    await answer('q-2.1-001', false, NOW - 2 * DAY)
    renderHome()

    expect(await screen.findByText('Estimated readiness')).toBeInTheDocument()
    expect(screen.getByText(/not a predicted exam score/)).toBeInTheDocument()
    expect(screen.getByText(/likely range/)).toBeInTheDocument()
    expect(screen.getByText('Low confidence')).toBeInTheDocument()
    expect(screen.getByTestId('readiness-figure')).toHaveTextContent(/^\d+%$/)

    const domainList = screen.getByRole('list', { name: 'Domains' })
    expect(within(domainList).getAllByRole('progressbar')).toHaveLength(2)
    expect(within(domainList).getByText(/60% of exam/)).toBeInTheDocument()

    expect(screen.getByText('10 days to the exam')).toBeInTheDocument()
    expect(screen.getByTestId('streak')).toHaveTextContent('3 day streak')
    expect(screen.getByRole('progressbar', { name: 'Questions today' })).toHaveAttribute(
      'aria-valuenow',
      '2',
    )
    expect(screen.getByRole('progressbar', { name: 'Questions today' })).toHaveAttribute(
      'aria-valuemax',
      '5',
    )
    // An exam date is set, so no prompt.
    expect(screen.queryByText(/Set your exam date/)).not.toBeInTheDocument()

    // Weakest three, lowest first: 2.1 and 1.2 had only misses.
    const weak = screen.getAllByRole('link', { name: /^Quiz objective/ })
    expect(weak).toHaveLength(3)
    expect(weak[0]).toHaveAttribute('href', '/quiz?mode=objective&objective=1.2&n=10&start=1')
    expect(weak[1]).toHaveAttribute('href', '/quiz?mode=objective&objective=2.1&n=10&start=1')

    expect(screen.getAllByRole('link', { name: /^Review cards for objective/ })[0]).toHaveAttribute(
      'href',
      '/cards?objective=1.2',
    )
    expect(screen.getByRole('link', { name: '10 weak-area questions' })).toHaveAttribute(
      'href',
      '/quiz?mode=weak&n=10&start=1',
    )
    expect(screen.getByRole('link', { name: /^Continue PBQs/ })).toHaveAttribute('href', '/pbq')
  })

  it('derives a question target from the exam date when no goal is set', async () => {
    await store.updateSettings({ examDate: '2026-06-16' })
    await answer('q-1.1-001', true, NOW)
    renderHome()
    // 11 questions not yet answered correctly over 1 day: floor of 10 applies below, 11 here.
    const bar = await screen.findByRole('progressbar', { name: 'Questions today' })
    expect(bar).toHaveAttribute('aria-valuemax', '11')
  })

  it('shows exam day and a passed exam date', async () => {
    await store.updateSettings({ examDate: '2026-06-15' })
    await answer('q-1.1-001', true, NOW)
    const first = renderHome()
    expect(await screen.findByText('Exam day')).toBeInTheDocument()
    first.unmount()
    await store.updateSettings({ examDate: '2026-06-10' })
    renderHome()
    expect(await screen.findByText('Exam date has passed')).toBeInTheDocument()
  })

  it('notes a streak that is waiting for today', async () => {
    await answer('q-1.1-001', true, NOW - DAY)
    renderHome()
    expect(await screen.findByTestId('streak')).toHaveTextContent(
      '1 day streak (study today to keep it)',
    )
  })

  it('shows the count of cards due', async () => {
    renderHome()
    await waitFor(() => expect(screen.getByText(/1 new/)).toBeInTheDocument())
  })
})
