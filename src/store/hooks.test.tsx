import { act, renderHook, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import type { ReactNode } from 'react'
import { migrations, openProgressStore, SCHEMA_VERSION } from '../lib/store'
import { ProgressStoreContext, type ProgressStoreSource } from './context'
import {
  ProgressStoreProvider,
  useProgressList,
  useProgressStore,
  useQuestionProgress,
  useQuizStats,
  useReadiness,
  useSettings,
  READINESS_REFRESH_MS,
  recordAnswer,
  type ProgressStore,
} from '.'
import { makeBank } from '../lib/quiz/testing'
import { review } from '../lib/cards/scheduler'
import { freshness, READINESS_PARAMS } from '../lib/readiness'

let store: ProgressStore

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  store = await openProgressStore({ dbName: 'hooks' })
})

afterEach(() => store.close())

const wrapper = ({ children }: { children: ReactNode }) => (
  <ProgressStoreProvider store={store}>{children}</ProgressStoreProvider>
)

describe('progress hooks', () => {
  it('loads a record and re-renders when it is written', async () => {
    const { result } = renderHook(() => useQuestionProgress('q-1'), { wrapper })
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.data).toBeUndefined()

    await act(() => store.recordQuestionAttempt('q-1', { correct: true }))
    await waitFor(() => expect(result.current.data?.attempts).toHaveLength(1))
  })

  it('ignores writes to other records', async () => {
    await store.recordQuestionAttempt('q-1', { correct: true })
    let renders = 0
    const { result } = renderHook(
      () => {
        renders++
        return useQuestionProgress('q-1')
      },
      { wrapper },
    )
    await waitFor(() => expect(result.current.data).toBeDefined())
    const settled = renders
    await act(() => store.recordQuestionAttempt('q-2', { correct: true }))
    expect(renders).toBe(settled)
  })

  it('switches records when the ID changes', async () => {
    await store.recordQuestionAttempt('q-1', { correct: true })
    await store.recordQuestionAttempt('q-2', { correct: false })
    const { result, rerender } = renderHook(({ id }) => useQuestionProgress(id), {
      wrapper,
      initialProps: { id: 'q-1' },
    })
    await waitFor(() => expect(result.current.data?.id).toBe('q-1'))
    rerender({ id: 'q-2' })
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.data?.id).toBe('q-2'))
  })

  it('lists a store and refreshes after a merge', async () => {
    const { result } = renderHook(() => useProgressList('questionProgress'), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual([]))

    const other = await openProgressStore({ dbName: 'other' })
    await other.recordQuestionAttempt('q-9', { correct: true })
    const blob = await other.exportAll()
    other.close()

    await act(() => store.mergeRecords(blob))
    await waitFor(() => expect(result.current.data?.map((r) => r.id)).toEqual(['q-9']))
  })

  it('reads settings', async () => {
    await store.updateSettings({ examDate: '2027-03-01' })
    const { result } = renderHook(() => useSettings(), { wrapper })
    await waitFor(() => expect(result.current.data?.examDate).toBe('2027-03-01'))
  })

  it('exposes the store for writes', async () => {
    const { result } = renderHook(() => useProgressStore(), { wrapper })
    await waitFor(() => expect(result.current.store).toBe(store))
  })

  it('unsubscribes on unmount', async () => {
    const unsubscribe = vi.fn()
    const subscribe = store.subscribe.bind(store)
    vi.spyOn(store, 'subscribe').mockImplementation((listener) => {
      const off = subscribe(listener)
      return () => {
        unsubscribe()
        off()
      }
    })
    const { result, unmount } = renderHook(() => useQuestionProgress('q-1'), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    // One subscription for the store itself (useProgressStore), one for the query.
    expect(store.subscribe).toHaveBeenCalledTimes(2)
    unmount()
    expect(unsubscribe).toHaveBeenCalledTimes(2)
  })

  it('moves to a fresh shared store after the old one closes', async () => {
    // No provider: the hooks use getProgressStore().
    const { result } = renderHook(() => ({
      handle: useProgressStore(),
      settings: useSettings(),
    }))
    await waitFor(() => expect(result.current.handle.store).toBeDefined())
    const first = result.current.handle.store!
    await act(() => first.updateSettings({ newCardLimit: 12 }))

    act(() => first.close())
    await waitFor(() => {
      expect(result.current.handle.store).toBeDefined()
      expect(result.current.handle.store).not.toBe(first)
    })
    const second = result.current.handle.store!
    expect(second.closed).toBe(false)
    await waitFor(() => expect(result.current.settings.data?.newCardLimit).toBe(12))
    expect(result.current.settings.error).toBeUndefined()
    second.close()
  })

  it('reports an error from useProgressStore when the store fails to open', async () => {
    const failing = Promise.reject(new Error('no IndexedDB'))
    failing.catch(() => {})
    const { result } = renderHook(() => useProgressStore(), {
      wrapper: ({ children }) => (
        <ProgressStoreProvider store={failing}>{children}</ProgressStoreProvider>
      ),
    })
    await waitFor(() => expect(result.current.error?.message).toBe('no IndexedDB'))
    expect(result.current.store).toBeUndefined()
  })

  it('surfaces the reload error once the store is closed by an upgrade', async () => {
    const { result } = renderHook(() => useSettings(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    const upgraded = await openProgressStore({
      dbName: 'hooks',
      migrations: [...migrations, { version: SCHEMA_VERSION + 1, upgrade() {} }],
    })
    await waitFor(() => expect(result.current.error?.message).toMatch(/Reload the page/))
    upgraded.close()
  })

  it('reports waiting for other tabs while the open is blocked', async () => {
    let setBlocked: (b: boolean) => void = () => {}
    let resolveStore: (s: ProgressStore) => void = () => {}
    const pending = new Promise<ProgressStore>((r) => (resolveStore = r))
    const source: ProgressStoreSource = {
      getStore: () => pending,
      onBlocked: (listener) => {
        setBlocked = listener
        listener(false)
        return () => {}
      },
    }
    const { result } = renderHook(() => useSettings(), {
      wrapper: ({ children }) => (
        <ProgressStoreContext.Provider value={source}>{children}</ProgressStoreContext.Provider>
      ),
    })
    expect(result.current.waitingForOtherTabs).toBe(false)
    act(() => setBlocked(true))
    expect(result.current).toMatchObject({ waitingForOtherTabs: true, loading: true })

    // The other tab closes: the open finishes and the hint goes away.
    await act(async () => {
      setBlocked(false)
      resolveStore(store)
    })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.waitingForOtherTabs).toBe(false)
  })

  it('reports a store that fails to open', async () => {
    const failing = Promise.reject(new Error('no IndexedDB'))
    failing.catch(() => {})
    const { result } = renderHook(() => useSettings(), {
      wrapper: ({ children }) => (
        <ProgressStoreProvider store={failing}>{children}</ProgressStoreProvider>
      ),
    })
    await waitFor(() => expect(result.current.error?.message).toBe('no IndexedDB'))
    expect(result.current.loading).toBe(false)
  })
})

describe('useQuizStats', () => {
  const questions = makeBank({ '1.1': 2, '2.1': 1 })
  const domains = [
    { id: '1', objectives: [{ id: '1.1' }, { id: '1.2' }] },
    { id: '2', objectives: [{ id: '2.1' }] },
  ]

  it('starts at zero and updates as soon as an answer is recorded', async () => {
    const { result } = renderHook(() => useQuizStats(questions, domains), { wrapper })
    expect(result.current.loading).toBe(true)
    expect(result.current.data).toBeUndefined()
    await waitFor(() => expect(result.current.loading).toBe(false))
    const empty = result.current.data!
    expect([...empty.byObjective.keys()]).toEqual(['1.1', '1.2', '2.1'])
    expect(empty.byObjective.get('1.2')).toMatchObject({ questions: 0, attempts: 0 })
    expect(empty.overall).toMatchObject({ attempts: 0, accuracy: null, coverage: 0 })

    await act(() => recordAnswer(store, { questionId: 'q-1.1-001', result: { correct: false } }))
    await waitFor(() => expect(result.current.data?.overall.attempts).toBe(1))
    expect(result.current.data?.byObjective.get('1.1')).toMatchObject({
      seen: 1,
      coverage: 0.5,
      accuracy: 0,
      recentAccuracy: 0,
    })
    expect(result.current.data?.byDomain.get('1')).toMatchObject({ attempts: 1, accuracy: 0 })
  })

  it('passes on an error from reading question progress', async () => {
    vi.spyOn(store, 'list').mockRejectedValue(new Error('read failed'))
    const { result } = renderHook(() => useQuizStats(questions, domains), { wrapper })
    await waitFor(() => expect(result.current.error?.message).toBe('read failed'))
    expect(result.current.loading).toBe(false)
    expect(result.current.data).toBeUndefined()
  })

  it('keeps the same stats object across renders when nothing changed', async () => {
    const { result, rerender } = renderHook(() => useQuizStats(questions, domains), { wrapper })
    await waitFor(() => expect(result.current.data).toBeDefined())
    const first = result.current.data
    rerender()
    expect(result.current.data).toBe(first)
  })
})

describe('useReadiness', () => {
  const NOW = Date.UTC(2026, 11, 1, 12)
  const content = {
    questions: makeBank({ '1.1': 1, '2.1': 1 }),
    pbqs: [{ id: 'pbq-match-001', objective: '2.1' }],
    cards: [{ id: 'c-ports-001', objective: '1.1' }],
    domains: [
      { id: '1', weight: 40, objectives: [{ id: '1.1' }] },
      { id: '2', weight: 60, objectives: [{ id: '2.1' }] },
    ],
  }
  const options = { now: NOW }

  it('starts at zero and follows question, PBQ and card progress', async () => {
    const { result } = renderHook(() => useReadiness(content, options), { wrapper })
    expect(result.current.loading).toBe(true)
    expect(result.current.data).toBeUndefined()
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.data!.overall).toMatchObject({ mastery: 0, confidence: 'low' })

    await act(() => store.answerQuestion('q-1.1-001', { correct: true, at: NOW }))
    await waitFor(() =>
      expect(result.current.data!.byObjective.get('1.1')!.practice.accuracy).toBe(1),
    )
    expect(result.current.data!.byDomain.get('1')!.mastery).toBeCloseTo(0.8)

    await act(() => store.saveCardProgress('c-ports-001', review(undefined, 'good', NOW)))
    await waitFor(() => expect(result.current.data!.byDomain.get('1')!.mastery).toBeCloseTo(1))

    await act(() => store.submitPbqAttempt('pbq-match-001', { earned: 2, possible: 2, at: NOW }))
    await waitFor(() =>
      expect(result.current.data!.byObjective.get('2.1')!.pbqs).toEqual({ total: 1, attempted: 1 }),
    )
    // Domain 2: PBQ right, its question unseen.
    expect(result.current.data!.overall.mastery).toBeCloseTo(0.4 + 0.6 * 1)
  })

  it('uses the current time when no clock is given', async () => {
    const { result } = renderHook(() => useReadiness(content), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(() => store.answerQuestion('q-1.1-001', { correct: true }))
    await waitFor(() => expect(result.current.data!.overall.mastery).toBeGreaterThan(0))
    expect(Number.isFinite(result.current.data!.overall.mastery)).toBe(true)
    expect(result.current.data!.byObjective.get('1.1')!.practice.coverageFactor).toBe(1)
  })

  describe('default clock', () => {
    const DAY = 24 * 60 * 60 * 1000
    const T0 = Date.UTC(2026, 10, 1, 12)

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(T0)
    })
    afterEach(() => vi.useRealTimers())

    /** Coverage factor of objective 1.1 (one question) answered `ageDays` before `at`. */
    const factorAt = (ageDays: number) =>
      Math.min(1, freshness(ageDays * DAY) / READINESS_PARAMS.coverageTarget)

    it('measures from Date.now()', async () => {
      await store.answerQuestion('q-1.1-001', { correct: true, at: T0 - 60 * DAY })
      const { result } = renderHook(() => useReadiness(content), { wrapper })
      await waitFor(() => expect(result.current.data).toBeDefined())
      expect(result.current.data!.byObjective.get('1.1')!.practice.coverageFactor).toBeCloseTo(
        factorAt(60),
      )
    })

    it(`moves on every ${READINESS_REFRESH_MS / 60_000} minutes, so decay advances`, async () => {
      const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
      await store.answerQuestion('q-1.1-001', { correct: true, at: T0 })
      const { result, rerender } = renderHook(() => useReadiness(content), { wrapper })
      await waitFor(() => expect(result.current.data).toBeDefined())
      const before = result.current.data!
      expect(before.byObjective.get('1.1')!.practice.coverageFactor).toBe(1)

      const call = setIntervalSpy.mock.calls.find(([, ms]) => ms === READINESS_REFRESH_MS)
      expect(call).toBeDefined()
      const tick = call![0] as () => void

      // Nothing changed: same object.
      rerender()
      expect(result.current.data).toBe(before)

      vi.setSystemTime(T0 + 60 * DAY)
      act(() => tick())
      expect(result.current.data).not.toBe(before)
      expect(result.current.data!.byObjective.get('1.1')!.practice.coverageFactor).toBeCloseTo(
        factorAt(60),
      )
    })

    it('moves on when the tab becomes visible again, not while it is hidden', async () => {
      const visibility = vi.spyOn(document, 'visibilityState', 'get')
      await store.answerQuestion('q-1.1-001', { correct: true, at: T0 })
      const { result } = renderHook(() => useReadiness(content), { wrapper })
      await waitFor(() => expect(result.current.data).toBeDefined())
      const before = result.current.data!

      vi.setSystemTime(T0 + 60 * DAY)
      visibility.mockReturnValue('hidden')
      act(() => void document.dispatchEvent(new Event('visibilitychange')))
      expect(result.current.data).toBe(before)

      visibility.mockReturnValue('visible')
      act(() => void document.dispatchEvent(new Event('visibilitychange')))
      expect(result.current.data!.byObjective.get('1.1')!.practice.coverageFactor).toBeCloseTo(
        factorAt(60),
      )
    })

    it('skips the interval recompute while the tab is hidden', async () => {
      const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
      const visibility = vi.spyOn(document, 'visibilityState', 'get')
      await store.answerQuestion('q-1.1-001', { correct: true, at: T0 })
      const { result } = renderHook(() => useReadiness(content), { wrapper })
      await waitFor(() => expect(result.current.data).toBeDefined())
      const before = result.current.data!
      const tick = setIntervalSpy.mock.calls.find(
        ([, ms]) => ms === READINESS_REFRESH_MS,
      )![0] as () => void

      vi.setSystemTime(T0 + 60 * DAY)
      visibility.mockReturnValue('hidden')
      act(() => tick())
      expect(result.current.data).toBe(before)

      visibility.mockReturnValue('visible')
      act(() => tick())
      expect(result.current.data!.byObjective.get('1.1')!.practice.coverageFactor).toBeCloseTo(
        factorAt(60),
      )
    })

    it('resyncs when the clock is enabled after being pinned', async () => {
      await store.answerQuestion('q-1.1-001', { correct: true, at: T0 })
      let pinned: number | undefined = T0
      const { result, rerender } = renderHook(
        () => useReadiness(content, pinned === undefined ? {} : { now: pinned }),
        { wrapper },
      )
      await waitFor(() => expect(result.current.data).toBeDefined())
      vi.setSystemTime(T0 + 60 * DAY)
      pinned = undefined
      rerender()
      await waitFor(() =>
        expect(result.current.data!.byObjective.get('1.1')!.practice.coverageFactor).toBeCloseTo(
          factorAt(60),
        ),
      )
    })

    it('sets no timer when the clock is pinned', async () => {
      const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
      const { result } = renderHook(() => useReadiness(content, options), { wrapper })
      await waitFor(() => expect(result.current.data).toBeDefined())
      expect(setIntervalSpy.mock.calls.some(([, ms]) => ms === READINESS_REFRESH_MS)).toBe(false)
    })
  })

  it.each([
    ['an out-of-range param', { now: NOW, params: { halfLifeDays: 0 } }, /halfLifeDays/],
    ['a non-finite now', { now: NaN }, /now/],
  ])('reports %s through error instead of throwing', async (_, opts, message) => {
    const { result } = renderHook(() => useReadiness(content, opts), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).toBeInstanceOf(RangeError)
    expect(result.current.error?.message).toMatch(message)
    expect(result.current.data).toBeUndefined()
  })

  it('forwards params to the model', async () => {
    const withParams = { now: NOW, params: { cardWeight: 0 } }
    await store.saveCardProgress('c-ports-001', review(undefined, 'good', NOW))
    const { result } = renderHook(() => useReadiness(content, withParams), { wrapper })
    await waitFor(() => expect(result.current.data).toBeDefined())
    expect(result.current.data!.params.cardWeight).toBe(0)
    expect(result.current.data!.byObjective.get('1.1')!.mastery).toBe(0)
  })

  it.each(['pbqProgress', 'cardProgress'] as const)(
    'passes on an error from reading %s',
    async (failing) => {
      const list = store.list.bind(store)
      vi.spyOn(store, 'list').mockImplementation(((name: Parameters<typeof list>[0]) =>
        name === failing
          ? Promise.reject(new Error(`${failing} failed`))
          : list(name)) as typeof list)
      const { result } = renderHook(() => useReadiness(content, options), { wrapper })
      await waitFor(() => expect(result.current.error?.message).toBe(`${failing} failed`))
      expect(result.current.data).toBeUndefined()
      expect(result.current.loading).toBe(false)
    },
  )

  it.each(['questionProgress', 'pbqProgress', 'cardProgress'] as const)(
    'stays loading until %s is read',
    async (slow) => {
      const list = store.list.bind(store)
      let release: () => void = () => {}
      const gate = new Promise<void>((r) => (release = r))
      const spy = vi
        .spyOn(store, 'list')
        .mockImplementation(((name: Parameters<typeof list>[0]) =>
          name === slow ? gate.then(() => list(name)) : list(name)) as typeof list)
      const { result } = renderHook(() => useReadiness(content, options), { wrapper })
      await waitFor(() => expect(spy).toHaveBeenCalledTimes(3))
      // Let the other two reads settle.
      await act(() => new Promise((r) => setTimeout(r, 20)))
      expect(result.current).toMatchObject({ loading: true, data: undefined, error: undefined })
      await act(async () => release())
      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(result.current.data).toBeDefined()
    },
  )

  it('passes on an error from reading progress', async () => {
    vi.spyOn(store, 'list').mockRejectedValue(new Error('read failed'))
    const { result } = renderHook(() => useReadiness(content, options), { wrapper })
    await waitFor(() => expect(result.current.error?.message).toBe('read failed'))
    expect(result.current.loading).toBe(false)
    expect(result.current.data).toBeUndefined()
  })

  it('keeps the same result across renders when nothing changed', async () => {
    const { result, rerender } = renderHook(() => useReadiness(content, options), { wrapper })
    await waitFor(() => expect(result.current.data).toBeDefined())
    const first = result.current.data
    rerender()
    expect(result.current.data).toBe(first)
  })
})
