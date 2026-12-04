import type { ComponentType } from 'react'
import { Cards, Home, Objectives, Pbq, Quiz, Reads, Settings } from './pages'

export const routes: { path: string; label: string; Component: ComponentType }[] = [
  { path: '/', label: 'Home', Component: Home },
  { path: '/quiz', label: 'Quiz', Component: Quiz },
  { path: '/cards', label: 'Cards', Component: Cards },
  { path: '/pbq', label: 'PBQs', Component: Pbq },
  { path: '/reads', label: 'Reads', Component: Reads },
  { path: '/objectives', label: 'Objectives', Component: Objectives },
  { path: '/settings', label: 'Settings', Component: Settings },
]
