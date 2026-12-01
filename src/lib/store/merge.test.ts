import {
  compareVersions,
  isNewer,
  mergeActivity,
  mergeAttempts,
  mergeRecord,
  mergeRecordLists,
} from './merge'
import {
  PBQ_ATTEMPT_CAP,
  QUESTION_ATTEMPT_CAP,
  type ActivityRecord,
  type CardProgress,
  type FlagRecord,
  type PbqProgress,
  type QuestionProgress,
} from './types'

const rec = (id: string, updatedAt: number, deviceId: string, fsrs = ''): CardProgress => ({
  id,
  updatedAt,
  deviceId,
  fsrs,
})

const day = (
  updatedAt: number,
  deviceId: string,
  byDevice: ActivityRecord['byDevice'],
): ActivityRecord => ({ id: '2026-01-05', updatedAt, deviceId, byDevice })

describe('compareVersions', () => {
  it('prefers the later updatedAt regardless of device', () => {
    expect(compareVersions(rec('a', 2, 'aaa'), rec('a', 1, 'zzz'))).toBeGreaterThan(0)
    expect(compareVersions(rec('a', 1, 'zzz'), rec('a', 2, 'aaa'))).toBeLessThan(0)
  })

  it('breaks an updatedAt tie by the greater deviceId, the same way from both sides', () => {
    const a = rec('x', 5, 'device-a')
    const b = rec('x', 5, 'device-b')
    expect(compareVersions(b, a)).toBeGreaterThan(0)
    expect(compareVersions(a, b)).toBeLessThan(0)
  })

  it('treats the same updatedAt and deviceId as the same version', () => {
    expect(compareVersions(rec('x', 5, 'd'), rec('x', 5, 'd'))).toBe(0)
  })
})

describe('isNewer', () => {
  it('accepts a record with no local copy', () => {
    expect(isNewer(rec('a', 1, 'd'), undefined)).toBe(true)
  })

  it('rejects the same version so re-merging is a no-op', () => {
    expect(isNewer(rec('a', 1, 'd'), rec('a', 1, 'd'))).toBe(false)
  })

  it('rejects an older remote', () => {
    expect(isNewer(rec('a', 1, 'd'), rec('a', 2, 'd'))).toBe(false)
  })
})

describe('mergeRecordLists (last write wins)', () => {
  const local = [
    rec('q1', 10, 'A', 'local'),
    rec('q2', 30, 'A', 'local'),
    rec('q3', 7, 'A', 'local'),
  ]
  const remote = [
    rec('q1', 20, 'B', 'remote'), // newer: wins
    rec('q2', 25, 'B', 'remote'), // older: loses
    rec('q3', 7, 'B', 'remote'), // tie: B > A wins
    rec('q4', 1, 'B', 'remote'), // missing locally: added
  ]

  it('applies only remote records newer than the local copy', () => {
    const { merged, applied } = mergeRecordLists('cardProgress', local, remote)
    expect(applied.map((r) => r.id)).toEqual(['q1', 'q3', 'q4'])
    expect(merged.map((r) => `${r.id}:${r.fsrs}`)).toEqual([
      'q1:remote',
      'q2:local',
      'q3:remote',
      'q4:remote',
    ])
  })

  it('converges whichever side merges into which', () => {
    const ab = mergeRecordLists('cardProgress', local, remote).merged
    const ba = mergeRecordLists('cardProgress', remote, local).merged
    expect(ab).toEqual(ba)
  })

  it('is idempotent', () => {
    const once = mergeRecordLists('cardProgress', local, remote).merged
    const twice = mergeRecordLists('cardProgress', once, remote)
    expect(twice.merged).toEqual(once)
    expect(twice.applied).toEqual([])
  })

  it('handles empty sides', () => {
    expect(mergeRecordLists('cardProgress', [], remote).merged).toHaveLength(4)
    expect(mergeRecordLists('cardProgress', local, []).merged).toEqual(local)
  })
})

describe('activity merge', () => {
  const a = day(100, 'A', { A: { questions: 5, cards: 2, pbqs: 0 } })
  const b = day(200, 'B', { B: { questions: 1, cards: 0, pbqs: 1 } })

  it('keeps both devices when they studied the same day', () => {
    expect(mergeActivity(a, b)).toEqual(
      day(200, 'B', {
        A: { questions: 5, cards: 2, pbqs: 0 },
        B: { questions: 1, cards: 0, pbqs: 1 },
      }),
    )
  })

  it('takes the larger count per device and kind', () => {
    const older = day(300, 'B', { A: { questions: 3, cards: 4, pbqs: 0 } })
    expect(mergeActivity(a, older).byDevice.A).toEqual({ questions: 5, cards: 4, pbqs: 0 })
  })

  it('converges and is idempotent', () => {
    const ab = mergeActivity(a, b)
    expect(mergeActivity(b, a)).toEqual(ab)
    expect(mergeRecord('activity', ab, b)).toBeUndefined()
    expect(mergeRecord('activity', ab, a)).toBeUndefined()
  })

  it('applies an older remote that brings counts the local copy lacks', () => {
    const merged = mergeRecord('activity', b, a)
    expect(merged?.byDevice).toHaveProperty('A')
    expect(merged?.updatedAt).toBe(200)
  })
})

describe('attempt history merge', () => {
  const q = (
    updatedAt: number,
    deviceId: string,
    ats: number[],
    correct = true,
  ): QuestionProgress => ({
    id: 'q-1',
    updatedAt,
    deviceId,
    attempts: ats.map((at) => ({ at, correct })),
  })

  it('takes the union of attempts made on two devices between syncs', () => {
    const a = q(100, 'A', [1, 3])
    const b = q(200, 'B', [2, 4], false)
    const merged = mergeRecord('questionProgress', a, b)
    expect(merged?.attempts).toEqual([
      { at: 1, correct: true },
      { at: 2, correct: false },
      { at: 3, correct: true },
      { at: 4, correct: false },
    ])
    // Carries the newer version's stamp, like activity.
    expect(merged).toMatchObject({ updatedAt: 200, deviceId: 'B' })
  })

  it('applies an older remote that brings attempts the local copy lacks', () => {
    const merged = mergeRecord('questionProgress', q(200, 'B', [2]), q(100, 'A', [1]))
    expect(merged?.attempts.map((x) => x.at)).toEqual([1, 2])
    expect(merged).toMatchObject({ updatedAt: 200, deviceId: 'B' })
  })

  it('applies the same version when its attempts differ', () => {
    // After A pushes the union stamped with B's version, B must still take it.
    const union = q(200, 'B', [1, 2])
    expect(mergeRecord('questionProgress', q(200, 'B', [2]), union)?.attempts).toHaveLength(2)
  })

  it('de-duplicates by timestamp, so the same attempt synced back is one attempt', () => {
    const a = q(100, 'A', [1, 2])
    const ab = mergeRecord('questionProgress', a, q(200, 'B', [2, 3]))!
    expect(ab.attempts.map((x) => x.at)).toEqual([1, 2, 3])
    expect(mergeRecord('questionProgress', ab, ab)).toBeUndefined()
    expect(mergeRecord('questionProgress', ab, a)).toBeUndefined()
  })

  it('converges whichever side merges into which, and is idempotent', () => {
    const a = q(100, 'A', [1, 5, 9])
    const b = q(100, 'B', [2, 5, 7], false) // tie on updatedAt; same `at` 5, different result
    const ab = mergeRecordLists('questionProgress', [a], [b]).merged
    const ba = mergeRecordLists('questionProgress', [b], [a]).merged
    expect(ab).toEqual(ba)
    expect(mergeRecordLists('questionProgress', ab, [a]).applied).toEqual([])
    expect(mergeRecordLists('questionProgress', ab, [b]).applied).toEqual([])
  })

  it('keeps the newest attempts up to the cap', () => {
    const cap = QUESTION_ATTEMPT_CAP
    const evens = Array.from({ length: cap }, (_, i) => 2 * i)
    const odds = Array.from({ length: cap }, (_, i) => 2 * i + 1)
    const merged = mergeRecord('questionProgress', q(1, 'A', evens), q(2, 'B', odds))!
    expect(merged.attempts).toHaveLength(cap)
    expect(merged.attempts[0].at).toBe(cap)
    expect(merged.attempts.at(-1)!.at).toBe(2 * cap - 1)
  })

  it('merges PBQ histories the same way', () => {
    const p = (deviceId: string, at: number, earned: number): PbqProgress => ({
      id: 'p-1',
      updatedAt: at,
      deviceId,
      attempts: [{ at, earned, possible: 4 }],
    })
    const merged = mergeRecord('pbqProgress', p('A', 10, 1), p('B', 20, 4))
    expect(merged?.attempts.map((x) => x.earned)).toEqual([1, 4])
  })

  it('caps a merged PBQ history at PBQ_ATTEMPT_CAP, keeping the newest', () => {
    const p = (deviceId: string, ats: number[]): PbqProgress => ({
      id: 'p-1',
      updatedAt: 1,
      deviceId,
      attempts: ats.map((at) => ({ at, earned: 1, possible: 2 })),
    })
    const cap = PBQ_ATTEMPT_CAP
    const evens = Array.from({ length: cap }, (_, i) => 2 * i)
    const odds = Array.from({ length: cap }, (_, i) => 2 * i + 1)
    const merged = mergeRecord('pbqProgress', p('A', evens), p('B', odds))!
    expect(merged.attempts).toHaveLength(cap)
    expect(merged.attempts.map((x) => x.at)).toEqual(Array.from({ length: cap }, (_, i) => cap + i))
  })

  it('mergeAttempts handles empty sides', () => {
    const one = [{ at: 1, correct: true }]
    expect(mergeAttempts([], one, 5)).toEqual(one)
    expect(mergeAttempts(one, [], 5)).toEqual(one)
    expect(mergeAttempts([], [], 5)).toEqual([])
  })
})

describe('flags merge', () => {
  const flag = (
    updatedAt: number,
    deviceId: string,
    over: Partial<FlagRecord> = {},
  ): FlagRecord => ({
    id: 'q-1',
    updatedAt,
    deviceId,
    reason: 'typo',
    note: '',
    createdAt: 1,
    resolved: false,
    ...over,
  })

  it('last write wins per item, so a later resolve beats an earlier edit', () => {
    const local = flag(5, 'a', { note: 'mine' })
    const remote = flag(9, 'b', { resolved: true })
    expect(mergeRecord('flags', local, remote)).toBe(remote)
    expect(mergeRecord('flags', remote, local)).toBeUndefined()
  })

  it('adds a flag the device does not have and is idempotent', () => {
    const remote = flag(5, 'b')
    expect(mergeRecord('flags', undefined, remote)).toBe(remote)
    expect(mergeRecord('flags', remote, remote)).toBeUndefined()
  })
})
