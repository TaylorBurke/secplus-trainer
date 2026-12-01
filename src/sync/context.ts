import { createContext } from 'react'
import type { SyncEngine } from '../lib/sync'

/** The engine the sync hooks use; null means the app-wide one (`getSyncEngine`). */
export const SyncEngineContext = createContext<SyncEngine | null>(null)
