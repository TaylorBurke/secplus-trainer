import { createContext } from 'react'
import { getProgressStore, onProgressStoreBlocked, type ProgressStore } from '../lib/store'

export interface ProgressStoreSource {
  /** Returns the store the hooks read from. */
  getStore: () => Promise<ProgressStore>
  /** Reports whether opening is waiting for other tabs to close; returns an unsubscribe. */
  onBlocked: (listener: (blocked: boolean) => void) => () => void
}

/** The app default: the shared IndexedDB store. */
export const ProgressStoreContext = createContext<ProgressStoreSource>({
  getStore: getProgressStore,
  onBlocked: onProgressStoreBlocked,
})
