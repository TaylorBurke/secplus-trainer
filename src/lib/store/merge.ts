import {
  PBQ_ATTEMPT_CAP,
  QUESTION_ATTEMPT_CAP,
  type ActivityCounts,
  type ActivityRecord,
  type SyncedRecord,
  type SyncedRecordMap,
  type SyncedStoreName,
} from './types'

type Version = Pick<SyncedRecord, 'updatedAt' | 'deviceId'>

/**
 * Orders two versions of the same record: positive if `a` is newer, negative
 * if `b` is newer, 0 if they are the same version. Later `updatedAt` wins; a
 * tie goes to the lexically greater `deviceId`, so every device picks the same
 * winner and repeated merges converge.
 */
export function compareVersions(a: Version, b: Version): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? 1 : -1
  if (a.deviceId === b.deviceId) return 0
  return a.deviceId > b.deviceId ? 1 : -1
}

/** True if `candidate` should replace `current` (or there is no `current`). */
export function isNewer(candidate: Version, current: Version | undefined): boolean {
  return current === undefined || compareVersions(candidate, current) > 0
}

const KINDS = ['questions', 'cards', 'pbqs'] as const

/**
 * Merges two versions of one day's activity without losing either device's
 * study. Each device only ever grows its own tallies, so the merge takes the
 * union of devices and, per device and kind, the larger count. The result
 * carries the newer version's `updatedAt` and `deviceId`, so both sides end
 * with the same record.
 */
export function mergeActivity(local: ActivityRecord, remote: ActivityRecord): ActivityRecord {
  const devices = [...new Set([...Object.keys(local.byDevice), ...Object.keys(remote.byDevice)])]
  // No prototype, so a device ID can never reach an inherited property.
  const byDevice: Record<string, ActivityCounts> = Object.create(null)
  for (const d of devices.sort()) {
    const a = Object.hasOwn(local.byDevice, d) ? local.byDevice[d] : undefined
    const b = Object.hasOwn(remote.byDevice, d) ? remote.byDevice[d] : undefined
    byDevice[d] = {
      questions: Math.max(a?.questions ?? 0, b?.questions ?? 0),
      cards: Math.max(a?.cards ?? 0, b?.cards ?? 0),
      pbqs: Math.max(a?.pbqs ?? 0, b?.pbqs ?? 0),
    }
  }
  const newer = compareVersions(remote, local) > 0 ? remote : local
  return { id: local.id, byDevice, updatedAt: newer.updatedAt, deviceId: newer.deviceId }
}

function sameCounts(a: ActivityRecord['byDevice'], b: ActivityRecord['byDevice']): boolean {
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((d) => Object.hasOwn(b, d) && KINDS.every((k) => b[d][k] === a[d][k]))
  )
}

/** A flat attempt object as canonical text (sorted keys), to order attempts by content. */
function attemptKey(attempt: { at: number }): string {
  return JSON.stringify(attempt, Object.keys(attempt).sort())
}

/**
 * Union of two attempt histories, oldest first, keeping the newest `cap`.
 * Attempts are de-duplicated by `at`: the same attempt synced back from the
 * other device collapses into one. If two different attempts share an `at`
 * (practically never), the one with the greater canonical text is kept, so the
 * result doesn't depend on which side is local and repeated merges converge.
 */
export function mergeAttempts<T extends { at: number }>(
  a: readonly T[],
  b: readonly T[],
  cap: number,
): T[] {
  const byAt = new Map<number, T>()
  for (const attempt of [...a, ...b]) {
    const current = byAt.get(attempt.at)
    if (current === undefined || attemptKey(attempt) > attemptKey(current)) {
      byAt.set(attempt.at, attempt)
    }
  }
  return [...byAt.values()].sort((x, y) => x.at - y.at).slice(-cap)
}

type AttemptRecord = SyncedRecord & { attempts: { at: number }[] }

/**
 * Merges two versions of one attempt history (question or PBQ) without losing
 * attempts made on either device between syncs: the union of attempts (see
 * `mergeAttempts`), carrying the newer version's `updatedAt` and `deviceId` so
 * both sides end with the same record.
 */
export function mergeAttemptRecord<R extends AttemptRecord>(local: R, remote: R, cap: number): R {
  const newer = compareVersions(remote, local) > 0 ? remote : local
  return {
    ...newer,
    attempts: mergeAttempts(local.attempts, remote.attempts, cap),
  }
}

function sameAttempts(a: readonly { at: number }[], b: readonly { at: number }[]): boolean {
  return a.length === b.length && a.every((x, i) => attemptKey(x) === attemptKey(b[i]))
}

const ATTEMPT_CAPS: Partial<Record<SyncedStoreName, number>> = {
  questionProgress: QUESTION_ATTEMPT_CAP,
  pbqProgress: PBQ_ATTEMPT_CAP,
}

/**
 * Decides what a remote record does to the local copy of the same item.
 * Returns the record to store, or undefined if the local copy stays as it is.
 *
 * - `activity`: per-device union (see `mergeActivity`).
 * - `questionProgress`, `pbqProgress`: union of attempts by `at`, capped (see
 *   `mergeAttemptRecord`).
 * - every other store: last write wins (see `compareVersions`).
 *
 * Every rule is commutative and idempotent, so two devices that merge each
 * other's records end with identical stores.
 */
export function mergeRecord<K extends SyncedStoreName>(
  store: K,
  local: SyncedRecordMap[K] | undefined,
  remote: SyncedRecordMap[K],
): SyncedRecordMap[K] | undefined {
  if (local === undefined) return remote
  if (store === 'activity') {
    const l = local as ActivityRecord
    const merged = mergeActivity(l, remote as ActivityRecord)
    const unchanged = compareVersions(merged, l) === 0 && sameCounts(merged.byDevice, l.byDevice)
    return unchanged ? undefined : (merged as SyncedRecordMap[K])
  }
  const cap = ATTEMPT_CAPS[store]
  if (cap !== undefined) {
    const l = local as AttemptRecord
    const merged = mergeAttemptRecord(l, remote as AttemptRecord, cap)
    const unchanged = compareVersions(merged, l) === 0 && sameAttempts(merged.attempts, l.attempts)
    return unchanged ? undefined : (merged as SyncedRecordMap[K])
  }
  return isNewer(remote, local) ? remote : undefined
}

/**
 * Pure per-item merge of two record lists for one store, using `mergeRecord`.
 * Returns the merged list (sorted by ID) and the records that changed it.
 */
export function mergeRecordLists<K extends SyncedStoreName>(
  store: K,
  local: readonly SyncedRecordMap[K][],
  remote: readonly SyncedRecordMap[K][],
): { merged: SyncedRecordMap[K][]; applied: SyncedRecordMap[K][] } {
  const byId = new Map<string, SyncedRecordMap[K]>(local.map((r) => [r.id, r]))
  const applied: SyncedRecordMap[K][] = []
  for (const r of remote) {
    const next = mergeRecord(store, byId.get(r.id), r)
    if (next) {
      byId.set(r.id, next)
      applied.push(next)
    }
  }
  const merged = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return { merged, applied }
}
