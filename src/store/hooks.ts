import { useContext, useEffect, useState } from 'react'
import {
  ProgressStoreClosedError,
  SETTINGS_ID,
  type CardProgress,
  type PbqProgress,
  type ProgressStore,
  type QuestionProgress,
  type Settings,
  type SyncedRecordMap,
  type SyncedStoreName,
} from '../lib/store'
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

/** The settings record; `data` is undefined until something has been saved. */
export function useSettings(): StoreQuery<Settings> {
  return useProgressRecord('settings', SETTINGS_ID)
}
