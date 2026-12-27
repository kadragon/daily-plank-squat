import { expect, test } from 'bun:test'
import { buildDailyRecord, planForDate } from './build-daily-record'

const BASE_INPUT = {
  today: '2026-02-16',
  plank: { target_sec: 60, actual_sec: 60, success: true, cancelled: false, inactive_time_ratio: 0 },
  deadhang: { target_sec: 30, actual_sec: 30, success: true, cancelled: false, inactive_time_ratio: 0 },
  squat: { target: 20, count: 20, success: true, completed: true },
  pushup: { target: 15, count: 15, success: true, completed: true },
  dumbbell: { target: 10, count: 10, success: true, completed: true },
  records: [],
}

test('buildDailyRecord schedules recovery after four beginner training days', () => {
  const { record } = buildDailyRecord(BASE_INPUT)
  expect(record.day_type).toBe('training')
  const records = [12, 13, 14, 15].map((day) => ({ ...record, date: `2026-02-${day}` }))
  expect(buildDailyRecord({ ...BASE_INPUT, records }).record.day_type).toBe('recovery')
})

test('replacing today avoids double-counting fatigue and keeps history ordered without mutating the input', () => {
  const { record } = buildDailyRecord(BASE_INPUT)
  const yesterday = { ...record, date: '2026-02-15' }
  const previous = { ...record, squat: { ...record.squat, actual_reps: 2 } }
  const records = [previous, yesterday]
  const original = structuredClone(records)
  const updated = buildDailyRecord({ ...BASE_INPUT, records })
  expect(updated.records).toEqual([yesterday, updated.record])
  expect(updated.record).toEqual(buildDailyRecord({ ...BASE_INPUT, records: [yesterday] }).record)
  expect(updated.record.F_S).toBeGreaterThan(record.F_S)
  expect(records).toEqual(original)
})

test('buildDailyRecord stores each timed exercise its own inactive ratio and the day max on top', () => {
  const { record } = buildDailyRecord({
    ...BASE_INPUT,
    plank: { ...BASE_INPUT.plank, inactive_time_ratio: 0.7 },
  })
  expect(record.plank.inactive_time_ratio).toBeCloseTo(0.7)
  expect(record.deadhang.inactive_time_ratio).toBe(0)
  expect(record.inactive_time_ratio).toBeCloseTo(0.7)
  expect(record.flag_suspicious).toBe(true)
})

test('buildDailyRecord stores whether each timed run was cancelled apart from its success', () => {
  const { record } = buildDailyRecord({
    ...BASE_INPUT,
    plank: { ...BASE_INPUT.plank, target_sec: 90, success: false },
    deadhang: { ...BASE_INPUT.deadhang, actual_sec: 20, success: false, cancelled: true },
  })
  expect(record.plank.cancelled).toBe(false)
  expect(record.deadhang.cancelled).toBe(true)
})

test('a duplicate date cannot turn three training days into four or add extra fatigue', () => {
  const { record } = buildDailyRecord(BASE_INPUT)
  const days = [13, 14, 15].map((day) => ({ ...record, date: `2026-02-${day}` }))
  const records = [...days, { ...days[2], squat: { target_reps: 40, actual_reps: 40, success: true } }]

  expect(planForDate(records, BASE_INPUT.today)).toEqual(planForDate(days, BASE_INPUT.today))
  expect(buildDailyRecord({ ...BASE_INPUT, records }).record).toEqual(buildDailyRecord({ ...BASE_INPUT, records: days }).record)
})
