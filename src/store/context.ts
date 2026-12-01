import { createContext } from 'react'
import { getProgressStore, type ProgressStore } from '../lib/store'

/** Returns the store the hooks read from; the app default opens the shared IndexedDB store. */
export const ProgressStoreContext = createContext<() => Promise<ProgressStore>>(getProgressStore)
