import type { SyncedRecord } from './types'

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

/**
 * Pure per-item last-write-wins merge of two record lists for one store.
 * Returns the merged list (sorted by ID) and the remote records that won.
 */
export function mergeRecordLists<T extends SyncedRecord>(
  local: readonly T[],
  remote: readonly T[],
): { merged: T[]; applied: T[] } {
  const byId = new Map(local.map((r) => [r.id, r]))
  const applied: T[] = []
  for (const r of remote) {
    if (isNewer(r, byId.get(r.id))) {
      byId.set(r.id, r)
      applied.push(r)
    }
  }
  const merged = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return { merged, applied }
}
