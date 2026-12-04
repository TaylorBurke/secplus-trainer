/**
 * Pure helpers for the Settings backup and reset sections: the download file
 * name, the counts shown in the import preview, and the empty export used to
 * reset local progress (`importAll` replaces everything, so an empty blob
 * clears it).
 */
import { EXPORT_FORMAT, SCHEMA_VERSION, type ProgressExport } from '../store'

const pad = (n: number) => String(n).padStart(2, '0')

/** `secplus-progress-YYYY-MM-DD.json`, using the local date. */
export function backupFileName(date: Date = new Date()): string {
  return `secplus-progress-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`
}

export interface ExportCounts {
  questions: number
  cards: number
  pbqs: number
  /** Days with recorded study activity. */
  days: number
  /** Flags on items (deleted ones not counted). */
  flags: number
  /** Case-study reads finished. */
  reads: number
  /** Starred items. */
  favourites: number
  /** Whether a settings record is included. */
  settings: boolean
}

export function exportCounts(blob: Pick<ProgressExport, 'records'>): ExportCounts {
  const r = blob.records
  return {
    questions: r.questionProgress.length,
    cards: r.cardProgress.length,
    pbqs: r.pbqProgress.length,
    days: r.activity.length,
    flags: r.flags.filter((f) => !f.deleted).length,
    reads: r.readProgress.filter((p) => p.readAt !== null).length,
    favourites: r.favourites.filter((f) => f.favourite).length,
    settings: r.settings.length > 0,
  }
}

/** A valid export with no records. Importing it clears all local progress. */
export function emptyExport(deviceId: string, now: number = Date.now()): ProgressExport {
  return {
    format: EXPORT_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: now,
    deviceId,
    records: {
      questionProgress: [],
      cardProgress: [],
      pbqProgress: [],
      settings: [],
      activity: [],
      flags: [],
      readProgress: [],
      favourites: [],
    },
  }
}

/**
 * Copy of a parsed export with every record's `updatedAt` set to `now`. After
 * a restore, sync merges per item by `updatedAt`, so records that keep their
 * old stamps would lose to newer copies on the server; fresh stamps make the
 * restore win and spread to other devices.
 */
export function restamp(blob: ProgressExport, now: number = Date.now()): ProgressExport {
  const records = {} as Record<string, unknown[]>
  for (const [store, items] of Object.entries(blob.records)) {
    records[store] = (items as { updatedAt: number }[]).map((r) => ({ ...r, updatedAt: now }))
  }
  return { ...blob, records: records as unknown as ProgressExport['records'] }
}
