/**
 * Record shapes for the local progress store.
 *
 * Every synced record is per item, keyed by a stable content ID, and carries
 * `updatedAt` (epoch ms) plus the `deviceId` that last wrote it. Sync (#24)
 * merges these per item: last write wins (ties broken by `deviceId`), except
 * attempt histories and activity, which take the union of both sides (see
 * `mergeRecord`).
 */

/**
 * Any value that survives `JSON.stringify` / `JSON.parse` unchanged. Declare
 * shapes stored as this with a `type` alias, not an `interface`: interfaces
 * aren't assignable to the index signature.
 */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/** Fields every synced record carries. */
export interface SyncedRecord {
  /** Stable item ID (question, card, PBQ or read ID, a local date, or `SETTINGS_ID`). */
  id: string
  /** Epoch ms of the last write. */
  updatedAt: number
  /** Device that made the last write. */
  deviceId: string
}

export interface QuestionAttempt {
  /** Epoch ms when the answer was submitted. */
  at: number
  correct: boolean
}

/** Attempt history for one quiz question, oldest first, capped. */
export interface QuestionProgress extends SyncedRecord {
  attempts: QuestionAttempt[]
}

/**
 * Scheduler state for one card. The store treats `fsrs` as opaque; #11 owns
 * its shape. It must be plain JSON so it round-trips through export/import
 * unchanged: store dates as epoch ms or ISO strings, because a `Date` is
 * silently turned into a string on save.
 */
export interface CardProgress extends SyncedRecord {
  fsrs: JsonValue
}

export interface PbqAttempt {
  /** Epoch ms when the PBQ was submitted. */
  at: number
  /** Points earned; the score as a fraction is `earned / possible`. */
  earned: number
  possible: number
}

/** Attempt history for one PBQ, oldest first, capped. */
export interface PbqProgress extends SyncedRecord {
  attempts: PbqAttempt[]
}

export interface DailyGoals {
  questions?: number
  cards?: number
  pbqs?: number
}

/**
 * User-editable settings. All optional, so later tickets can add fields
 * without a migration. Each field needs a validator in `settingsFields`
 * (validate.ts; the compiler enforces it), since writes and imports drop or
 * reject anything it doesn't know.
 */
export interface SettingsFields {
  /** Exam date as a local `YYYY-MM-DD`. */
  examDate?: string
  dailyGoals?: DailyGoals
  /** Daily limit on new cards (#11 defaults this to 20). */
  newCardLimit?: number
}

/** The single settings record, stored under `SETTINGS_ID`. */
export interface Settings extends SyncedRecord, SettingsFields {}

export type ActivityKind = 'questions' | 'cards' | 'pbqs'

export type ActivityCounts = Record<ActivityKind, number>

/**
 * Study counts for one local date, keyed by `YYYY-MM-DD`; drives streaks.
 * Counts are kept per device so sync can merge two devices that studied the
 * same day without losing either side (each device only grows its own entry).
 * Use `activityTotals` for the day's totals.
 */
export interface ActivityRecord extends SyncedRecord {
  byDevice: Record<string, ActivityCounts>
}

export type FlagReason = 'wrong-answer' | 'unclear' | 'typo' | 'other'

export const FLAG_REASONS: readonly FlagReason[] = ['wrong-answer', 'unclear', 'typo', 'other']

/** Longest flag note accepted. */
export const MAX_FLAG_NOTE_LENGTH = 1000

/**
 * "This item needs fixing", keyed by the question, card or PBQ ID (one ID
 * space). Merged last write wins per item.
 */
export interface FlagRecord extends SyncedRecord {
  reason: FlagReason
  note: string
  /** Epoch ms when the flag was raised (reset when a resolved flag is raised again). */
  createdAt: number
  resolved: boolean
  /**
   * Tombstone: the flag was deleted. Kept so sync spreads the delete instead
   * of an older copy bringing the flag back; hidden by the UI and exports.
   */
  deleted?: boolean
}

/** Whether a case-study read (#116) is finished, keyed by read ID. */
export interface ReadProgress extends SyncedRecord {
  /** Epoch ms the read was last finished; null once marked unread. */
  readAt: number | null
}

/**
 * A starred item, keyed by content ID (reads for now). Unstarring keeps the
 * record with `favourite: false` rather than deleting it, so sync spreads it.
 */
export interface FavouriteRecord extends SyncedRecord {
  favourite: boolean
}

/** The synced object stores and the record type each holds. */
export interface SyncedRecordMap {
  questionProgress: QuestionProgress
  cardProgress: CardProgress
  pbqProgress: PbqProgress
  settings: Settings
  activity: ActivityRecord
  flags: FlagRecord
  readProgress: ReadProgress
  favourites: FavouriteRecord
}

export type SyncedStoreName = keyof SyncedRecordMap

/**
 * Device-local state. Never exported, imported or merged. The sync passphrase
 * also lives in the meta record but is left out of this type and of
 * `getMeta()`; read it with `getSyncPassphrase()`.
 */
export interface Meta {
  deviceId: string
  /** Epoch ms of the last successful sync, or null if never synced. */
  lastSyncAt: number | null
  schemaVersion: number
}

/** All synced records, grouped by store. */
export type ProgressRecords = { [K in SyncedStoreName]: SyncedRecordMap[K][] }

/** The JSON blob used for backup (`exportAll`/`importAll`) and for sync. */
export interface ProgressExport {
  format: typeof EXPORT_FORMAT
  schemaVersion: number
  /** Epoch ms when the blob was made. */
  exportedAt: number
  /** Device that made the blob (informational). */
  deviceId: string
  records: ProgressRecords
}

export const EXPORT_FORMAT = 'secplus-trainer-progress'

export const SYNCED_STORES: readonly SyncedStoreName[] = [
  'questionProgress',
  'cardProgress',
  'pbqProgress',
  'settings',
  'activity',
  'flags',
  'readProgress',
  'favourites',
]

/** ID of the single settings record. */
export const SETTINGS_ID = 'settings'

export const QUESTION_ATTEMPT_CAP = 20
export const PBQ_ATTEMPT_CAP = 20

/** Emitted after any write; `id` is absent when many records changed at once. */
export interface StoreChange {
  store: SyncedStoreName | 'meta'
  id?: string
}
