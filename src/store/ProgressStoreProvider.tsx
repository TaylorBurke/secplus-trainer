import { useCallback, type ReactNode } from 'react'
import type { ProgressStore } from '../lib/store'
import { ProgressStoreContext } from './context'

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
  const getStore = useCallback(() => Promise.resolve(store), [store])
  return <ProgressStoreContext.Provider value={getStore}>{children}</ProgressStoreContext.Provider>
}
