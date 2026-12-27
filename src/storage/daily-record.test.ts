import { beforeEach, expect, test } from 'bun:test'
import { buildDailyStatsSeries, computeWorkoutTotals } from '../models/stats'
import { buildDailyRecord } from '../state/build-daily-record'
import { createDayState } from '../state/day-state'
import { loadAllRecords, loadHistory, loadTodayRecord, loadWorkoutHistoryRecords, saveRecord } from './daily-record'
import type { DailyRecord } from '../types'
import { getTodayDateKey } from '../utils/date-key'

const STORAGE_KEY = 'daily-records'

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

function sampleRecord(date: string): DailyRecord {
  return {
    date,
    plank: { target_sec: 60, actual_sec: 60, success: true },
    squat: { target_reps: 20, actual_reps: 20, success: true },
    pushup: { target_reps: 15, actual_reps: 15, success: true },
    deadhang: { target_sec: 30, actual_sec: 30, success: true },
    dumbbell: { target_reps: 10, actual_reps: 10, success: true },
    fatigue: 0.4,
    F_P: 0.3,
    F_S: 0.2,
    F_U: 0.1,
    F_D: 0.05,
    F_DB: 0.05,
    F_total_raw: 0.5,
    inactive_time_ratio: 0,
    flag_suspicious: false,
    squat_completed: false,
    pushup_completed: false,
    dumbbell_completed: false,
  }
}

beforeEach(() => {
  ;(globalThis as { localStorage: Storage }).localStorage = createMemoryStorage()
})

test('saves record to localStorage as JSON', () => {
  saveRecord(sampleRecord('2026-02-18'))

  expect(localStorage.getItem(STORAGE_KEY)).toBe(
    JSON.stringify([sampleRecord('2026-02-18')]),
  )
})

test("loads today's record, null if absent", () => {
  expect(loadTodayRecord()).toBeNull()

  const today = getTodayDateKey()
  const record = sampleRecord(today)
  saveRecord(record)

  expect(loadTodayRecord()).toEqual(record)
})

test('loadTodayRecord uses local YYYY-MM-DD key instead of UTC ISO date', () => {
  const originalGetFullYear = Date.prototype.getFullYear
  const originalGetMonth = Date.prototype.getMonth
  const originalGetDate = Date.prototype.getDate
  const originalToISOString = Date.prototype.toISOString

  Date.prototype.getFullYear = () => 2026
  Date.prototype.getMonth = () => 1
  Date.prototype.getDate = () => 21
  Date.prototype.toISOString = () => '1999-01-01T00:00:00.000Z'

  try {
    const localToday = '2026-02-21'
    const record = sampleRecord(localToday)
    saveRecord(record)

    expect(loadTodayRecord()).toEqual(record)
  } finally {
    Date.prototype.getFullYear = originalGetFullYear
    Date.prototype.getMonth = originalGetMonth
    Date.prototype.getDate = originalGetDate
    Date.prototype.toISOString = originalToISOString
  }
})

test('loads history for last N days', () => {
  saveRecord(sampleRecord('2026-02-16'))
  saveRecord(sampleRecord('2026-02-17'))
  saveRecord(sampleRecord('2026-02-18'))

  expect(loadHistory(2)).toEqual([
    sampleRecord('2026-02-18'),
    sampleRecord('2026-02-17'),
  ])
})

test('record matches PRD schema (date, plank, squat, fatigue, F_P, F_S)', () => {
  const today = getTodayDateKey()

  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify([
      {
        date: today,
        plank: { target_sec: 60, actual_sec: 60, success: true },
        squat: { target_reps: 20, actual_reps: 20, success: true },
        fatigue: 0.4,
        F_P: 0.3,
      },
    ]),
  )

  expect(loadTodayRecord()).toBeNull()
  expect(loadHistory(1)).toEqual([])
})

test('overwrites existing record for same date', () => {
  const date = '2026-02-18'
  const first = sampleRecord(date)
  const second: DailyRecord = {
    ...sampleRecord(date),
    plank: { target_sec: 60, actual_sec: 45, success: false },
    fatigue: 0.8,
  }

  saveRecord(first)
  saveRecord(second)

  expect(loadHistory(10)).toEqual([second])
})

test('malformed JSON in storage does not crash read or write paths', () => {
  localStorage.setItem(STORAGE_KEY, '{bad-json')

  expect(loadHistory(5)).toEqual([])
  expect(loadTodayRecord()).toBeNull()

  const record = sampleRecord('2026-02-18')
  saveRecord(record)
  expect(loadHistory(1)).toEqual([record])
})

test('legacy squat schema is upgraded to target_reps/actual_reps', () => {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify([
      {
        ...sampleRecord('2026-02-18'),
        squat: {
          target_count: 20,
          actual_count: 18,
          success: false,
        },
      },
    ]),
  )

  const loaded = loadAllRecords()
  expect(loaded).toHaveLength(1)
  expect(loaded[0]?.squat).toEqual({
    target_reps: 20,
    actual_reps: 18,
    success: false,
  })
})

test('Records without pushup/deadhang/F_U/F_D fields load with neutral defaults', () => {
  const today = getTodayDateKey()
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify([
      {
        date: today,
        plank: { target_sec: 60, actual_sec: 60, success: true },
        squat: { target_reps: 20, actual_reps: 20, success: true },
        fatigue: 0.4,
        F_P: 0.3,
        F_S: 0.2,
        F_total_raw: 0.5,
      },
    ]),
  )

  const record = loadTodayRecord()
  expect(record?.pushup).toEqual({ target_reps: 15, actual_reps: 15, success: true })
  expect(record?.F_U).toBe(0)
  expect(record?.deadhang).toEqual({ target_sec: 30, actual_sec: 30, success: true })
  expect(record?.F_D).toBe(0)
})

test('Records with valid pushup field parse correctly', () => {
  const today = getTodayDateKey()
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify([
      {
        date: today,
        plank: { target_sec: 60, actual_sec: 60, success: true },
        squat: { target_reps: 20, actual_reps: 20, success: true },
        pushup: { target_reps: 15, actual_reps: 12, success: false },
        fatigue: 0.4,
        F_P: 0.3,
        F_S: 0.2,
        F_U: 0.15,
        F_total_raw: 0.5,
      },
    ]),
  )

  const record = loadTodayRecord()
  expect(record?.pushup).toEqual({ target_reps: 15, actual_reps: 12, success: false })
  expect(record?.F_U).toBe(0.15)
})

test('asDailyRecord parses valid deadhang ExerciseRecord', () => {
  const today = getTodayDateKey()
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify([
      {
        date: today,
        plank: { target_sec: 60, actual_sec: 60, success: true },
        squat: { target_reps: 20, actual_reps: 20, success: true },
        deadhang: { target_sec: 30, actual_sec: 25, success: false },
        fatigue: 0.4,
        F_P: 0.3,
        F_S: 0.2,
        F_total_raw: 0.5,
      },
    ]),
  )

  const record = loadTodayRecord()
  expect(record?.deadhang).toEqual({ target_sec: 30, actual_sec: 25, success: false })
})

test('Records without squat_completed/pushup_completed fields default to false', () => {
  const today = getTodayDateKey()
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify([
      {
        date: today,
        plank: { target_sec: 60, actual_sec: 60, success: true },
        squat: { target_reps: 20, actual_reps: 12, success: false },
        pushup: { target_reps: 15, actual_reps: 10, success: false },
        deadhang: { target_sec: 30, actual_sec: 30, success: true },
        fatigue: 0.4,
        F_P: 0.3,
        F_S: 0.2,
        F_U: 0.1,
        F_D: 0.05,
        F_total_raw: 0.5,
      },
    ]),
  )

  const record = loadTodayRecord()
  expect(record?.squat_completed).toBe(false)
  expect(record?.pushup_completed).toBe(false)
})

test('Legacy records with rpe fields are loaded ignoring rpe', () => {
  const today = getTodayDateKey()
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify([
      {
        date: today,
        plank: { target_sec: 60, actual_sec: 50, success: false, rpe: 7 },
        squat: { target_reps: 20, actual_reps: 16, success: false, rpe: 8 },
        pushup: { target_reps: 15, actual_reps: 12, success: false, rpe: 6 },
        deadhang: { target_sec: 30, actual_sec: 25, success: false, rpe: 9 },
        rpe_unlock: { plank: true, squat: true, pushup: true, deadhang: true },
        fatigue: 0.4,
        F_P: 0.3,
        F_S: 0.2,
        F_U: 0.15,
        F_D: 0.1,
        F_total_raw: 0.5,
      },
    ]),
  )

  const record = loadTodayRecord()
  expect(record).not.toBeNull()
  // rpe fields should not be present on the parsed record
  expect('rpe' in (record?.plank ?? {})).toBe(false)
  expect('rpe' in (record?.squat ?? {})).toBe(false)
  expect('rpe_unlock' in (record ?? {})).toBe(false)
})

test('per-exercise inactive ratios and cancelled flags round-trip and legacy records load without them', () => {
  const today = getTodayDateKey()
  saveRecord({
    ...sampleRecord(today),
    plank: { target_sec: 60, actual_sec: 60, success: true, inactive_time_ratio: 0.7, cancelled: false },
    deadhang: { target_sec: 30, actual_sec: 30, success: true, inactive_time_ratio: 0 },
  })
  expect(loadTodayRecord()?.plank.inactive_time_ratio).toBe(0.7)
  expect(loadTodayRecord()?.plank.cancelled).toBe(false)
  expect(loadTodayRecord()?.deadhang.inactive_time_ratio).toBe(0)

  saveRecord(sampleRecord(today))
  expect(loadTodayRecord()?.plank).toEqual({ target_sec: 60, actual_sec: 60, success: true })
})

test('a stored 0-second timed success loads as unsuccessful', () => {
  const today = getTodayDateKey()
  saveRecord({
    ...sampleRecord(today),
    plank: { target_sec: 60, actual_sec: 0, success: true, cancelled: false },
    deadhang: { target_sec: 30, actual_sec: 0, success: true, cancelled: false },
  })

  expect(loadTodayRecord()?.plank.success).toBe(false)
  expect(loadTodayRecord()?.deadhang.success).toBe(false)
})

test('saveRecord keeps every other stored entry as it was, including ones the strict reader rejects', () => {
  const missingTarget = { ...sampleRecord('2026-02-10'), plank: { actual_sec: 45, success: true }, extra: 'kept' }
  const unreadable = { date: '2026-02-11', note: 'no exercises' }
  const readable = { ...sampleRecord('2026-02-12'), extra: 'kept' }
  localStorage.setItem('daily-records', JSON.stringify([missingTarget, unreadable, null, readable]))

  saveRecord(sampleRecord('2026-02-18'))
  const updated = { ...sampleRecord('2026-02-18'), fatigue: 0.9 }
  saveRecord(updated)

  expect(JSON.parse(localStorage.getItem('daily-records') ?? '')).toEqual([missingTarget, unreadable, null, readable, updated])
})

test.each(['{bad-json', '{"date":"2026-02-17"}'])('saveRecord keeps a copy of an unreadable stored value (%s)', (unreadable) => {
  localStorage.setItem(STORAGE_KEY, unreadable)

  saveRecord(sampleRecord('2026-02-18'))

  expect(localStorage.getItem('daily-records-unreadable')).toBe(unreadable)
  expect(loadAllRecords()).toEqual([sampleRecord('2026-02-18')])
})

test('a second unreadable value does not replace the first copy, and the same value is copied once', () => {
  for (const unreadable of ['{first', '{second', '{second']) {
    localStorage.setItem(STORAGE_KEY, unreadable)
    saveRecord(sampleRecord('2026-02-18'))
  }

  expect(localStorage.getItem('daily-records-unreadable')).toBe('{first')
  expect(localStorage.getItem('daily-records-unreadable-2')).toBe('{second')
  expect(localStorage.length).toBe(3)
})

test('saveRecord fails and leaves an unreadable value in place when it cannot be copied', () => {
  localStorage.setItem(STORAGE_KEY, '{bad-json')
  const storage = localStorage
  const realSetItem = storage.setItem.bind(storage)
  storage.setItem = (key: string, value: string) => {
    if (key !== STORAGE_KEY) throw new Error('QuotaExceededError')
    realSetItem(key, value)
  }

  expect(() => saveRecord(sampleRecord('2026-02-18'))).toThrow()
  expect(localStorage.getItem(STORAGE_KEY)).toBe('{bad-json')
})

test('a malformed stored date cannot make the next workout unreadable on reload', () => {
  const malformed = sampleRecord('2026-02')
  const today = '2026-02-18'
  localStorage.setItem(STORAGE_KEY, JSON.stringify([malformed]))
  const records = loadAllRecords()
  const slots = createDayState(records, today).slots
  slots.squat.count = 5
  saveRecord(buildDailyRecord({ today, records, ...slots }).record)

  expect(loadAllRecords().find((record) => record.date === today)?.squat.actual_reps).toBe(5)
  expect(loadWorkoutHistoryRecords().map((record) => record.date)).toEqual([today])
  expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')[0]).toEqual(malformed)
})

test('saving a date with an incomplete workout preserves its original data before replacement', () => {
  const date = '2026-02-18'
  const raw = JSON.stringify([{ ...sampleRecord(date), plank: { actual_sec: 45, success: true } }])
  localStorage.setItem(STORAGE_KEY, raw)
  const records = loadAllRecords()
  const slots = createDayState(records, date).slots
  slots.squat.count = 5
  saveRecord(buildDailyRecord({ today: date, records, ...slots }).record)

  expect(localStorage.getItem('daily-records-unreadable')).toBe(raw)
  expect(loadAllRecords()[0]?.squat.actual_reps).toBe(5)
})

test('saving updates the readable record the app opened even when an unreadable copy comes first', () => {
  const record = sampleRecord('2026-02-18')
  const unreadable = { date: record.date, note: 'keep' }
  localStorage.setItem(STORAGE_KEY, JSON.stringify([unreadable, record]))
  const updated = { ...record, fatigue: 0.9 }

  saveRecord(updated)

  expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '')).toEqual([unreadable, updated])
})

test('history totals and charts use the first readable workout for each date', () => {
  const first = sampleRecord('2026-02-18')
  const second = { ...first, squat: { ...first.squat, actual_reps: 40 } }
  const stored = JSON.stringify([first, second])
  localStorage.setItem(STORAGE_KEY, stored)

  const history = loadWorkoutHistoryRecords()
  expect(computeWorkoutTotals(history).squat).toBe(20)
  expect(buildDailyStatsSeries(history, 'all', first.date)[0]?.actuals?.squat).toBe(20)
  expect(localStorage.getItem(STORAGE_KEY)).toBe(stored)
})

test('history prefers the workout opened for editing over an earlier copy missing its goal', () => {
  const record = sampleRecord('2026-02-18')
  const partial = { ...record, plank: { actual_sec: 45, success: true } }
  localStorage.setItem(STORAGE_KEY, JSON.stringify([partial, record]))

  expect(loadWorkoutHistoryRecords()).toEqual([record])
})

test('a mixed legacy squat with a negative goal cannot corrupt a new workout', () => {
  const damaged = { ...sampleRecord('2026-02-17'), squat: { target_count: -20, actual_reps: 8, success: false } }
  localStorage.setItem(STORAGE_KEY, JSON.stringify([damaged]))
  const today = '2026-02-18'
  const records = loadAllRecords()
  const slots = createDayState(records, today).slots
  slots.pushup.count = 5
  saveRecord(buildDailyRecord({ today, records, ...slots }).record)

  expect(loadAllRecords().find(({ date }) => date === today)?.pushup.actual_reps).toBe(5)
  expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')[0]).toEqual(damaged)
  expect(loadWorkoutHistoryRecords().find(({ date }) => date === damaged.date)?.squat.actual_reps).toBe(8)
})

test('one damaged goal leaves same-day actuals intact after another exercise is saved', () => {
  const today = '2026-02-18'
  const record = sampleRecord(today)
  record.pushup.target_reps = -5
  localStorage.setItem(STORAGE_KEY, JSON.stringify([record]))
  const records = loadAllRecords()
  const slots = createDayState(records, today).slots
  slots.squat.count++
  saveRecord(buildDailyRecord({ today, records, ...slots }).record)

  const [saved] = loadAllRecords()
  expect(saved.plank.actual_sec).toBe(60)
  expect(saved.pushup.actual_reps).toBe(15)
  expect(saved.squat.actual_reps).toBe(21)
})
