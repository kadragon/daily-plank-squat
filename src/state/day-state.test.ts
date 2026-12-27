import { beforeEach, expect, test } from 'bun:test'
import { createDayState } from './day-state'
import { loadAllRecords } from '../storage/daily-record'
import type { DailyRecord } from '../types'
import { addDaysToDateKey, getTodayDateKey } from '../utils/date-key'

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

function seedToday(overrides: Partial<DailyRecord>) {
  const record: DailyRecord = {
    date: getTodayDateKey(),
    plank: { target_sec: 60, actual_sec: 60, success: true },
    squat: { target_reps: 20, actual_reps: 0, success: false },
    pushup: { target_reps: 15, actual_reps: 0, success: false },
    deadhang: { target_sec: 30, actual_sec: 30, success: true },
    dumbbell: null,
    fatigue: 0.2,
    F_P: 0,
    F_S: 0,
    F_U: 0,
    F_D: 0,
    F_DB: 0,
    F_total_raw: 0,
    inactive_time_ratio: 0.7,
    flag_suspicious: true,
    squat_completed: false,
    pushup_completed: false,
    dumbbell_completed: false,
    ...overrides,
  }
  localStorage.setItem('daily-records', JSON.stringify([record]))
}

beforeEach(() => {
  ;(globalThis as { localStorage: Storage }).localStorage = createMemoryStorage()
})

test('each timed exercise restores its own inactive ratio', () => {
  seedToday({
    plank: { target_sec: 60, actual_sec: 60, success: true, inactive_time_ratio: 0.7 },
    deadhang: { target_sec: 30, actual_sec: 30, success: true, inactive_time_ratio: 0 },
  })

  const { slots } = createDayState(loadAllRecords(), getTodayDateKey())
  expect(slots.plank.inactive_time_ratio).toBe(0.7)
  expect(slots.deadhang.inactive_time_ratio).toBe(0)
})

test('a legacy record without per-exercise ratios falls back to the day ratio', () => {
  seedToday({})

  const { slots } = createDayState(loadAllRecords(), getTodayDateKey())
  expect(slots.plank.inactive_time_ratio).toBe(0.7)
  expect(slots.deadhang.inactive_time_ratio).toBe(0.7)
})

test('a completed run downgraded by a raised target restores as not cancelled', () => {
  seedToday({ plank: { target_sec: 90, actual_sec: 60, success: false, cancelled: false } })

  const { slots } = createDayState(loadAllRecords(), getTodayDateKey())
  expect(slots.plank).toMatchObject({ target_sec: 90, success: false, cancelled: false })
})

test('a cancelled run restores as cancelled, and legacy records fall back to success', () => {
  seedToday({
    plank: { target_sec: 60, actual_sec: 50, success: false, cancelled: true },
    deadhang: { target_sec: 30, actual_sec: 20, success: false },
  })

  const { slots } = createDayState(loadAllRecords(), getTodayDateKey())
  expect(slots.plank).toMatchObject({ success: false, cancelled: true })
  expect(slots.deadhang).toMatchObject({ success: false, cancelled: true })
})

test('a day restored without dumbbell curls opens with a usable first target', () => {
  seedToday({ dumbbell: null })
  const today = getTodayDateKey()
  const { slots } = createDayState(loadAllRecords(), today)
  expect(slots.dumbbell).toEqual(createDayState([], today).slots.dumbbell)
})

test('a zero dumbbell goal written by an older client cannot carry into today or tomorrow', () => {
  const today = getTodayDateKey()
  seedToday({ dumbbell: { target_reps: 0, actual_reps: 0, success: false } })
  const records = loadAllRecords()
  const start = createDayState([], today).slots.dumbbell
  expect(createDayState(records, today).slots.dumbbell).toEqual(start)
  expect(createDayState(records, addDaysToDateKey(today, 1)).slots.dumbbell).toEqual(start)
})

test('three empty legacy curl slots add neither fatigue nor a failure streak', () => {
  seedToday({ dumbbell: { target_reps: 0, actual_reps: 0, success: false } })
  const [record] = loadAllRecords()
  const days = ['2026-09-01', '2026-09-02', '2026-09-03'].map((date) => ({ ...record, date }))
  const missing = days.map((day) => ({ ...day, dumbbell: null }))
  expect(createDayState(days, '2026-09-04')).toEqual(createDayState(missing, '2026-09-04'))
})
