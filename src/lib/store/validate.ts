import {
  latestVersion,
  migrations as defaultMigrations,
  upgradeExportRecords,
  type Migration,
  type RawRecords,
} from './schema'
import {
  EXPORT_FORMAT,
  PBQ_ATTEMPT_CAP,
  QUESTION_ATTEMPT_CAP,
  SYNCED_STORES,
  type ProgressExport,
  type ProgressRecords,
  type SyncedStoreName,
} from './types'

/** Thrown when a blob passed to `importAll` or `mergeRecords` is not a valid export. */
export class ProgressImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProgressImportError'
  }
}

/** Largest blob accepted, measured as UTF-8 JSON. */
export const MAX_EXPORT_BYTES = 5 * 1024 * 1024
/** How far in the future a record's `updatedAt` may be (clock skew allowance). */
export const MAX_FUTURE_SKEW_MS = 24 * 60 * 60 * 1000

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isOptNum = (v: unknown) => v === undefined || isNum(v)

function checkAttempts(v: unknown, check: (a: Obj) => boolean): boolean {
  return Array.isArray(v) && v.every((a) => isObj(a) && isNum(a.at) && check(a))
}

const recordChecks: Record<SyncedStoreName, (r: Obj) => boolean> = {
  questionProgress: (r) => checkAttempts(r.attempts, (a) => typeof a.correct === 'boolean'),
  cardProgress: (r) => 'fsrs' in r && r.fsrs !== undefined,
  pbqProgress: (r) =>
    checkAttempts(
      r.attempts,
      (a) => isNum(a.earned) && isNum(a.possible) && a.possible > 0 && a.earned >= 0,
    ) && (r.attempts as Obj[]).every((a) => (a.earned as number) <= (a.possible as number)),
  settings: (r) =>
    (r.examDate === undefined || typeof r.examDate === 'string') &&
    (r.dailyGoals === undefined ||
      (isObj(r.dailyGoals) && Object.values(r.dailyGoals).every(isOptNum))) &&
    isOptNum(r.newCardLimit),
  activity: (r) =>
    isObj(r.byDevice) &&
    Object.values(r.byDevice).every(
      (c) => isObj(c) && isNum(c.questions) && isNum(c.cards) && isNum(c.pbqs),
    ),
}

/** Keeps the most recent `cap` attempts, oldest first. */
function capAttempts(r: Obj, cap: number): Obj {
  const attempts = [...(r.attempts as { at: number }[])].sort((a, b) => a.at - b.at)
  return attempts.length > cap ? { ...r, attempts: attempts.slice(-cap) } : { ...r, attempts }
}

const normalise: Partial<Record<SyncedStoreName, (r: Obj) => Obj>> = {
  questionProgress: (r) => capAttempts(r, QUESTION_ATTEMPT_CAP),
  pbqProgress: (r) => capAttempts(r, PBQ_ATTEMPT_CAP),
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
 * Checks that `value` is a progress export this app can read and returns it
 * typed, upgraded to the current schema, with attempt histories sorted and
 * capped. Stores missing from the blob are treated as empty. Throws
 * `ProgressImportError` for anything else: blobs over `MAX_EXPORT_BYTES`,
 * blobs from a newer schema, malformed records, and records stamped more
 * than `MAX_FUTURE_SKEW_MS` in the future (they would win every later merge).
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
    throw new ProgressImportError(
      `Export is from a newer app version (schema ${schemaVersion}, this app reads up to ${current})`,
    )
  }
  if (!isNum(exportedAt) || typeof deviceId !== 'string' || !isObj(records)) {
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
      const ok =
        isObj(r) &&
        typeof r.id === 'string' &&
        r.id !== '' &&
        Number.isSafeInteger(r.updatedAt) &&
        typeof r.deviceId === 'string' &&
        recordChecks[store](r)
      if (!ok) throw new ProgressImportError(`${where} is malformed`)
      if ((r.updatedAt as number) > now + MAX_FUTURE_SKEW_MS) {
        throw new ProgressImportError(`${where} has an updatedAt too far in the future`)
      }
      return normalise[store]?.(r) ?? r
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
