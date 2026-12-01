import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import type { Deck } from '../../lib/content'
import { openProgressStore } from '../../lib/store'
import { ProgressStoreProvider, type ProgressStore } from '../../store'
import { CardsPage } from './CardsPage'

const decks: Deck[] = [
  {
    deck: 'alpha',
    title: 'Alpha deck',
    cards: ['one', 'two'].map((n, i) => ({
      id: `c-alpha-00${i + 1}`,
      objective: '1.1',
      front: `Front ${n}`,
      back: `Back ${n}`,
      topics: ['Topic'],
    })),
  },
]

vi.mock('../../sync', () => ({ requestSync: vi.fn() }))

let store: ProgressStore

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'cards-swipe' })
})
afterEach(() => store.close())

async function start() {
  const user = userEvent.setup()
  render(
    <ProgressStoreProvider store={store}>
      <CardsPage decks={decks} objectiveTitles={new Map()} />
    </ProgressStoreProvider>,
  )
  await user.click(await screen.findByRole('button', { name: 'Study All due' }))
  await screen.findByText('Card 1 of 2')
  return user
}

function swipe(el: HTMLElement, dx: number, dy = 0, pointerType = 'touch') {
  fireEvent.pointerDown(el, { pointerId: 1, pointerType, clientX: 200, clientY: 200 })
  fireEvent.pointerMove(el, { pointerId: 1, pointerType, clientX: 200 + dx, clientY: 200 + dy })
  fireEvent.pointerUp(el, { pointerId: 1, pointerType, clientX: 200 + dx, clientY: 200 + dy })
}

describe('swipe to grade', () => {
  it('grades Good on a right swipe once the answer is shown', async () => {
    const user = await start()
    await user.keyboard(' ')
    swipe(screen.getByTestId('flashcard'), 120)
    await screen.findByText('Card 2 of 2')
    expect((await store.get('cardProgress', 'c-alpha-001'))?.fsrs).toMatchObject({ reps: 1 })
  })

  it('grades Again on a left swipe and the buttons still work', async () => {
    const user = await start()
    await user.keyboard(' ')
    swipe(screen.getByTestId('flashcard'), -120)
    await screen.findByText('Card 2 of 2')
    expect(await store.get('cardProgress', 'c-alpha-001')).toBeDefined()
    await user.keyboard(' ')
    await user.click(screen.getByRole('button', { name: /Good/ }))
    await screen.findByText('Session complete')
  })

  it('shows a hint while dragging', async () => {
    const user = await start()
    await user.keyboard(' ')
    const el = screen.getByTestId('flashcard')
    fireEvent.pointerDown(el, { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 200 })
    fireEvent.pointerMove(el, { pointerId: 1, pointerType: 'touch', clientX: 150, clientY: 200 })
    expect(screen.getByTestId('swipe-hint')).toHaveTextContent('Again')
    fireEvent.pointerCancel(el, { pointerId: 1, pointerType: 'touch' })
    expect(screen.queryByTestId('swipe-hint')).not.toBeInTheDocument()
  })

  it('ignores short, vertical, mouse and pre-reveal swipes', async () => {
    const user = await start()
    const el = screen.getByTestId('flashcard')
    swipe(el, 150) // answer hidden
    await user.keyboard(' ')
    swipe(el, 30)
    swipe(el, 120, 120)
    swipe(el, 150, 0, 'mouse')
    expect(screen.getByText('Card 1 of 2')).toBeInTheDocument()
    expect(await store.get('cardProgress', 'c-alpha-001')).toBeUndefined()
  })
})
