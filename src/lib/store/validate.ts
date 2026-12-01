import {
  latestVersion,
  migrations,
  upgradeExportRecords,
  type Migration,
  type RawRecords,
} from './schema'
import {
  EXPORT_FORMAT,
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

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isOptNum = (v: unknown) => v === undefined || isNum(v)

function checkAttempts(v: unknown, check: (a: Obj) => boolean): boolean {
  return Array.isArray(v) && v.every((a) => isObj(a) && isNum(a.at) && check(a))
}

const recordChecks: Record<SyncedStoreName, (r: Obj) => boolean> = {
  questionProgress: (r) => checkAttempts(r.attempts, (a) => typeof a.correct === 'boolean'),
  cardProgress: (r) => 'fsrs' in r,
  pbqProgress: (r) => checkAttempts(r.attempts, (a) => isNum(a.earned) && isNum(a.possible)),
  settings: (r) =>
    (r.examDate === undefined || typeof r.examDate === 'string') &&
    (r.dailyGoals === undefined || isObj(r.dailyGoals)) &&
    isOptNum(r.newCardLimit),
  activity: (r) =>
    isObj(r.byDevice) &&
    Object.values(r.byDevice).every(
      (c) => isObj(c) && isNum(c.questions) && isNum(c.cards) && isNum(c.pbqs),
    ),
}

/**
 * Checks that `value` is a progress export this app can read and returns it
 * typed, upgraded to the current schema. Stores missing from the blob are
 * treated as empty. Throws `ProgressImportError` for anything else, including
 * blobs from a newer schema.
 */
export function parseProgressExport(
  value: unknown,
  list: readonly Migration[] = migrations,
): ProgressExport {
  if (!isObj(value) || value.format !== EXPORT_FORMAT) {
    throw new ProgressImportError('Not a secplus-trainer progress export')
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
    items.forEach((r, i) => {
      const ok =
        isObj(r) &&
        typeof r.id === 'string' &&
        r.id !== '' &&
        isNum(r.updatedAt) &&
        typeof r.deviceId === 'string' &&
        recordChecks[store](r)
      if (!ok) throw new ProgressImportError(`records.${store}[${i}] is malformed`)
    })
    out[store] = items
  }

  return {
    format: EXPORT_FORMAT,
    schemaVersion: current,
    exportedAt,
    deviceId,
    records: out as ProgressRecords,
  }
}
