import { BEGINNER_DAYS, computeDayType, computeLatestFatigueSnapshot, computeTomorrowPlan } from '../models/fatigue'
import { addDaysToDateKey } from '../utils/date-key'
import type { BaseTargets, DailyRecord, ExerciseRecord, FatigueParams, TomorrowPlan } from '../types'

const BASE_TARGETS: BaseTargets = {
  base_P: 60,
  base_S: 20,
  base_U: 15,
  base_D: 30,
  base_DB: 10,
}

const DEFAULT_PARAMS: FatigueParams = {
  age: 30,
  weight_kg: 70,
  gender: 'other',
}

export function planForDate(records: DailyRecord[], date: string): TomorrowPlan {
  return computeTomorrowPlan(records, DEFAULT_PARAMS, BASE_TARGETS, date)
}

export function summarizeDay(records: DailyRecord[], today: string) {
  const todayRecord = records.find((record) => record.date === today) ?? null
  const tomorrowPlan = planForDate(records, addDaysToDateKey(today, 1))
  return { records, todayRecord, tomorrowPlan, overloadWarning: todayRecord !== null && tomorrowPlan.overload_warning }
}

export type PersistReason = 'general' | 'settings-target' | 'squat-complete' | 'pushup-complete' | 'dumbbell-complete'
export type CompleteSaveFeedbackTarget = 'squat' | 'pushup' | 'dumbbell'
export type SaveFeedbackTone = 'info' | 'success' | 'error'

export function getCompleteSaveFeedbackTarget(reason: PersistReason): CompleteSaveFeedbackTarget | null {
  if (reason === 'squat-complete') return 'squat'
  if (reason === 'pushup-complete') return 'pushup'
  if (reason === 'dumbbell-complete') return 'dumbbell'
  return null
}

export interface RepsResult {
  count: number
  target: number
  success: boolean
  completed: boolean
}

export interface DaySlots {
  plank: Required<ExerciseRecord>
  deadhang: Required<ExerciseRecord>
  squat: RepsResult
  pushup: RepsResult
  dumbbell: RepsResult
}

interface BuildDailyRecordInput extends DaySlots {
  today: string
  records: DailyRecord[]
}

function repsRecord({ target, count, success }: RepsResult) {
  return { target_reps: target, actual_reps: count, success }
}

export function buildDailyRecord(input: BuildDailyRecordInput) {
  // A hold that ran past midnight is saved to its own day after the next day may already have a record.
  const history = input.records.filter((record) => record.date < input.today)
  const later = input.records.filter((record) => record.date > input.today)
  const inactiveTimeRatio = Math.max(input.plank.inactive_time_ratio, input.deadhang.inactive_time_ratio)
  const flagSuspicious = inactiveTimeRatio > 0.5

  const record: DailyRecord = {
    date: input.today,
    plank: input.plank,
    squat: repsRecord(input.squat),
    pushup: repsRecord(input.pushup),
    deadhang: input.deadhang,
    dumbbell: repsRecord(input.dumbbell),
    fatigue: 0,
    F_P: 0,
    F_S: 0,
    F_U: 0,
    F_D: 0,
    F_DB: 0,
    F_total_raw: 0,
    inactive_time_ratio: inactiveTimeRatio,
    flag_suspicious: flagSuspicious,
    squat_completed: input.squat.completed,
    pushup_completed: input.pushup.completed,
    dumbbell_completed: input.dumbbell.completed,
    day_type: computeDayType(history, input.today, history.length < BEGINNER_DAYS),
  }

  const snapshot = computeLatestFatigueSnapshot([...history, record], DEFAULT_PARAMS, BASE_TARGETS)
  record.fatigue = snapshot.fatigue
  record.F_P = snapshot.F_P
  record.F_S = snapshot.F_S
  record.F_U = snapshot.F_U
  record.F_D = snapshot.F_D
  record.F_DB = snapshot.F_DB
  record.F_total_raw = snapshot.F_total_raw
  return { record, records: [...history, record, ...later].toSorted((a, b) => a.date.localeCompare(b.date)) }
}
