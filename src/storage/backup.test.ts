import { beforeEach, expect, test } from 'bun:test'
import {
  applyRestore,
  BACKUP_SCHEMA_VERSION,
  backupFileName,
  createBackup,
  exportBackup,
  parseBackup,
  PRE_RESTORE_BACKUP_KEY,
  previewRestore,
  recoverPendingRestore,
  serializeBackup,
} from './backup'
import { loadAllRecords, loadWorkoutHistoryRecords, saveRecord } from './daily-record'
import { loadSettings, saveSettings, type AppSettings } from './settings'
import type { DailyRecord } from '../types'
import { addDaysToDateKey } from '../utils/date-key'
import { createVisibilityTracker, getInactiveTimeRatio } from '../hooks/use-visibility'

function createMemoryStorage(): Storage {
  const data = new Map<string, string>()

  return {
    get length() {
      return data.size
    },
    clear() {
      data.clear()
    },
    getItem(key: string) {
      return data.get(key) ?? null
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null
    },
    removeItem(key: string) {
      data.delete(key)
    },
    setItem(key: string, value: string) {
      data.set(key, value)
    },
  }
}

function sampleRecord(date: string, seed = 0): DailyRecord {
  return {
    date,
    plank: {
      target_sec: 60 + seed,
      actual_sec: 55 + seed,
      success: seed % 2 === 0,
      ...(seed % 4 === 0 ? { inactive_time_ratio: 0.25, cancelled: seed % 8 === 0 } : {}),
    },
    squat: { target_reps: 20 + seed, actual_reps: 20 + seed, success: true },
    pushup: { target_reps: 15, actual_reps: 12 + (seed % 4), success: false },
    deadhang: { target_sec: 30, actual_sec: 30, success: true },
    dumbbell: seed % 3 === 0 ? null : { target_reps: 10, actual_reps: 10, success: true },
    fatigue: (seed % 10) / 10,
    F_P: 0.3,
    F_S: 0.2,
    F_U: 0.1,
    F_D: 0.05,
    F_DB: 0.05,
    F_total_raw: 0.5 + seed,
    inactive_time_ratio: 0.1,
    flag_suspicious: seed % 7 === 0,
    squat_completed: true,
    pushup_completed: seed % 2 === 1,
    dumbbell_completed: false,
    ...(seed % 5 === 0 ? { day_type: 'recovery' as const } : {}),
  }
}

function sampleSettings(): AppSettings {
  return {
    exercises: {
      plank: { enabled: true },
      squat: { enabled: false },
      pushup: { enabled: true },
      deadhang: { enabled: false },
      dumbbell: { enabled: true },
    },
    countdownSec: 3,
  }
}

function seedThirtyDays(): DailyRecord[] {
  const records = Array.from({ length: 30 }, (_, i) => sampleRecord(addDaysToDateKey('2026-09-01', i), i))
  for (const record of records) saveRecord(record)
  saveSettings(sampleSettings())
  return records
}

function snapshotStorage(): Record<string, string | null> {
  return {
    'daily-records': localStorage.getItem('daily-records'),
    'app-settings': localStorage.getItem('app-settings'),
    [PRE_RESTORE_BACKUP_KEY]: localStorage.getItem(PRE_RESTORE_BACKUP_KEY),
  }
}

function parseOk(text: string) {
  const result = parseBackup(text)
  if (!result.ok) throw new Error(`expected valid backup, got: ${result.error}`)
  return result.backup
}

beforeEach(() => {
  ;(globalThis as { localStorage: Storage }).localStorage = createMemoryStorage()
})

test('export → restore into empty storage → identical to original (30 days + settings)', () => {
  const original = seedThirtyDays()
  const text = serializeBackup(createBackup(new Date('2026-10-01T00:00:00Z')))

  ;(globalThis as { localStorage: Storage }).localStorage = createMemoryStorage()
  const backup = parseOk(text)
  applyRestore(backup, { conflicts: {}, includeSettings: true })

  expect(loadAllRecords()).toEqual(original)
  expect(loadSettings()).toEqual(sampleSettings())
})

test('backup keeps a workout without a core success and a disabled countdown', () => {
  const record = sampleRecord('2026-09-01', 1)
  record.squat = { target_reps: 20, actual_reps: 8, success: false }
  saveRecord(record)
  saveSettings({ ...loadSettings(), countdownSec: 0 })

  const backup = parseOk(serializeBackup(createBackup()))
  localStorage.clear()
  applyRestore(backup, { conflicts: {}, includeSettings: true })

  expect(loadAllRecords()).toEqual([record])
  expect(loadSettings().countdownSec).toBe(0)
})

test('backup file carries schema_version and exported_at', () => {
  seedThirtyDays()
  const json = JSON.parse(serializeBackup(createBackup(new Date('2026-10-01T00:00:00Z'))))

  expect(json.schema_version).toBe(BACKUP_SCHEMA_VERSION)
  expect(json.app).toBe('daily-plank-squat')
  expect(json.exported_at).toBe('2026-10-01T00:00:00.000Z')
  expect(json.records).toHaveLength(30)
})

test('preview lists same-date conflicts and new dates', () => {
  saveRecord(sampleRecord('2026-09-01', 1))
  saveRecord(sampleRecord('2026-09-02', 2))

  const backup = parseOk(serializeBackup({
    ...createBackup(),
    records: [sampleRecord('2026-09-01', 9), sampleRecord('2026-09-02', 2), sampleRecord('2026-09-03', 3)],
  }))
  const preview = previewRestore(backup)

  expect(preview.newDates).toEqual(['2026-09-03'])
  expect(preview.conflicts.map((c) => c.date)).toEqual(['2026-09-01'])
  expect(preview.identicalDates).toEqual(['2026-09-02'])
})

test('apply honors per-date conflict choices', () => {
  const existingA = sampleRecord('2026-09-01', 1)
  const existingB = sampleRecord('2026-09-02', 2)
  saveRecord(existingA)
  saveRecord(existingB)

  const incomingA = sampleRecord('2026-09-01', 11)
  const incomingB = sampleRecord('2026-09-02', 12)
  const backup = parseOk(serializeBackup({ ...createBackup(), records: [incomingA, incomingB] }))

  applyRestore(backup, { conflicts: { '2026-09-01': 'replace', '2026-09-02': 'keep' }, includeSettings: false })

  expect(loadAllRecords()).toEqual([incomingA, existingB])
})

test('unresolved conflicts default to keeping existing records', () => {
  const existing = sampleRecord('2026-09-01', 1)
  saveRecord(existing)
  const backup = parseOk(serializeBackup({ ...createBackup(), records: [sampleRecord('2026-09-01', 5)] }))

  applyRestore(backup, { conflicts: {}, includeSettings: false })

  expect(loadAllRecords()).toEqual([existing])
})

test('restoring the same file twice keeps records intact without duplicates', () => {
  const original = seedThirtyDays()
  const backup = parseOk(serializeBackup(createBackup()))

  applyRestore(backup, { conflicts: {}, includeSettings: true })
  applyRestore(backup, { conflicts: {}, includeSettings: true })

  expect(loadAllRecords()).toEqual(original)
  expect(previewRestore(backup).conflicts).toEqual([])
  expect(previewRestore(backup).newDates).toEqual([])
})

test('apply snapshots existing raw data to the pre-restore key first', () => {
  seedThirtyDays()
  const beforeRecords = localStorage.getItem('daily-records')
  const beforeSettings = localStorage.getItem('app-settings')
  const backup = parseOk(serializeBackup({ ...createBackup(), records: [sampleRecord('2027-01-01', 1)] }))

  applyRestore(backup, { conflicts: {}, includeSettings: true }, new Date('2026-10-02T00:00:00Z'))

  const snapshot = JSON.parse(localStorage.getItem(PRE_RESTORE_BACKUP_KEY) ?? 'null')
  expect(snapshot.saved_at).toBe('2026-10-02T00:00:00.000Z')
  expect(snapshot['daily-records']).toBe(beforeRecords)
  expect(snapshot['app-settings']).toBe(beforeSettings)
})

test('apply rolls back when a storage write fails', () => {
  seedThirtyDays()
  const before = snapshotStorage()
  const backup = parseOk(serializeBackup({ ...createBackup(), records: [sampleRecord('2027-01-01', 1)] }))

  const storage = localStorage
  const realSetItem = storage.setItem.bind(storage)
  storage.setItem = (key: string, value: string) => {
    if (key === 'app-settings') throw new Error('QuotaExceededError')
    realSetItem(key, value)
  }

  expect(() => applyRestore(backup, { conflicts: {}, includeSettings: true })).toThrow()
  storage.setItem = realSetItem

  expect(localStorage.getItem('daily-records')).toBe(before['daily-records'])
  expect(localStorage.getItem('app-settings')).toBe(before['app-settings'])
})

test('export skips stored records that would fail import, so every export restores', () => {
  const valid = sampleRecord('2026-09-01', 1)
  localStorage.setItem('daily-records', JSON.stringify([
    valid,
    { ...sampleRecord('2026-09-02', 2), date: '2026-9-2' },
    { ...sampleRecord('2026-09-03', 3), fatigue: 1.2 },
  ]))

  const { backup, skippedDates } = exportBackup()

  expect(skippedDates).toEqual(['2026-09-03', '2026-9-2'])
  expect(parseOk(serializeBackup(backup)).records).toEqual([valid])
})

test('backup file name uses the local export date', () => {
  const exportedAt = new Date(2026, 9, 17, 0, 30)
  expect(backupFileName(createBackup(exportedAt))).toBe('daily-plank-squat-backup-2026-10-17.json')
})

const validEnvelope = () => JSON.parse(serializeBackup({
  ...createBackup(),
  records: [sampleRecord('2026-09-01', 1)],
  settings: sampleSettings(),
}))

const invalidCases: Array<[string, () => string]> = [
  ['non-JSON text', () => '{not json'],
  ['JSON array', () => '[]'],
  ['missing schema_version', () => JSON.stringify({ ...validEnvelope(), schema_version: undefined })],
  ['future schema_version', () => JSON.stringify({ ...validEnvelope(), schema_version: 999 })],
  ['object schema_version', () => JSON.stringify({ ...validEnvelope(), schema_version: { toString: '1' } })],
  ['unparseable exported_at', () => JSON.stringify({ ...validEnvelope(), exported_at: 'yesterday' })],
  ['wrong app id', () => JSON.stringify({ ...validEnvelope(), app: 'other-app' })],
  ['records not an array', () => JSON.stringify({ ...validEnvelope(), records: {} })],
  ['malformed date', () => JSON.stringify({ ...validEnvelope(), records: [{ ...sampleRecord('2026-9-1'), date: '2026-9-1' }] })],
  ['impossible date', () => JSON.stringify({ ...validEnvelope(), records: [sampleRecord('2026-02-30')] })],
  ['duplicate dates', () => JSON.stringify({ ...validEnvelope(), records: [sampleRecord('2026-09-01'), sampleRecord('2026-09-01')] })],
  ['negative reps', () => JSON.stringify({
    ...validEnvelope(),
    records: [{ ...sampleRecord('2026-09-01'), squat: { target_reps: 20, actual_reps: -1, success: true } }],
  })],
  ['fatigue above 1', () => JSON.stringify({ ...validEnvelope(), records: [{ ...sampleRecord('2026-09-01'), fatigue: 1.5 }] })],
  ['plank inactive ratio above 1', () => JSON.stringify({
    ...validEnvelope(),
    records: [{ ...sampleRecord('2026-09-01'), plank: { target_sec: 60, actual_sec: 60, success: true, inactive_time_ratio: 1.5 } }],
  })],
  ['non-boolean plank cancelled', () => JSON.stringify({
    ...validEnvelope(),
    records: [{ ...sampleRecord('2026-09-01'), plank: { target_sec: 60, actual_sec: 60, success: true, cancelled: 'no' } }],
  })],
  ['missing plank', () => JSON.stringify({ ...validEnvelope(), records: [{ ...sampleRecord('2026-09-01'), plank: undefined }] })],
  ['unknown day_type', () => JSON.stringify({ ...validEnvelope(), records: [{ ...sampleRecord('2026-09-01'), day_type: 'rest' }] })],
  ['countdown out of range', () => JSON.stringify({ ...validEnvelope(), settings: { ...sampleSettings(), countdownSec: 60 } })],
  ['settings missing an exercise', () => JSON.stringify({
    ...validEnvelope(),
    settings: { countdownSec: 5, exercises: { plank: { enabled: true } } },
  })],
]

for (const [label, makeText] of invalidCases) {
  test(`rejects corrupt backup (${label}) and leaves storage unchanged`, () => {
    seedThirtyDays()
    const before = snapshotStorage()

    const result = parseBackup(makeText())

    expect(result.ok).toBe(false)
    expect(snapshotStorage()).toEqual(before)
  })
}

for (const exercise of ['plank', 'deadhang'] as const) {
  for (const success of [true, false]) {
    test(`restore compares legacy ${exercise} defaults symmetrically (success=${success})`, () => {
      const legacy = sampleRecord('2026-09-01', 1)
      legacy[exercise].success = success
      const explicit = structuredClone(legacy)
      explicit[exercise].inactive_time_ratio = legacy.inactive_time_ratio
      explicit[exercise].cancelled = !success
      for (const [existing, incoming] of [[legacy, explicit], [explicit, legacy]]) {
        saveRecord(existing)
        const backup = parseOk(serializeBackup({ ...createBackup(), records: [incoming] }))
        expect(previewRestore(backup).identicalDates).toEqual([legacy.date])
        expect(previewRestore(backup).conflicts).toEqual([])
        applyRestore(backup, { conflicts: {}, includeSettings: false })
        expect(loadAllRecords()).toEqual([existing])
      }
    })
  }

  test(`restore still detects meaningful ${exercise} metadata differences`, () => {
    const legacy = sampleRecord('2026-09-01', 1)
    saveRecord(legacy)
    for (const metadata of [{ inactive_time_ratio: 0 }, { cancelled: legacy[exercise].success }]) {
      const incoming = structuredClone(legacy)
      Object.assign(incoming[exercise], metadata)
      const backup = parseOk(serializeBackup({ ...createBackup(), records: [incoming] }))
      expect(previewRestore(backup).conflicts.map((conflict) => conflict.date)).toEqual([legacy.date])
    }
  })
}

for (const exercise of ['plank', 'deadhang'] as const) {
  test(`restore normalizes skipped legacy ${exercise} to writer defaults`, () => {
    const legacy = sampleRecord('2026-09-01', 1)
    legacy[exercise] = { target_sec: 60, actual_sec: 0, success: false }
    const explicit = structuredClone(legacy)
    explicit[exercise].inactive_time_ratio = 0
    explicit[exercise].cancelled = false
    for (const [existing, incoming] of [[legacy, explicit], [explicit, legacy]]) {
      saveRecord(existing)
      const backup = parseOk(serializeBackup({ ...createBackup(), records: [incoming] }))
      expect(previewRestore(backup).identicalDates).toEqual([legacy.date])
    }
  })
}

test('restore ignores ratio roundoff from a restored visibility tracker', () => {
  const legacy = sampleRecord('2026-09-01', 1)
  legacy.plank.actual_sec = 3
  legacy.plank.success = true
  legacy.inactive_time_ratio = 0.1
  const explicit = structuredClone(legacy)
  const tracker = createVisibilityTracker()
  tracker.hiddenDurationMs = legacy.inactive_time_ratio * legacy.plank.actual_sec * 1000
  const ratio = getInactiveTimeRatio(tracker, legacy.plank.actual_sec * 1000, 0)
  expect(ratio).not.toBe(legacy.inactive_time_ratio)
  explicit.plank.inactive_time_ratio = ratio
  explicit.inactive_time_ratio = ratio
  for (const [existing, incoming] of [[legacy, explicit], [explicit, legacy]]) {
    saveRecord(existing)
    const backup = parseOk(serializeBackup({ ...createBackup(), records: [incoming] }))
    expect(previewRestore(backup).identicalDates).toEqual([legacy.date])
  }
})

test('a backup holding a 0-second timed success matches the corrected stored record', () => {
  const record = sampleRecord('2026-09-01')
  record.plank = { target_sec: 60, actual_sec: 0, success: true, cancelled: false }
  record.deadhang = { target_sec: 30, actual_sec: 0, success: true, cancelled: false }
  saveRecord(record)

  const backup = parseOk(serializeBackup({ ...createBackup(), records: [record] }))
  expect(backup.records[0]?.plank.success).toBe(false)
  expect(backup.records[0]?.deadhang.success).toBe(false)
  expect(previewRestore(backup).identicalDates).toEqual([record.date])
})

const withoutPlankTarget = (date: string) => ({ ...sampleRecord(date, 1), plank: { actual_sec: 45, success: true }, extra: 'kept' })

test('restore keeps every stored entry it does not replace, as it was', () => {
  const unreadable = { date: '2026-08-02', note: 'no exercises' }
  const readable = { ...sampleRecord('2026-08-03', 3), extra: 'kept' }
  const replaced = sampleRecord('2026-08-04', 4)
  const stored = [withoutPlankTarget('2026-08-01'), unreadable, null, readable]
  localStorage.setItem('daily-records', JSON.stringify([...stored, replaced]))
  const incoming = sampleRecord('2026-08-04', 9)
  const added = sampleRecord('2026-08-05', 5)
  const backup = parseOk(serializeBackup({ ...createBackup(), records: [incoming, added] }))

  applyRestore(backup, { conflicts: { '2026-08-04': 'replace' }, includeSettings: false })

  expect(JSON.parse(localStorage.getItem('daily-records') ?? '')).toEqual([...stored, incoming, added])
})

test('a backup date whose stored entry is not a full record is a conflict, kept unless replaced', () => {
  const unreadable = { date: '2026-08-02', note: 'no exercises' }
  const stored = [withoutPlankTarget('2026-08-01'), unreadable]
  localStorage.setItem('daily-records', JSON.stringify(stored))
  const records = [sampleRecord('2026-08-01', 1), sampleRecord('2026-08-02', 2)]
  const backup = parseOk(serializeBackup({ ...createBackup(), records }))

  const preview = previewRestore(backup)
  expect(preview.newDates).toEqual([])
  expect(preview.conflicts.map((c) => [c.date, c.existing?.plank.actual_sec])).toEqual([['2026-08-01', 45], ['2026-08-02', undefined]])

  applyRestore(backup, { conflicts: {}, includeSettings: false })
  expect(JSON.parse(localStorage.getItem('daily-records') ?? '')).toEqual(stored)

  applyRestore(backup, { conflicts: { '2026-08-01': 'replace', '2026-08-02': 'replace' }, includeSettings: false })
  expect(loadAllRecords()).toEqual(records)
})

test('export names the dates of stored entries that cannot be read as records', () => {
  const valid = sampleRecord('2026-09-01', 1)
  localStorage.setItem('daily-records', JSON.stringify([
    valid,
    withoutPlankTarget('2026-08-02'),
    { date: '2026-08-01', note: 'no exercises' },
    null,
  ]))

  const { backup, skippedDates } = exportBackup()

  expect(skippedDates).toEqual([null, '2026-08-01', '2026-08-02'])
  expect(parseOk(serializeBackup(backup)).records).toEqual([valid])
})

test('restore keeps a copy of an unreadable stored list', () => {
  localStorage.setItem('daily-records', '{bad-json')
  const record = sampleRecord('2026-09-01', 1)
  const backup = parseOk(serializeBackup({ ...createBackup(), records: [record] }))

  applyRestore(backup, { conflicts: {}, includeSettings: false })

  expect(localStorage.getItem('daily-records-unreadable')).toBe('{bad-json')
  expect(loadAllRecords()).toEqual([record])
})

test('a stored record with a missing target is never identical to a backup whose target is 0', () => {
  const zeroTarget = sampleRecord('2026-08-01', 1)
  zeroTarget.plank.target_sec = 0
  const { target_sec: _missing, ...plank } = zeroTarget.plank
  localStorage.setItem('daily-records', JSON.stringify([{ ...zeroTarget, plank }]))
  const backup = parseOk(serializeBackup({ ...createBackup(), records: [zeroTarget] }))

  expect(previewRestore(backup).conflicts.map((c) => c.date)).toEqual(['2026-08-01'])
  applyRestore(backup, { conflicts: { '2026-08-01': 'replace' }, includeSettings: false })
  expect(loadAllRecords()).toEqual([zeroTarget])
})

test('replacing a date stored twice leaves only the backup record', () => {
  const [first, second, other] = [sampleRecord('2026-08-01', 1), sampleRecord('2026-08-01', 2), sampleRecord('2026-08-02', 3)]
  localStorage.setItem('daily-records', JSON.stringify([first, second, other]))
  const backup = parseOk(serializeBackup({ ...createBackup(), records: [first] }))

  expect(previewRestore(backup).conflicts.map((c) => c.existing)).toEqual([second])
  applyRestore(backup, { conflicts: {}, includeSettings: false })
  expect(loadAllRecords()).toEqual([first, second, other])
  applyRestore(backup, { conflicts: { '2026-08-01': 'replace' }, includeSettings: false })
  expect(loadAllRecords()).toEqual([first, other])
})

test('export reports duplicate stored dates and keeps the first readable workout for each day', () => {
  const first = sampleRecord('2026-08-01', 1)
  const second = sampleRecord(first.date, 2)
  const other = sampleRecord('2026-08-02', 3)
  const stored = JSON.stringify([first, other, second])
  localStorage.setItem('daily-records', stored)

  const { backup, skippedDates } = exportBackup()

  expect(parseOk(serializeBackup(backup)).records).toEqual([first, other])
  expect(skippedDates).toEqual([second.date])
  expect(localStorage.getItem('daily-records')).toBe(stored)
})

test('a replacement cannot erase a workout saved after the restore preview', () => {
  const date = '2026-09-01'
  saveRecord(sampleRecord(date, 1))
  const backup = { ...createBackup(), records: [sampleRecord(date, 2)] }
  expect(previewRestore(backup).conflicts[0]?.date).toBe(date)
  saveRecord(sampleRecord(date, 3))
  const before = snapshotStorage()
  const options = { conflicts: { [date]: 'replace' as const }, includeSettings: false }

  expect(() => applyRestore(backup, options)).toThrow()
  expect(snapshotStorage()).toEqual(before)

  previewRestore(backup)
  saveRecord(sampleRecord('2026-09-02', 4))
  applyRestore(backup, options)
  expect(loadAllRecords()).toEqual([...backup.records, sampleRecord('2026-09-02', 4)])
})

test('a restore cannot overwrite settings changed after the preview', () => {
  const backup = { ...createBackup(), settings: sampleSettings() }
  expect(previewRestore(backup).settingsChanged).toBe(true)
  saveSettings({ ...loadSettings(), countdownSec: 7 })
  const before = snapshotStorage()

  expect(() => applyRestore(backup, { conflicts: {}, includeSettings: true })).toThrow()
  expect(snapshotStorage()).toEqual(before)
})

test('a legacy squat goal paired with actual_reps survives opening and exporting the day', () => {
  const record = sampleRecord('2026-09-01', 1)
  const squat = { target_count: 20, actual_reps: 21, success: true }
  localStorage.setItem('daily-records', JSON.stringify([{ ...record, squat }]))

  const { backup, skippedDates } = exportBackup()
  expect(skippedDates).toEqual([])
  const expected = { ...record, squat: { target_reps: 20, actual_reps: 21, success: true } }
  expect(parseOk(serializeBackup(backup)).records).toEqual([expected])
  expect(loadAllRecords()).toEqual([expected])
})

test('a kept date that disappears after preview cannot turn into a new restore', () => {
  const date = '2026-09-01'
  saveRecord(sampleRecord(date, 1))
  const backup = { ...createBackup(), records: [sampleRecord(date, 2), sampleRecord('2026-09-02')] }
  expect(previewRestore(backup).conflicts[0]?.date).toBe(date)
  localStorage.removeItem('daily-records')
  const before = snapshotStorage()

  expect(() => applyRestore(backup, { conflicts: {}, includeSettings: false })).toThrow()
  expect(snapshotStorage()).toEqual(before)
})

test('a legacy backup with a zero curl goal does not restore a zero-rep success', () => {
  const record = sampleRecord('2026-09-01')
  record.dumbbell = { target_reps: 0, actual_reps: 0, success: true }
  record.dumbbell_completed = true
  saveRecord(record)
  const backup = parseOk(serializeBackup({ ...createBackup(), records: [record] }))

  expect(backup.records[0].dumbbell).toBeNull()
  expect(backup.records[0].dumbbell_completed).toBe(false)
  expect(previewRestore(backup).identicalDates).toEqual([record.date])
  expect(createBackup().records).toEqual(backup.records)
})

test('a zero curl goal with real reps keeps the count and checks the starting goal', () => {
  const record = sampleRecord('2026-09-01')
  record.dumbbell = { target_reps: 0, actual_reps: 4, success: true }
  saveRecord(record)
  const backup = parseOk(serializeBackup({ ...createBackup(), records: [record] }))
  expect(backup.records[0].dumbbell).toEqual({ target_reps: 10, actual_reps: 4, success: false })
  expect(createBackup().records).toEqual(backup.records)
})

test('a damaged squat goal cannot masquerade as a known goal in history or restore', () => {
  const record = sampleRecord('2026-09-01', 1)
  record.squat = { target_reps: 20, actual_reps: 7, success: false }
  const backup = { ...createBackup(), records: [record] }
  const damaged = { ...record, squat: { ...record.squat, target_reps: -5 } }
  localStorage.setItem('daily-records', JSON.stringify([damaged]))

  expect(previewRestore(backup).conflicts[0]?.date).toBe(record.date)
  expect(loadWorkoutHistoryRecords()[0].squat.target_reps).toBeLessThanOrEqual(0)
  expect(exportBackup().skippedDates).toEqual([record.date])
})

test.each([true, false])('a failed rollback protects the raw snapshot until recovery (existing records=%p)', (existing) => {
  const records = existing ? ' [ {"legacy":1} ] ' : null
  const settings = existing ? '{"countdownSec":7,"extra":true}' : null
  if (records !== null) localStorage.setItem('daily-records', records)
  if (settings !== null) localStorage.setItem('app-settings', settings)
  const backup = { ...createBackup(), records: [sampleRecord('2026-09-01')], settings: sampleSettings() }
  const options = { conflicts: {}, includeSettings: true }
  const { setItem, removeItem } = localStorage
  let settingsFailed = false
  localStorage.setItem = (key, value) => {
    if (key === 'app-settings') {
      settingsFailed = true
      throw new Error('settings failed')
    }
    if (key === 'daily-records' && settingsFailed) throw new Error('rollback failed')
    setItem(key, value)
  }
  localStorage.removeItem = (key) => {
    if (key === 'daily-records' && settingsFailed) throw new Error('rollback failed')
    removeItem(key)
  }

  expect(() => applyRestore(backup, options)).toThrow()
  expect(settingsFailed).toBe(true)
  const snapshot = localStorage.getItem(PRE_RESTORE_BACKUP_KEY)
  expect(JSON.parse(snapshot ?? 'null')).toMatchObject({ 'daily-records': records, 'app-settings': settings })
  expect(() => recoverPendingRestore()).toThrow()
  localStorage.setItem = setItem
  localStorage.removeItem = removeItem

  expect(() => loadAllRecords()).toThrow()
  expect(() => loadSettings()).toThrow()
  expect(() => saveRecord(sampleRecord('2026-09-02'))).toThrow()
  expect(saveSettings(sampleSettings())).toBe(false)
  expect(() => applyRestore(backup, options)).toThrow()
  expect(localStorage.getItem(PRE_RESTORE_BACKUP_KEY)).toBe(snapshot)

  recoverPendingRestore()
  expect(localStorage.getItem('daily-records')).toBe(records)
  expect(localStorage.getItem('app-settings')).toBe(settings)
  expect(loadAllRecords()).toEqual([])
  applyRestore(backup, options)
  recoverPendingRestore()
  expect(loadAllRecords()).toEqual(backup.records)
  expect(loadSettings()).toEqual(backup.settings)
})

test('recovery validates both raw values and the snapshot identity before writing', () => {
  const savedAt = '2026-09-01T00:00:00.000Z'
  localStorage.setItem('pending-restore', savedAt)
  localStorage.setItem('daily-records', '[]')
  localStorage.setItem('app-settings', '{}')
  for (const snapshot of [
    { saved_at: savedAt, 'daily-records': null },
    { saved_at: 'older', 'daily-records': null, 'app-settings': null },
  ]) {
    localStorage.setItem(PRE_RESTORE_BACKUP_KEY, JSON.stringify(snapshot))
    const before = snapshotStorage()
    expect(() => recoverPendingRestore()).toThrow()
    expect(snapshotStorage()).toEqual(before)
    expect(localStorage.getItem('pending-restore')).toBe(savedAt)
  }
})
