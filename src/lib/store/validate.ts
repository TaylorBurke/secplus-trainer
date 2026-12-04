import {
  latestVersion,
  migrations as defaultMigrations,
  upgradeExportRecords,
  type Migration,
  type RawRecords,
} from './schema'
import {
  EXPORT_FORMAT,
  FLAG_REASONS,
  MAX_FLAG_NOTE_LENGTH,
  PBQ_ATTEMPT_CAP,
  QUESTION_ATTEMPT_CAP,
  SETTINGS_ID,
  SYNCED_STORES,
  type ActivityCounts,
  type ActivityKind,
  type DailyGoals,
  type FlagReason,
  type JsonValue,
  type ProgressExport,
  type ProgressRecords,
  type SettingsFields,
  type SyncedStoreName,
} from './types'

/** Thrown when a blob passed to `importAll` or `mergeRecords` is not a valid export. */
export class ProgressImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProgressImportError'
  }
}

/** The blob comes from a newer schema than this app reads: the app needs updating. */
export class ProgressNewerVersionError extends ProgressImportError {
  constructor(message: string) {
    super(message)
    this.name = 'ProgressNewerVersionError'
  }
}

/** Largest blob accepted, measured as UTF-8 JSON. */
export const MAX_EXPORT_BYTES = 5 * 1024 * 1024
/** How far in the future a record's `updatedAt` may be (clock skew allowance). */
export const MAX_FUTURE_SKEW_MS = 24 * 60 * 60 * 1000
/** Longest question, card or PBQ ID accepted. */
export const MAX_ID_LENGTH = 200
export const MAX_NEW_CARD_LIMIT = 1000
export const MAX_DAILY_GOAL = 10_000

export const ACTIVITY_KINDS: readonly ActivityKind[] = ['questions', 'cards', 'pbqs']

// ---------------------------------------------------------------------------
// Predicates shared by import checks and the store's write APIs.

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Epoch ms: a non-negative safe integer. */
export const isTimestamp = (v: unknown): v is number =>
  Number.isSafeInteger(v) && (v as number) >= 0

/** A tally: a non-negative safe integer. */
export const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0

export const isFlagReason = (v: unknown): v is FlagReason => FLAG_REASONS.includes(v as FlagReason)

export const isFlagNote = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= MAX_FLAG_NOTE_LENGTH

export const isActivityKind = (v: unknown): v is ActivityKind =>
  ACTIVITY_KINDS.includes(v as ActivityKind)

/** A PBQ score: 0 <= earned <= possible, possible > 0. */
export const isScore = (earned: unknown, possible: unknown): boolean =>
  isNum(earned) && isNum(possible) && possible > 0 && earned >= 0 && earned <= possible

/** Local date key, `YYYY-MM-DD`. */
const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/

/** A real calendar date as `YYYY-MM-DD` (so no `2026-02-30` or `2026-13-01`). */
export function isDateKey(v: unknown): v is string {
  if (typeof v !== 'string') return false
  const m = DATE_KEY.exec(v)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(Date.UTC(y, mo - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d
}

const DEVICE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const RESERVED_KEYS = new Set(Object.getOwnPropertyNames(Object.prototype))

/**
 * A device ID is a slug or UUID (letters, digits, `-`, `_`; up to 64 chars,
 * starting with a letter or digit) that can't collide with an object built-in.
 * They are used as object keys in `activity.byDevice`.
 */
export const isDeviceId = (v: unknown): v is string =>
  typeof v === 'string' && DEVICE_ID.test(v) && !RESERVED_KEYS.has(v)

/** Deepest nesting accepted in card scheduler state. */
export const MAX_JSON_DEPTH = 64

/**
 * True for plain JSON: null, booleans, strings, finite numbers, dense arrays
 * and plain objects of those, without cycles and nested at most
 * `MAX_JSON_DEPTH` levels. Anything else (undefined, functions, `Date`, `Map`,
 * NaN, holes, class instances) would not survive a JSON export unchanged.
 */
export function isJsonValue(v: unknown): v is JsonValue {
  return checkJson(v, 0, new Set())
}

function checkJson(v: unknown, depth: number, seen: Set<object>): boolean {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true
  if (typeof v === 'number') return Number.isFinite(v)
  if (typeof v !== 'object') return false
  if (depth >= MAX_JSON_DEPTH || seen.has(v)) return false
  seen.add(v)
  let ok = true
  if (Array.isArray(v)) {
    for (let i = 0; ok && i < v.length; i++) {
      ok = i in v && checkJson(v[i], depth + 1, seen) // `i in v` rejects holes
    }
  } else {
    const proto = Object.getPrototypeOf(v) as unknown
    ok =
      (proto === Object.prototype || proto === null) &&
      Object.values(v).every((x) => checkJson(x, depth + 1, seen))
  }
  seen.delete(v)
  return ok
}

function cleanDailyGoals(v: unknown): DailyGoals | undefined {
  if (!isObj(v)) return undefined
  const out: DailyGoals = {}
  for (const k of ACTIVITY_KINDS) {
    const n = v[k]
    if (n === undefined) continue
    if (!isCount(n) || n > MAX_DAILY_GOAL) return undefined
    out[k] = n
  }
  return out
}

/**
 * One validator per settings field; each returns the cleaned value, or
 * undefined if it is invalid. The mapped type makes adding a field to
 * `SettingsFields` without a validator a compile error.
 */
export const settingsFields: {
  [K in keyof Required<SettingsFields>]: (v: unknown) => SettingsFields[K] | undefined
} = {
  examDate: (v) => (isDateKey(v) ? v : undefined),
  dailyGoals: cleanDailyGoals,
  newCardLimit: (v) => (isCount(v) && v <= MAX_NEW_CARD_LIMIT ? v : undefined),
}

const SETTINGS_KEYS = Object.keys(settingsFields) as (keyof SettingsFields)[]

// ---------------------------------------------------------------------------
// Per-store record cleaning. Each returns a copy holding only known fields, or
// undefined if the record is invalid. Unknown fields are dropped.

type Head = { id: string; updatedAt: number; deviceId: string }

function cleanAttempts<T extends { at: number }>(
  v: unknown,
  pick: (a: Obj) => T | undefined,
  cap: number,
): T[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: T[] = []
  for (const a of v) {
    const picked = isObj(a) && isTimestamp(a.at) ? pick(a) : undefined
    if (!picked) return undefined
    out.push(picked)
  }
  // Oldest first, keeping the most recent `cap`.
  return out.sort((x, y) => x.at - y.at).slice(-cap)
}

const isRecordId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= MAX_ID_LENGTH

const idChecks: Record<SyncedStoreName, (id: unknown) => boolean> = {
  questionProgress: isRecordId,
  cardProgress: isRecordId,
  pbqProgress: isRecordId,
  settings: (id) => id === SETTINGS_ID,
  activity: isDateKey,
  flags: isRecordId,
  readProgress: isRecordId,
  favourites: isRecordId,
}

const cleaners: Record<SyncedStoreName, (r: Obj, head: Head) => object | undefined> = {
  questionProgress(r, head) {
    const attempts = cleanAttempts(
      r.attempts,
      (a) =>
        typeof a.correct === 'boolean' ? { at: a.at as number, correct: a.correct } : undefined,
      QUESTION_ATTEMPT_CAP,
    )
    return attempts && { ...head, attempts }
  },
  cardProgress(r, head) {
    return isJsonValue(r.fsrs) ? { ...head, fsrs: r.fsrs } : undefined
  },
  pbqProgress(r, head) {
    const attempts = cleanAttempts(
      r.attempts,
      (a) =>
        isScore(a.earned, a.possible)
          ? { at: a.at as number, earned: a.earned as number, possible: a.possible as number }
          : undefined,
      PBQ_ATTEMPT_CAP,
    )
    return attempts && { ...head, attempts }
  },
  flags(r, head) {
    if (!isFlagReason(r.reason) || !isFlagNote(r.note)) return undefined
    if (!isTimestamp(r.createdAt) || typeof r.resolved !== 'boolean') return undefined
    if (r.deleted !== undefined && typeof r.deleted !== 'boolean') return undefined
    return {
      ...head,
      reason: r.reason,
      note: r.note,
      createdAt: r.createdAt,
      resolved: r.resolved,
      ...(r.deleted === true ? { deleted: true } : {}),
    }
  },
  readProgress(r, head) {
    if (r.readAt !== null && !isTimestamp(r.readAt)) return undefined
    return { ...head, readAt: r.readAt }
  },
  favourites(r, head) {
    return typeof r.favourite === 'boolean' ? { ...head, favourite: r.favourite } : undefined
  },
  settings(r, head) {
    const out: Obj = { ...head }
    for (const key of SETTINGS_KEYS) {
      if (r[key] === undefined) continue
      const value = settingsFields[key](r[key])
      if (value === undefined) return undefined
      out[key] = value
    }
    return out
  },
  activity(r, head) {
    if (!isObj(r.byDevice)) return undefined
    const byDevice: Record<string, ActivityCounts> = Object.create(null)
    for (const [device, c] of Object.entries(r.byDevice)) {
      if (!isDeviceId(device) || !isObj(c)) return undefined
      if (!ACTIVITY_KINDS.every((k) => isCount(c[k]))) return undefined
      byDevice[device] = {
        questions: c.questions as number,
        cards: c.cards as number,
        pbqs: c.pbqs as number,
      }
    }
    return { ...head, byDevice }
  },
}

function serialisedBytes(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length
  } catch {
    throw new ProgressImportError('Export is not serialisable JSON')
  }
}

export interface ParseOptions {
  /** Schema steps, newest last (defaults to the app's). */
  migrations?: readonly Migration[]
  /** Current time, epoch ms, for the future-timestamp check (defaults to `Date.now()`). */
  now?: number
}

/**
 * Checks that `value` is a progress export this app can read and returns a
 * cleaned copy, upgraded to the current schema: unknown fields are dropped and
 * attempt histories are sorted and capped. Stores missing from the blob are
 * treated as empty. Throws `ProgressImportError` for anything else: blobs over
 * `MAX_EXPORT_BYTES`, blobs from a newer schema, malformed or out-of-range
 * records, and records stamped more than `MAX_FUTURE_SKEW_MS` in the future
 * (they would win every later merge).
 */
export function parseProgressExport(value: unknown, options: ParseOptions = {}): ProgressExport {
  const list = options.migrations ?? defaultMigrations
  const now = options.now ?? Date.now()
  if (!isObj(value) || value.format !== EXPORT_FORMAT) {
    throw new ProgressImportError('Not a secplus-trainer progress export')
  }
  if (serialisedBytes(value) > MAX_EXPORT_BYTES) {
    throw new ProgressImportError('Export is larger than 5 MB')
  }
  const current = latestVersion(list)
  const { schemaVersion, exportedAt, deviceId, records } = value
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion < 1) {
    throw new ProgressImportError('Missing or invalid schemaVersion')
  }
  if (schemaVersion > current) {
    throw new ProgressNewerVersionError(
      `Export is from a newer app version (schema ${schemaVersion}, this app reads up to ${current})`,
    )
  }
  if (!isTimestamp(exportedAt) || !isDeviceId(deviceId) || !isObj(records)) {
    throw new ProgressImportError('Malformed export header')
  }
  for (const [store, items] of Object.entries(records)) {
    if (!Array.isArray(items)) throw new ProgressImportError(`records.${store} is not an array`)
  }

  const upgraded = upgradeExportRecords(records as RawRecords, schemaVersion, list)

  const out = {} as Record<SyncedStoreName, unknown[]>
  for (const store of SYNCED_STORES) {
    const items = upgraded[store] ?? []
    out[store] = items.map((r, i) => {
      const where = `records.${store}[${i}]`
      if (
        !isObj(r) ||
        !idChecks[store](r.id) ||
        !isTimestamp(r.updatedAt) ||
        !isDeviceId(r.deviceId)
      ) {
        throw new ProgressImportError(`${where} has an invalid id, updatedAt or deviceId`)
      }
      if (r.updatedAt > now + MAX_FUTURE_SKEW_MS) {
        throw new ProgressImportError(`${where} has an updatedAt too far in the future`)
      }
      const head: Head = { id: r.id as string, updatedAt: r.updatedAt, deviceId: r.deviceId }
      const cleaned = cleaners[store](r, head)
      if (!cleaned) throw new ProgressImportError(`${where} is malformed`)
      return cleaned
    })
  }

  return {
    format: EXPORT_FORMAT,
    schemaVersion: current,
    exportedAt,
    deviceId,
    records: out as ProgressRecords,
  }
}
