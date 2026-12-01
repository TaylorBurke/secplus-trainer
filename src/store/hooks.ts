import { useContext, useEffect, useState } from 'react'
import {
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
}

const toError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)))

/** Reads one record (`id` given) or a whole store, and re-reads when it changes. */
function useStoreQuery<T>(name: SyncedStoreName, id: string | undefined): StoreQuery<T> {
  const getStore = useContext(ProgressStoreContext)
  const key = `${name}\u0000${id ?? '\u0000*'}`
  const [state, setState] = useState<{ key: string; data?: T; error?: Error } | undefined>()

  useEffect(() => {
    let active = true
    let seq = 0
    let unsubscribe: (() => void) | undefined
    const settle = (mine: number, data: T | undefined, error?: Error) => {
      if (active && mine === seq) setState({ key, data, error })
    }

    getStore().then(
      (store) => {
        if (!active) return
        const run = () => {
          const mine = ++seq
          const read = id === undefined ? store.list(name) : store.get(name, id)
          ;(read as Promise<T | undefined>).then(
            (data) => settle(mine, data),
            (err: unknown) => settle(mine, undefined, toError(err)),
          )
        }
        unsubscribe = store.subscribe((c) => {
          if (c.store === name && (id === undefined || c.id === undefined || c.id === id)) run()
        })
        run()
      },
      (err: unknown) => settle(seq, undefined, toError(err)),
    )

    return () => {
      active = false
      unsubscribe?.()
    }
  }, [getStore, name, id, key])

  const current = state?.key === key ? state : undefined
  return { data: current?.data, loading: current === undefined, error: current?.error }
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

/** The store itself, for writes; undefined while it opens. */
export function useProgressStore(): { store: ProgressStore | undefined; error: Error | undefined } {
  const getStore = useContext(ProgressStoreContext)
  const [state, setState] = useState<{
    getStore: typeof getStore
    store?: ProgressStore
    error?: Error
  }>()

  useEffect(() => {
    let active = true
    getStore().then(
      (store) => active && setState({ getStore, store }),
      (err: unknown) => active && setState({ getStore, error: toError(err) }),
    )
    return () => {
      active = false
    }
  }, [getStore])

  const current = state?.getStore === getStore ? state : undefined
  return { store: current?.store, error: current?.error }
}
