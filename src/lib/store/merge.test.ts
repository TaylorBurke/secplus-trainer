import { compareVersions, isNewer, mergeActivity, mergeRecord, mergeRecordLists } from './merge'
import type { ActivityRecord, CardProgress } from './types'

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
