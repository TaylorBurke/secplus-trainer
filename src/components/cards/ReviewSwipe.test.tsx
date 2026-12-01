import { act, fireEvent, render, screen } from '@testing-library/react'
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

  it('does nothing when released after the card was already graded', async () => {
    const user = await start()
    await user.keyboard(' ')
    const el = screen.getByTestId('flashcard')
    fireEvent.pointerDown(el, { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 200 })
    fireEvent.pointerMove(el, { pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 200 })
    await user.keyboard('3')
    await screen.findByText('Card 2 of 2')
    fireEvent.pointerUp(el, { pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 200 })
    expect(screen.getByText('Card 2 of 2')).toBeInTheDocument()
    expect(await store.get('cardProgress', 'c-alpha-002')).toBeUndefined()
  })

  it('ignores pen pointers: only touch swipes grade', async () => {
    const user = await start()
    await user.keyboard(' ')
    swipe(screen.getByTestId('flashcard'), 150, 0, 'pen')
    expect(screen.getByText('Card 1 of 2')).toBeInTheDocument()
  })

  it('allows pinch-zoom before the answer, and vertical panning plus pinch-zoom once swiping is on', async () => {
    const user = await start()
    expect(screen.getByTestId('flashcard').style.touchAction).toBe('')
    await user.keyboard(' ')
    expect(screen.getByTestId('flashcard').style.touchAction).toBe('pan-y pinch-zoom')
  })

  it('Space does nothing once the session is done', async () => {
    const user = await start()
    await user.keyboard(' ')
    await user.keyboard('3')
    await screen.findByText('Card 2 of 2')
    await user.keyboard(' ')
    await user.keyboard('3')
    await screen.findByRole('heading', { name: 'Session complete' })
    expect(fireEvent.keyDown(document.body, { key: ' ' })).toBe(true) // not claimed
  })

  describe('swipe hint', () => {
    const original = window.matchMedia
    afterEach(() => {
      window.matchMedia = original
      Reflect.deleteProperty(navigator, 'maxTouchPoints')
    })
    const setCoarse = (coarse: boolean) => {
      window.matchMedia = ((q: string) => ({
        matches: coarse && q.includes('coarse'),
        media: q,
        addEventListener() {},
        removeEventListener() {},
      })) as unknown as typeof window.matchMedia
    }

    it('is shown on a coarse pointer', async () => {
      setCoarse(true)
      const user = await start()
      await user.keyboard(' ')
      expect(screen.getByText(/Swipe the card left/)).toBeInTheDocument()
    })

    it('is shown when any input is touch, even if the primary pointer is fine', async () => {
      window.matchMedia = ((q: string) => ({
        matches: q.includes('any-pointer') && q.includes('coarse'),
        media: q,
        addEventListener() {},
        removeEventListener() {},
      })) as unknown as typeof window.matchMedia
      const user = await start()
      await user.keyboard(' ')
      expect(screen.getByText(/Swipe the card left/)).toBeInTheDocument()
    })

    it('is shown when the device reports touch points', async () => {
      setCoarse(false)
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true })
      const user = await start()
      await user.keyboard(' ')
      expect(screen.getByText(/Swipe the card left/)).toBeInTheDocument()
    })

    it('follows the media query changing while the card is open', async () => {
      let listener: (() => void) | undefined
      let coarse = false
      window.matchMedia = ((q: string) => ({
        get matches() {
          return coarse && q.includes('coarse')
        },
        media: q,
        addEventListener: (_: string, l: () => void) => {
          listener = l
        },
        removeEventListener() {},
      })) as unknown as typeof window.matchMedia
      const user = await start()
      await user.keyboard(' ')
      expect(screen.queryByText(/Swipe the card left/)).not.toBeInTheDocument()
      coarse = true
      act(() => listener?.())
      expect(screen.getByText(/Swipe the card left/)).toBeInTheDocument()
    })

    it('is not shown with a fine pointer', async () => {
      setCoarse(false)
      const user = await start()
      await user.keyboard(' ')
      expect(screen.queryByText(/Swipe the card left/)).not.toBeInTheDocument()
    })
  })

  describe('motion', () => {
    const original = window.matchMedia
    afterEach(() => {
      window.matchMedia = original
    })
    const setReduced = (reduced: boolean) => {
      window.matchMedia = ((q: string) => ({
        matches: reduced && q.includes('reduce'),
        media: q,
        addEventListener() {},
        removeEventListener() {},
      })) as unknown as typeof window.matchMedia
    }
    const drag = async () => {
      const user = await start()
      await user.keyboard(' ')
      const el = screen.getByTestId('flashcard')
      fireEvent.pointerDown(el, { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 200 })
      fireEvent.pointerMove(el, { pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 200 })
      return el
    }

    it('moves the card with the finger by default', async () => {
      setReduced(false)
      expect((await drag()).style.transform).toBe('translateX(-40px)')
    })

    it('does not move the card under prefers-reduced-motion, but still hints', async () => {
      setReduced(true)
      const el = await drag()
      expect(el.style.transform).toBe('')
      expect(screen.getByTestId('swipe-hint')).toBeInTheDocument()
    })
  })
})
