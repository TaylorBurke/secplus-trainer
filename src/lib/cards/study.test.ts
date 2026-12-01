import { IDBFactory } from 'fake-indexeddb'
import type { Deck } from '../content/assemble'
import { activityTotals, localDateKey, openProgressStore, type ProgressStore } from '../store'
import { review, type CardGrade } from './scheduler'
import { parseStoredState } from './state'
import {
  CardChangedError,
  CardReviewInProgressError,
  cardCounts,
  dueQueue,
  getNewCardLimit,
  rateCard,
} from './study'

const T0 = new Date(2026, 0, 15, 12).getTime()
const DAY = 24 * 60 * 60 * 1000

const decks: Deck[] = [
  {
    deck: 'ports',
    title: 'Ports',
    cards: ['001', '002', '003'].map((n) => ({
      id: `c-ports-${n}`,
      objective: '3.2',
      front: `front ${n}`,
      back: `back ${n}`,
    })),
  },
]

let open: ProgressStore[] = []
let t = T0

async function makeStore(dbName: string) {
  const store = await openProgressStore({ dbName, now: () => t })
  open.push(store)
  return store
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  t = T0
})

afterEach(() => {
  for (const s of open) s.close()
  open = []
})

describe('rateCard', () => {
  it('saves the next state and counts the review in today’s activity', async () => {
    const store = await makeStore('rate')
    const first = await rateCard(store, 'c-ports-001', 'good', { now: T0 })
    expect(first.previous).toBeUndefined()
    expect(first.next).toEqual(review(undefined, 'good', T0))
    expect(parseStoredState((await store.get('cardProgress', 'c-ports-001'))?.fsrs)).toEqual(
      first.next,
    )

    const at = first.next.due
    const second = await rateCard(store, 'c-ports-001', 'again', { now: at })
    expect(second.previous).toEqual(first.next)
    expect(second.next).toEqual(review(first.next, 'again', at))
    expect(second.record.fsrs).toEqual(second.next)

    const activity = await store.get('activity', localDateKey(T0))
    expect(activityTotals(activity).cards).toBe(2)
  })

  it('starts a malformed stored state over as a new card', async () => {
    const store = await makeStore('malformed')
    await store.saveCardProgress('c-ports-001', { due: 'tomorrow' })
    const r = await rateCard(store, 'c-ports-001', 'good', { now: T0 })
    expect(r.previous).toBeUndefined()
    expect(r.next.reps).toBe(1)
  })

  it('applies a double tap once: the second call is rejected while the first runs', async () => {
    const store = await makeStore('double')
    const [a, b] = await Promise.allSettled([
      rateCard(store, 'c-ports-001', 'good', { now: T0 }),
      rateCard(store, 'c-ports-001', 'good', { now: T0 }),
    ])
    expect(a.status).toBe('fulfilled')
    expect(b.status).toBe('rejected')
    expect((b as PromiseRejectedResult).reason).toBeInstanceOf(CardReviewInProgressError)
    const stored = parseStoredState((await store.get('cardProgress', 'c-ports-001'))?.fsrs)
    expect(stored?.reps).toBe(1)
    expect(activityTotals(await store.get('activity', localDateKey(T0))).cards).toBe(1)

    // Different cards are not blocked by each other, and the lock is released.
    await Promise.all([
      rateCard(store, 'c-ports-002', 'good', { now: T0 }),
      rateCard(store, 'c-ports-003', 'good', { now: T0 }),
    ])
    await rateCard(store, 'c-ports-001', 'good', { now: stored!.due })
    expect(activityTotals(await store.get('activity', localDateKey(T0))).cards).toBe(4)
  })

  it('rejects a grade when the card changed since it was shown, writing nothing', async () => {
    const store = await makeStore('stale')
    const shown = (await dueQueue(store, decks, { now: T0 })).new[0]
    expect(shown.state).toBeUndefined()
    // Graded once (e.g. in another tab)…
    await rateCard(store, shown.card.id, 'good', { now: T0, expected: shown.state ?? null })
    const before = await store.get('cardProgress', shown.card.id)
    // …so the same grade sent again from the stale screen is refused.
    await expect(
      rateCard(store, shown.card.id, 'good', { now: T0 + 1, expected: shown.state ?? null }),
    ).rejects.toBeInstanceOf(CardChangedError)
    expect(await store.get('cardProgress', shown.card.id)).toEqual(before)
    expect(activityTotals(await store.get('activity', localDateKey(T0))).cards).toBe(1)

    // With the current state it goes through.
    const current = parseStoredState(before?.fsrs)!
    const r = await rateCard(store, shown.card.id, 'good', { now: current.due, expected: current })
    expect(r.previous).toEqual(current)
  })

  it('guards a new card when the queue item state is passed as is (undefined)', async () => {
    const store = await makeStore('stale-new')
    const shown = (await dueQueue(store, decks, { now: T0 })).new[0]
    await rateCard(store, shown.card.id, 'good', { now: T0, expected: shown.state })
    await expect(
      rateCard(store, shown.card.id, 'good', { now: T0 + 1, expected: shown.state }),
    ).rejects.toBeInstanceOf(CardChangedError)
  })

  it('applies a grade sent from two tabs once', async () => {
    const tabA = await makeStore('tabs')
    const tabB = await makeStore('tabs')
    const shown = (await dueQueue(tabA, decks, { now: T0 })).new[0]
    const results = await Promise.allSettled([
      rateCard(tabA, shown.card.id, 'good', { now: T0, expected: shown.state }),
      rateCard(tabB, shown.card.id, 'good', { now: T0, expected: shown.state }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(failed.reason).toBeInstanceOf(CardChangedError)
    const stored = parseStoredState((await tabB.get('cardProgress', shown.card.id))?.fsrs)
    expect(stored?.reps).toBe(1)
    expect(activityTotals(await tabA.get('activity', localDateKey(T0))).cards).toBe(1)
  })

  it('writes neither state nor activity when grading fails, so a retry applies once', async () => {
    const store = await makeStore('retry')
    await expect(
      rateCard(store, 'c-ports-001', 'perfect' as CardGrade, { now: T0 }),
    ).rejects.toThrow(RangeError)
    expect(await store.get('cardProgress', 'c-ports-001')).toBeUndefined()
    expect(await store.get('activity', localDateKey(T0))).toBeUndefined()

    await rateCard(store, 'c-ports-001', 'good', { now: T0 })
    expect(activityTotals(await store.get('activity', localDateKey(T0))).cards).toBe(1)
  })
})

describe('getNewCardLimit', () => {
  const withSettings = (newCardLimit: unknown) =>
    ({ getSettings: async () => ({ newCardLimit }) }) as unknown as ProgressStore

  it.each([undefined, -1, 1.5, NaN, Infinity, '5'])('falls back to 20 for %s', async (v) => {
    expect(await getNewCardLimit(withSettings(v))).toBe(20)
  })

  it('keeps a valid limit, including 0', async () => {
    expect(await getNewCardLimit(withSettings(0))).toBe(0)
    expect(await getNewCardLimit(withSettings(35))).toBe(35)
  })
})

describe('undo', () => {
  it('puts a first review back to new by saving null, and it survives export/import', async () => {
    const store = await makeStore('undo')
    await store.updateSettings({ newCardLimit: 1 })
    const { previous } = await rateCard(store, 'c-ports-001', 'good', { now: T0 })
    await store.saveCardProgress('c-ports-001', previous ?? null)

    const q = await dueQueue(store, decks, { now: T0 + 1000 })
    expect(q.new.map((i) => i.card.id)).toEqual(['c-ports-001'])

    const restored = await makeStore('undo-restored')
    await restored.importAll(JSON.parse(JSON.stringify(await store.exportAll())))
    expect(await cardCounts(restored, decks, { now: T0 + 1000 })).toEqual({
      due: 0,
      newAvailable: 1,
      reviewedToday: 0,
    })
    const again = await rateCard(restored, 'c-ports-001', 'good', { now: T0 + 2000 })
    expect(again.previous).toBeUndefined()
    expect(again.next.firstReview).toBe(T0 + 2000)
  })

  it('restores a previously reviewed state, and it survives export/import', async () => {
    const store = await makeStore('undo-reviewed')
    const first = await rateCard(store, 'c-ports-001', 'good', { now: T0 })
    const at = first.next.due
    const second = await rateCard(store, 'c-ports-001', 'again', { now: at })
    expect(second.previous).toEqual(first.next)

    // Undo the second grade.
    await store.saveCardProgress('c-ports-001', second.previous ?? null)
    const restoredHere = parseStoredState((await store.get('cardProgress', 'c-ports-001'))?.fsrs)
    expect(restoredHere).toEqual(first.next)
    const q = await dueQueue(store, decks, { now: at })
    expect(q.due.map((i) => i.card.id)).toEqual(['c-ports-001'])
    expect(q.due[0].state).toEqual(first.next)

    const copy = await makeStore('undo-reviewed-copy')
    await copy.importAll(JSON.parse(JSON.stringify(await store.exportAll())))
    expect(await copy.list('cardProgress')).toEqual(await store.list('cardProgress'))

    // Re-grading from the restored state gives the same result on both copies.
    const a = await rateCard(store, 'c-ports-001', 'good', { now: at, expected: first.next })
    const b = await rateCard(copy, 'c-ports-001', 'good', { now: at, expected: first.next })
    expect(a.previous).toEqual(first.next)
    expect(b.next).toEqual(a.next)
    expect(a.next).toEqual(review(first.next, 'good', at))
  })
})

describe('queue and counts from the store', () => {
  it('uses the new-card limit from settings, defaulting to 20', async () => {
    const store = await makeStore('limit')
    expect(await getNewCardLimit(store)).toBe(20)
    await store.updateSettings({ newCardLimit: 2 })
    expect(await getNewCardLimit(store)).toBe(2)

    let q = await dueQueue(store, decks, { now: T0 })
    expect(q.new.map((i) => i.card.id)).toEqual(['c-ports-001', 'c-ports-002'])

    await rateCard(store, 'c-ports-001', 'easy', { now: T0 })
    q = await dueQueue(store, decks, { now: T0 + 1000 })
    expect(q.new.map((i) => i.card.id)).toEqual(['c-ports-002'])
    expect(await cardCounts(store, decks, { now: T0 + 1000 })).toEqual({
      due: 0,
      newAvailable: 1,
      reviewedToday: 1,
    })

    // An explicit limit overrides settings.
    q = await dueQueue(store, decks, { now: T0 + 1000, newLimit: 5 })
    expect(q.new).toHaveLength(2)
  })

  it('shows a reviewed card as due once its time comes', async () => {
    const store = await makeStore('due')
    const { next } = await rateCard(store, 'c-ports-002', 'good', { now: T0 })
    expect((await dueQueue(store, decks, { now: next.due - 1 })).due).toEqual([])
    const q = await dueQueue(store, decks, { now: next.due, deck: 'ports' })
    expect(q.due.map((i) => i.card.id)).toEqual(['c-ports-002'])
    expect(q.due[0].state).toEqual(next)
  })
})

describe('export and import', () => {
  it('round-trips scheduler state unchanged, and scheduling carries on identically', async () => {
    const store = await makeStore('source')
    let at = T0
    for (const grade of ['good', 'good', 'good', 'again', 'good'] as const) {
      const { next } = await rateCard(store, 'c-ports-001', grade, { now: at })
      at = next.due
    }
    await rateCard(store, 'c-ports-002', 'hard', { now: T0 })
    t = at
    const before = await store.list('cardProgress')

    const blob = JSON.parse(JSON.stringify(await store.exportAll())) as unknown
    const restored = await makeStore('restored')
    await restored.importAll(blob)
    const after = await restored.list('cardProgress')
    expect(after).toEqual(before)

    const later = at + 5 * DAY
    const a = await rateCard(store, 'c-ports-001', 'good', { now: later })
    const b = await rateCard(restored, 'c-ports-001', 'good', { now: later })
    expect(b.previous).toEqual(a.previous)
    expect(b.next).toEqual(a.next)
    expect(await cardCounts(restored, decks, { now: later })).toEqual(
      await cardCounts(store, decks, { now: later }),
    )
  })
})
