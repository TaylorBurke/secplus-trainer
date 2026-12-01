import { IDBFactory } from 'fake-indexeddb'
import type { Deck } from '../content/assemble'
import { activityTotals, localDateKey, openProgressStore, type ProgressStore } from '../store'
import { review } from './scheduler'
import { parseStoredState } from './state'
import { cardCounts, dueQueue, getNewCardLimit, rateCard } from './study'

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
    const first = await rateCard(store, 'c-ports-001', 'good', T0)
    expect(first.previous).toBeUndefined()
    expect(first.next).toEqual(review(undefined, 'good', T0))
    expect(parseStoredState((await store.get('cardProgress', 'c-ports-001'))?.fsrs)).toEqual(
      first.next,
    )

    const at = first.next.due
    const second = await rateCard(store, 'c-ports-001', 'again', at)
    expect(second.previous).toEqual(first.next)
    expect(second.next).toEqual(review(first.next, 'again', at))
    expect(second.record.fsrs).toEqual(second.next)

    const activity = await store.get('activity', localDateKey(T0))
    expect(activityTotals(activity).cards).toBe(2)
  })

  it('starts a malformed stored state over as a new card', async () => {
    const store = await makeStore('malformed')
    await store.saveCardProgress('c-ports-001', { due: 'tomorrow' })
    const r = await rateCard(store, 'c-ports-001', 'good', T0)
    expect(r.previous).toBeUndefined()
    expect(r.next.reps).toBe(1)
  })
})

describe('undo', () => {
  it('puts a first review back to new by saving null, and it survives export/import', async () => {
    const store = await makeStore('undo')
    await store.updateSettings({ newCardLimit: 1 })
    const { previous } = await rateCard(store, 'c-ports-001', 'good', T0)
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
    const again = await rateCard(restored, 'c-ports-001', 'good', T0 + 2000)
    expect(again.previous).toBeUndefined()
    expect(again.next.firstReview).toBe(T0 + 2000)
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

    await rateCard(store, 'c-ports-001', 'easy', T0)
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
    const { next } = await rateCard(store, 'c-ports-002', 'good', T0)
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
      const { next } = await rateCard(store, 'c-ports-001', grade, at)
      at = next.due
    }
    await rateCard(store, 'c-ports-002', 'hard', T0)
    t = at
    const before = await store.list('cardProgress')

    const blob = JSON.parse(JSON.stringify(await store.exportAll())) as unknown
    const restored = await makeStore('restored')
    await restored.importAll(blob)
    const after = await restored.list('cardProgress')
    expect(after).toEqual(before)

    const later = at + 5 * DAY
    const a = await rateCard(store, 'c-ports-001', 'good', later)
    const b = await rateCard(restored, 'c-ports-001', 'good', later)
    expect(b.previous).toEqual(a.previous)
    expect(b.next).toEqual(a.next)
    expect(await cardCounts(restored, decks, { now: later })).toEqual(
      await cardCounts(store, decks, { now: later }),
    )
  })
})
