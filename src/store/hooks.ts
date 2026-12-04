import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  ProgressStoreClosedError,
  SETTINGS_ID,
  type CardProgress,
  type FlagRecord,
  type PbqProgress,
  type ProgressStore,
  type QuestionProgress,
  type Settings,
  type SyncedRecordMap,
  type SyncedStoreName,
} from '../lib/store'
import {
  buildPbqStats,
  buildStats,
  type DomainRef,
  type PbqRef,
  type PbqStats,
  type QuestionRef,
  type QuizStats,
} from '../lib/stats'
import {
  buildReadiness,
  type ObjectiveItemRef,
  type Readiness,
  type ReadinessParams,
  type WeightedDomainRef,
} from '../lib/readiness'
import type { ReadState } from '../lib/reads'
import { ProgressStoreContext } from './context'

export interface StoreQuery<T> {
  /** Latest value; undefined while loading or if the record doesn't exist. */
  data: T | undefined
  /** True until the first read for the current arguments finishes. */
  loading: boolean
  error: Error | undefined
  /** See `ProgressStoreHandle.waitingForOtherTabs`. */
  waitingForOtherTabs: boolean
}

const toError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)))

export interface ProgressStoreHandle {
  /** The open store; undefined while it opens or after an error. */
  store: ProgressStore | undefined
  error: Error | undefined
  /**
   * True while opening waits for other tabs of the app to close (a schema
   * upgrade is pending). Show a "close other tabs" hint; it usually clears
   * by itself, and becomes `ProgressStoreBlockedError` after a timeout.
   */
  waitingForOtherTabs: boolean
}

/**
 * The store itself, for writes; undefined while it opens. If the store closes
 * (for example another tab upgraded the schema), this asks for the store
 * again: the shared store reopens, and a store that stays closed is reported
 * as `ProgressStoreClosedError`.
 */
export function useProgressStore(): ProgressStoreHandle {
  const { getStore, onBlocked } = useContext(ProgressStoreContext)
  const [state, setState] = useState<{
    getStore: typeof getStore
    store?: ProgressStore
    error?: Error
  }>()
  const [blocked, setBlocked] = useState(false)

  useEffect(() => onBlocked((b) => setBlocked(b)), [onBlocked])

  useEffect(() => {
    let active = true
    let unsubscribe: (() => void) | undefined

    const resolve = (previous?: ProgressStore) => {
      getStore().then(
        (store) => {
          if (!active) return
          if (store.closed || store === previous) {
            setState({ getStore, error: new ProgressStoreClosedError() })
            return
          }
          setState({ getStore, store })
          unsubscribe = store.subscribe(() => {
            if (!store.closed || !active) return
            unsubscribe?.()
            resolve(store)
          })
        },
        (err: unknown) => active && setState({ getStore, error: toError(err) }),
      )
    }
    resolve()

    return () => {
      active = false
      unsubscribe?.()
    }
  }, [getStore])

  const current = state?.getStore === getStore ? state : undefined
  return {
    store: current?.store,
    error: current?.error,
    waitingForOtherTabs: blocked && !current?.store && !current?.error,
  }
}

/** Reads one record (`id` given) or a whole store, and re-reads when it changes. */
function useStoreQuery<T>(name: SyncedStoreName, id: string | undefined): StoreQuery<T> {
  const { store, error: storeError, waitingForOtherTabs } = useProgressStore()
  const key = `${name}\u0000${id ?? '\u0000*'}`
  const [state, setState] = useState<
    { key: string; store: ProgressStore; data?: T; error?: Error } | undefined
  >()

  useEffect(() => {
    if (!store) return
    let active = true
    let seq = 0
    const run = () => {
      const mine = ++seq
      const settle = (data: T | undefined, error?: Error) => {
        if (active && mine === seq) setState({ key, store, data, error })
      }
      const read = id === undefined ? store.list(name) : store.get(name, id)
      ;(read as Promise<T | undefined>).then(
        (data) => settle(data),
        (err: unknown) => settle(undefined, toError(err)),
      )
    }
    const unsubscribe = store.subscribe((c) => {
      if (store.closed) return // useProgressStore moves to a fresh store
      if (c.store === name && (id === undefined || c.id === undefined || c.id === id)) run()
    })
    run()
    return () => {
      active = false
      unsubscribe()
    }
  }, [store, name, id, key])

  if (storeError) return { data: undefined, loading: false, error: storeError, waitingForOtherTabs }
  const current = state?.key === key && state.store === store ? state : undefined
  return {
    data: current?.data,
    loading: current === undefined,
    error: current?.error,
    waitingForOtherTabs,
  }
}

/** One record from a synced store, kept up to date. */
export function useProgressRecord<K extends SyncedStoreName>(
  store: K,
  id: string,
): StoreQuery<SyncedRecordMap[K]> {
  return useStoreQuery(store, id)
}

/** Every record in a synced store (ordered by ID), kept up to date. */
export function useProgressList<K extends SyncedStoreName>(
  store: K,
): StoreQuery<SyncedRecordMap[K][]> {
  return useStoreQuery(store, undefined)
}

export function useQuestionProgress(id: string): StoreQuery<QuestionProgress> {
  return useProgressRecord('questionProgress', id)
}

export function useCardProgress(id: string): StoreQuery<CardProgress> {
  return useProgressRecord('cardProgress', id)
}

export function usePbqProgress(id: string): StoreQuery<PbqProgress> {
  return useProgressRecord('pbqProgress', id)
}

/** The flag on one item, if any (a deleted flag counts as none). */
export function useFlag(id: string): StoreQuery<FlagRecord> {
  const q = useProgressRecord('flags', id)
  return q.data?.deleted ? { ...q, data: undefined } : q
}

/** Every flag that is not deleted, ordered by item ID. */
export function useFlags(): StoreQuery<FlagRecord[]> {
  const q = useProgressList('flags')
  const data = useMemo(() => q.data?.filter((f) => !f.deleted), [q.data])
  return { ...q, data }
}

/**
 * Finished state and favourite for every read that has either, keyed by read
 * ID (a read with neither is absent). `data` is undefined until both stores
 * have loaded.
 */
export function useReadStates(): StoreQuery<Map<string, ReadState>> {
  const progress = useProgressList('readProgress')
  const favourites = useProgressList('favourites')
  const data = useMemo(() => {
    if (!progress.data || !favourites.data) return undefined
    const map = new Map<string, ReadState>()
    for (const p of progress.data) map.set(p.id, { readAt: p.readAt, favourite: false })
    for (const f of favourites.data) {
      if (!f.favourite) continue
      map.set(f.id, { readAt: map.get(f.id)?.readAt ?? null, favourite: true })
    }
    return map
  }, [progress.data, favourites.data])
  return {
    data,
    loading: progress.loading || favourites.loading,
    error: progress.error ?? favourites.error,
    waitingForOtherTabs: progress.waitingForOtherTabs,
  }
}

/** The settings record; `data` is undefined until something has been saved. */
export function useSettings(): StoreQuery<Settings> {
  return useProgressRecord('settings', SETTINGS_ID)
}

/**
 * Question attempt stats per question, objective, domain and overall (see
 * `buildStats`), recomputed whenever question progress changes, so an answer
 * recorded with `recordAnswer` shows up at once. Pass `content.questions` and
 * `content.objectives?.domains`; keep both references stable (the bundled
 * content is), or the stats are rebuilt on every render.
 */
export function useQuizStats(
  questions: readonly QuestionRef[],
  domains?: readonly DomainRef[] | null,
): StoreQuery<QuizStats> {
  const progress = useProgressList('questionProgress')
  const data = useMemo(
    () => (progress.data ? buildStats({ questions, domains, progress: progress.data }) : undefined),
    [questions, domains, progress.data],
  )
  return { ...progress, data }
}

/**
 * PBQ result stats per PBQ and objective (see `buildPbqStats`), recomputed
 * whenever PBQ progress changes, so a result recorded with `recordPbqResult`
 * shows up at once. Pass `content.pbqs` and `content.objectives?.domains`;
 * keep both references stable.
 */
export function usePbqStats(
  pbqs: readonly PbqRef[],
  domains?: readonly DomainRef[] | null,
): StoreQuery<PbqStats> {
  const progress = useProgressList('pbqProgress')
  const data = useMemo(
    () => (progress.data ? buildPbqStats({ pbqs, domains, progress: progress.data }) : undefined),
    [pbqs, domains, progress.data],
  )
  return { ...progress, data }
}

/** Content for `useReadiness`; pass the bundled `content` fields (stable references). */
export interface ReadinessContent {
  questions: readonly ObjectiveItemRef[]
  pbqs: readonly ObjectiveItemRef[]
  cards: readonly ObjectiveItemRef[]
  /** `content.objectives?.domains`; null derives equally weighted domains from the content. */
  domains: readonly WeightedDomainRef[] | null | undefined
}

export interface ReadinessOptions {
  /**
   * Epoch ms to measure from. Defaults to the current time, refreshed every
   * `READINESS_REFRESH_MS` and when the tab becomes visible again.
   */
  now?: number
  /** Overrides for `READINESS_PARAMS`; keep the reference stable. */
  params?: Partial<ReadinessParams>
}

const nowMs = () => Date.now()

/** How often `useReadiness`'s default clock moves on, so decay advances in a tab left open. */
export const READINESS_REFRESH_MS = 15 * 60 * 1000

/**
 * The current time, refreshed every `READINESS_REFRESH_MS` while the page
 * isn't hidden, and whenever it becomes visible again. Idle (no timer or
 * listener) while `enabled` is false.
 */
function useRefreshingClock(enabled: boolean): number {
  const [clock, setClock] = useState(nowMs)
  const wasEnabled = useRef(enabled)
  useEffect(() => {
    const flippedOn = enabled && !wasEnabled.current
    wasEnabled.current = enabled
    if (!enabled) return
    const tick = () => setClock(nowMs())
    // The clock stood still while pinned: catch up as soon as it is live again.
    if (flippedOn) tick()
    // A hidden tab shows nothing, so skip the recompute; showing it again catches up.
    const onInterval = () => {
      if (document.visibilityState !== 'hidden') tick()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick()
    }
    const id = setInterval(onInterval, READINESS_REFRESH_MS)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [enabled])
  return clock
}

/**
 * The readiness estimate (see `buildReadiness` and `docs/readiness.md`),
 * recomputed whenever question, PBQ or card progress changes, and when the
 * default clock ticks. Loading until all three lists are read; the first
 * error from any of them is reported, and so is an error from the model
 * itself (a `RangeError` for an out-of-range param or `now`), never thrown
 * during render.
 * The content arrays are dependencies: keep them stable (the bundled content
 * is), or the model is rebuilt on every render.
 */
export function useReadiness(
  content: ReadinessContent,
  options: ReadinessOptions = {},
): StoreQuery<Readiness> {
  const questionProgress = useProgressList('questionProgress')
  const pbqProgress = useProgressList('pbqProgress')
  const cardProgress = useProgressList('cardProgress')
  const { questions, pbqs, cards, domains } = content
  const { now, params } = options
  const clock = useRefreshingClock(now === undefined)
  const at = now ?? clock
  const built = useMemo((): { data?: Readiness; error?: Error } => {
    if (!questionProgress.data || !pbqProgress.data || !cardProgress.data) return {}
    try {
      const data = buildReadiness({
        domains,
        questions,
        questionProgress: questionProgress.data,
        pbqs,
        pbqProgress: pbqProgress.data,
        cards,
        cardProgress: cardProgress.data,
        // Attempts made since the last tick are slightly in the future; they count as age 0.
        now: at,
        params,
      })
      return { data }
    } catch (e) {
      return { error: toError(e) }
    }
  }, [
    domains,
    questions,
    pbqs,
    cards,
    questionProgress.data,
    pbqProgress.data,
    cardProgress.data,
    at,
    params,
  ])
  const parts = [questionProgress, pbqProgress, cardProgress]
  return {
    data: built.data,
    loading: parts.some((p) => p.loading),
    error: parts.find((p) => p.error)?.error ?? built.error,
    waitingForOtherTabs: parts.some((p) => p.waitingForOtherTabs),
  }
}
