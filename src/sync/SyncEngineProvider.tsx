import type { ReactNode } from 'react'
import type { SyncEngine } from '../lib/sync'
import { SyncEngineContext } from './context'

/** Points the sync hooks below it at a specific engine (tests). The app doesn't need it. */
export function SyncEngineProvider({
  engine,
  children,
}: {
  engine: SyncEngine
  children: ReactNode
}) {
  return <SyncEngineContext.Provider value={engine}>{children}</SyncEngineContext.Provider>
}
