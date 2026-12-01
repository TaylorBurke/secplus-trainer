import { IDBFactory } from 'fake-indexeddb'
import { buildPbqStats } from '../stats/pbq'
import { activityTotals, localDateKey, openProgressStore, type ProgressStore } from '../store'
import { recordPbqResult } from './record'
import { scorePbq } from './score'
import { fixturePbqs, matchFixture } from './testing'

const T0 = new Date(2026, 0, 15, 12).getTime()

let store: ProgressStore

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'pbq-record', now: () => T0 })
})

afterEach(() => store.close())

describe('recordPbqResult', () => {
  it('records the scored attempt and the day’s PBQ activity, visible in the stats', async () => {
    const score = scorePbq(matchFixture, { placements: { lock: 'physical', fence: 'physical' } })
    expect(score).toMatchObject({ earned: 3, possible: 4 })
    const r = await recordPbqResult(store, matchFixture.id, score)
    expect(r.attempts).toEqual([{ at: T0, earned: 3, possible: 4 }])
    await recordPbqResult(store, matchFixture.id, { earned: 4, possible: 4 }, { now: T0 + 1 })

    expect(activityTotals(await store.get('activity', localDateKey(T0))).pbqs).toBe(2)
    const stats = buildPbqStats({ pbqs: fixturePbqs, progress: await store.list('pbqProgress') })
    expect(stats.byPbq.get(matchFixture.id)).toMatchObject({ attempts: 2, best: 1, last: 1 })
    expect(stats.byObjective.get(matchFixture.objective)?.scoreSum).toBeCloseTo(1.75)
  })

  it('records a zero score', async () => {
    const score = scorePbq(matchFixture, { placements: {} })
    await recordPbqResult(store, matchFixture.id, score)
    expect((await store.get('pbqProgress', matchFixture.id))?.attempts).toEqual([
      { at: T0, earned: 0, possible: 4 },
    ])
  })
})
