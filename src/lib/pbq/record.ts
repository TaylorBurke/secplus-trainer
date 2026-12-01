/**
 * Recording PBQ results in the progress store. The PBQ runner calls this once
 * per submitted attempt:
 *
 *   const score = scorePbq(pbq, response)
 *   await recordPbqResult(store, pbq.id, score)
 */
import type { ProgressStore } from '../store/progressStore'
import type { PbqProgress } from '../store/types'

export interface RecordPbqOptions {
  /** Epoch ms of the attempt; defaults to now. */
  now?: number
}

/**
 * Appends `earned / possible` to the PBQ's history and adds one to today's
 * `pbqs` activity, in one store transaction: a failure writes neither, so a
 * retry is safe. PBQ stats read from the store (`buildPbqStats`,
 * `usePbqStats`) reflect it as soon as this resolves.
 */
export function recordPbqResult(
  store: ProgressStore,
  pbqId: string,
  score: { earned: number; possible: number },
  opts: RecordPbqOptions = {},
): Promise<PbqProgress> {
  return store.submitPbqAttempt(pbqId, {
    earned: score.earned,
    possible: score.possible,
    at: opts.now,
  })
}
