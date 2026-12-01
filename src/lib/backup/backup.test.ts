import { parseProgressExport } from '../store'
import { backupFileName, emptyExport, exportCounts } from '.'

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
      settings: false,
    })
  })

  it('counts records per store', () => {
    const blob = emptyExport('d')
    const rec = { id: 'x', updatedAt: 1, deviceId: 'd' }
    blob.records.questionProgress.push({ ...rec, attempts: [] }, { ...rec, id: 'y', attempts: [] })
    blob.records.settings.push(rec)
    expect(exportCounts(blob)).toMatchObject({ questions: 2, settings: true })
  })
})
