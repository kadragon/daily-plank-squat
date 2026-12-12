import { expect, test } from 'bun:test'
import { buildDailyRecord } from './build-daily-record'

const BASE_INPUT = {
  today: '2026-02-16',
  plank: { target_sec: 60, actual_sec: 60, success: true, cancelled: false, inactive_time_ratio: 0 },
  deadhang: { target_sec: 30, actual_sec: 30, success: true, cancelled: false, inactive_time_ratio: 0 },
  squatTargetReps: 20,
  squatCount: 20,
  squatSuccess: true,
  squatCompleted: true,
  pushupTargetReps: 15,
  pushupCount: 15,
  pushupSuccess: true,
  pushupCompleted: true,
  dumbbellTargetReps: 10,
  dumbbellCount: 10,
  dumbbellSuccess: true,
  dumbbellCompleted: true,
}

test('buildDailyRecord persists the given day_type', () => {
  expect(buildDailyRecord({ ...BASE_INPUT, dayType: 'training' }).draftRecord.day_type).toBe('training')
  expect(buildDailyRecord({ ...BASE_INPUT, dayType: 'recovery' }).draftRecord.day_type).toBe('recovery')
})

test('buildDailyRecord stores each timed exercise its own inactive ratio and the day max on top', () => {
  const { draftRecord, flagSuspicious } = buildDailyRecord({
    ...BASE_INPUT,
    plank: { ...BASE_INPUT.plank, inactive_time_ratio: 0.7 },
    dayType: 'training',
  })
  expect(draftRecord.plank.inactive_time_ratio).toBeCloseTo(0.7)
  expect(draftRecord.deadhang.inactive_time_ratio).toBe(0)
  expect(draftRecord.inactive_time_ratio).toBeCloseTo(0.7)
  expect(flagSuspicious).toBe(true)
})

test('buildDailyRecord stores whether each timed run was cancelled apart from its success', () => {
  const { draftRecord } = buildDailyRecord({
    ...BASE_INPUT,
    plank: { ...BASE_INPUT.plank, target_sec: 90, success: false },
    deadhang: { ...BASE_INPUT.deadhang, actual_sec: 20, success: false, cancelled: true },
    dayType: 'training',
  })
  expect(draftRecord.plank.cancelled).toBe(false)
  expect(draftRecord.deadhang.cancelled).toBe(true)
})
