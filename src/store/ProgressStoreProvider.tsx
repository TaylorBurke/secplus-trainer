import { useMemo, type ReactNode } from 'react'
import type { ProgressStore } from '../lib/store'
import { ProgressStoreContext, type ProgressStoreSource } from './context'

const neverBlocked: ProgressStoreSource['onBlocked'] = () => () => {}

/**
 * Points the hooks below it at a specific store (tests, previews). The app
 * doesn't need it: without a provider the hooks use the shared store.
 */
export function ProgressStoreProvider({
  store,
  children,
}: {
  store: ProgressStore | Promise<ProgressStore>
  children: ReactNode
}) {
  const source = useMemo<ProgressStoreSource>(
    () => ({ getStore: () => Promise.resolve(store), onBlocked: neverBlocked }),
    [store],
  )
  return <ProgressStoreContext.Provider value={source}>{children}</ProgressStoreContext.Provider>
}
