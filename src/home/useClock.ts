import { useEffect, useState } from 'react'

/**
 * The current time (epoch ms), refreshed every minute and when the tab becomes
 * visible again, so day-based views move on past midnight. Pass false to stop
 * ticking (for example when a test supplies its own time).
 */
export function useClock(enabled: boolean): number {
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled) return
    const tick = () => setClock(Date.now())
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick()
    }
    const id = setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [enabled])
  return clock
}
