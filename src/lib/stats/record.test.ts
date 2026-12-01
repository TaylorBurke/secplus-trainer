import { IDBFactory } from 'fake-indexeddb'
import { createRng, selectQuestions } from '../quiz'
import { makeBank } from '../quiz/testing'
import { activityTotals, localDateKey, openProgressStore, type ProgressStore } from '../store'
import { buildStats } from './attempts'
import { recordAnswer } from './record'

const T0 = new Date(2026, 0, 15, 12).getTime()
const domains = [
  { id: '1', objectives: [{ id: '1.1' }] },
  { id: '2', objectives: [{ id: '2.1' }] },
]

let open: ProgressStore[] = []

async function makeStore(dbName: string) {
  const store = await openProgressStore({ dbName, now: () => T0 })
  open.push(store)
  return store
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

afterEach(() => {
  for (const s of open) s.close()
  open = []
})

const answer = (questionId: string, correct: boolean) => ({ questionId, result: { correct } })

describe('recordAnswer', () => {
  it('records the attempt and the day’s question activity', async () => {
    const store = await makeStore('record')
    const r = await recordAnswer(store, answer('q-1.1-001', false))
    expect(r.attempts).toEqual([{ at: T0, correct: false }])
    await recordAnswer(store, answer('q-1.1-001', true), { now: T0 + 1 })
    expect((await store.get('questionProgress', 'q-1.1-001'))?.attempts).toEqual([
      { at: T0, correct: false },
      { at: T0 + 1, correct: true },
    ])
    expect(activityTotals(await store.get('activity', localDateKey(T0))).questions).toBe(2)
  })

  it('updates stats at once, and they survive a reload', async () => {
    const questions = makeBank({ '1.1': 2, '2.1': 1 })
    const store = await makeStore('reload')
    await recordAnswer(store, answer('q-1.1-001', true))
    await recordAnswer(store, answer('q-2.1-001', false))
    const before = buildStats({
      questions,
      domains,
      progress: await store.list('questionProgress'),
    })
    expect(before.byObjective.get('1.1')).toMatchObject({ attempts: 1, accuracy: 1, coverage: 0.5 })
    expect(before.byObjective.get('2.1')).toMatchObject({ attempts: 1, accuracy: 0, coverage: 1 })

    store.close()
    const reopened = await makeStore('reload')
    const after = buildStats({
      questions,
      domains,
      progress: await reopened.list('questionProgress'),
    })
    expect(after).toEqual(before)
    expect(activityTotals(await reopened.get('activity', localDateKey(T0))).questions).toBe(2)
  })

  it('feeds the weak filter, which puts the low-accuracy objective first', async () => {
    // Every question is answered once wrong and once right (50% each), but
    // objective 1.1's other questions are always right and 2.1's always wrong.
    const questions = makeBank({ '1.1': 4, '2.1': 4 })
    const store = await makeStore('weak')
    await recordAnswer(store, answer('q-1.1-001', false))
    await recordAnswer(store, answer('q-1.1-001', true))
    await recordAnswer(store, answer('q-2.1-001', false))
    await recordAnswer(store, answer('q-2.1-001', true))
    for (const n of ['002', '003', '004']) {
      await recordAnswer(store, answer(`q-1.1-${n}`, true))
      await recordAnswer(store, answer(`q-2.1-${n}`, false))
    }
    const progress = await store.list('questionProgress')

    const stats = buildStats({ questions, domains, progress })
    expect(stats.byObjective.get('2.1')!.recentAccuracy!).toBeLessThan(
      stats.byObjective.get('1.1')!.recentAccuracy!,
    )

    // Asking for one question picks a 2.1 question, whatever the seed.
    for (const seed of [1, 2, 3, 4, 5]) {
      const { questions: picked } = selectQuestions({
        questions,
        filter: { kind: 'weak' },
        length: 1,
        progress,
        rng: createRng(seed),
      })
      expect(picked[0].objective).toBe('2.1')
    }
    // And the 50% question in the weak objective ranks above the 50% one in the strong objective.
    const { questions: all } = selectQuestions({
      questions,
      filter: { kind: 'weak' },
      length: 4,
      progress,
      rng: createRng(1),
    })
    expect(all.map((q) => q.id).sort()).toEqual([
      'q-2.1-001',
      'q-2.1-002',
      'q-2.1-003',
      'q-2.1-004',
    ])
  })
})
