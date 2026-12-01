import { localDateKey } from '../localDate'
import { addDays } from './dates'

export interface Streak {
  /** Consecutive local days with any activity, ending today or (if today has none yet) yesterday. */
  days: number
  /** Whether there is activity today. A streak with none yet ends tonight. */
  activeToday: boolean
}

/**
 * Streak from the dates that have activity. A day with no activity yet today
 * doesn't break a streak that ran up to yesterday; a skipped day does.
 * `activeDates` are local `YYYY-MM-DD` keys (the `activity` record IDs).
 */
export function computeStreak(activeDates: ReadonlySet<string>, now: number): Streak {
  const today = localDateKey(now)
  const activeToday = activeDates.has(today)
  let day = activeToday ? today : addDays(today, -1)
  let days = 0
  while (activeDates.has(day)) {
    days++
    day = addDays(day, -1)
  }
  return { days, activeToday }
}
