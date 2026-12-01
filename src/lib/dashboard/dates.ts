import { localDateKey } from '../localDate'

const KEY = /^(\d{4})-(\d{2})-(\d{2})$/

/** A local calendar date from a `YYYY-MM-DD` key, or null if it isn't a real date. */
export function parseDateKey(key: string): Date | null {
  const m = KEY.exec(key)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(y, mo - 1, d)
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d
    ? date
    : null
}

/** The local date key `days` calendar days from `key` (negative for earlier). DST-safe. */
export function addDays(key: string, days: number): string {
  const d = parseDateKey(key)
  if (!d) throw new RangeError(`Not a date key: ${key}`)
  d.setDate(d.getDate() + days)
  return localDateKey(d.getTime())
}

/**
 * Whole calendar days from the local date of `now` to `examDate` (0 on the
 * day, negative after it), or null when `examDate` isn't a valid date key.
 */
export function daysUntil(examDate: string, now: number): number | null {
  const exam = parseDateKey(examDate)
  if (!exam) return null
  const today = new Date(now)
  const a = Date.UTC(exam.getFullYear(), exam.getMonth(), exam.getDate())
  const b = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return Math.round((a - b) / 86_400_000)
}
