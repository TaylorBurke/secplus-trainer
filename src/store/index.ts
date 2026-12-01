/**
 * Public API of the local progress store. UI code imports from here only,
 * never from `src/lib/store/*` directly.
 */
export {
  getProgressStore,
  localDateKey,
  parseProgressExport,
  ProgressImportError,
  EXPORT_FORMAT,
  PBQ_ATTEMPT_CAP,
  QUESTION_ATTEMPT_CAP,
  SCHEMA_VERSION,
  SETTINGS_ID,
  type ActivityKind,
  type ActivityRecord,
  type CardProgress,
  type DailyGoals,
  type JsonValue,
  type MergeResult,
  type Meta,
  type PbqAttempt,
  type PbqProgress,
  type ProgressExport,
  type ProgressStore,
  type QuestionAttempt,
  type QuestionProgress,
  type Settings,
  type SettingsFields,
  type StoreChange,
  type SyncedRecordMap,
  type SyncedStoreName,
} from '../lib/store'
export {
  useCardProgress,
  usePbqProgress,
  useProgressList,
  useProgressRecord,
  useProgressStore,
  useQuestionProgress,
  useSettings,
  type StoreQuery,
} from './hooks'
export { ProgressStoreProvider } from './ProgressStoreProvider'
