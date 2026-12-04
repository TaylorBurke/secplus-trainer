import { parseProgressExport } from '../store'
import { backupFileName, emptyExport, exportCounts, restamp } from '.'

describe('backup helpers', () => {
  it('names the file with the local date, zero padded', () => {
    expect(backupFileName(new Date(2026, 0, 5, 23, 59))).toBe('secplus-progress-2026-01-05.json')
    expect(backupFileName(new Date(2026, 11, 31))).toBe('secplus-progress-2026-12-31.json')
  })

  it('builds an empty export the parser accepts', () => {
    const blob = emptyExport('device-1', 1_000)
    expect(() => parseProgressExport(blob, { now: 1_000 })).not.toThrow()
    expect(exportCounts(blob)).toEqual({
      questions: 0,
      cards: 0,
      pbqs: 0,
      days: 0,
      flags: 0,
      reads: 0,
      favourites: 0,
      settings: false,
    })
  })

  it('counts records per store', () => {
    const blob = emptyExport('d')
    const rec = { id: 'x', updatedAt: 1, deviceId: 'd' }
    blob.records.questionProgress.push({ ...rec, attempts: [] }, { ...rec, id: 'y', attempts: [] })
    blob.records.settings.push(rec)
    blob.records.flags.push(
      { ...rec, id: 'f1', reason: 'typo', note: '', createdAt: 1, resolved: false },
      { ...rec, id: 'f2', reason: 'typo', note: '', createdAt: 1, resolved: false, deleted: true },
    )
    blob.records.readProgress.push({ ...rec, readAt: 1 }, { ...rec, id: 'y', readAt: null })
    blob.records.favourites.push({ ...rec, favourite: true }, { ...rec, id: 'y', favourite: false })
    expect(exportCounts(blob)).toMatchObject({
      questions: 2,
      settings: true,
      flags: 1,
      reads: 1,
      favourites: 1,
    })
  })
})

describe('restamp', () => {
  it('sets every record updatedAt to now without touching the original', () => {
    const blob = emptyExport('d')
    const rec = { id: 'x', updatedAt: 5, deviceId: 'd' }
    blob.records.questionProgress.push({ ...rec, attempts: [] })
    blob.records.settings.push({ ...rec, id: 'settings' })
    const out = restamp(blob, 99)
    expect(out.records.questionProgress[0].updatedAt).toBe(99)
    expect(out.records.settings[0]).toEqual({ ...rec, id: 'settings', updatedAt: 99 })
    expect(blob.records.settings[0].updatedAt).toBe(5)
    expect(() => parseProgressExport(out, { now: 99 })).not.toThrow()
  })
})
