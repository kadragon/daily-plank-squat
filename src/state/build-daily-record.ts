import type { DailyRecord, DayType, ExerciseRecord } from '../types'

export type PersistReason = 'general' | 'squat-complete' | 'pushup-complete' | 'dumbbell-complete'
export type CompleteSaveFeedbackTarget = 'squat' | 'pushup' | 'dumbbell'
export type SaveFeedbackTone = 'info' | 'success' | 'error'

export function getCompleteSaveFeedbackTarget(reason: PersistReason): CompleteSaveFeedbackTarget | null {
  if (reason === 'squat-complete') return 'squat'
  if (reason === 'pushup-complete') return 'pushup'
  if (reason === 'dumbbell-complete') return 'dumbbell'
  return null
}

export interface BuildDailyRecordInput {
  today: string
  plank: Required<ExerciseRecord>
  deadhang: Required<ExerciseRecord>
  squatTargetReps: number
  squatCount: number
  squatSuccess: boolean
  squatCompleted: boolean
  pushupTargetReps: number
  pushupCount: number
  pushupSuccess: boolean
  pushupCompleted: boolean
  dumbbellTargetReps: number
  dumbbellCount: number
  dumbbellSuccess: boolean
  dumbbellCompleted: boolean
  dayType: DayType
}

export interface BuildDailyRecordResult {
  draftRecord: DailyRecord
  inactiveTimeRatio: number
  flagSuspicious: boolean
}

export function buildDailyRecord(input: BuildDailyRecordInput): BuildDailyRecordResult {
  const inactiveTimeRatio = Math.max(input.plank.inactive_time_ratio, input.deadhang.inactive_time_ratio)
  const flagSuspicious = inactiveTimeRatio > 0.5

  const draftRecord: DailyRecord = {
    date: input.today,
    plank: input.plank,
    squat: {
      target_reps: input.squatTargetReps,
      actual_reps: input.squatCount,
      success: input.squatSuccess,
    },
    pushup: {
      target_reps: input.pushupTargetReps,
      actual_reps: input.pushupCount,
      success: input.pushupSuccess,
    },
    deadhang: input.deadhang,
    dumbbell: {
      target_reps: input.dumbbellTargetReps,
      actual_reps: input.dumbbellCount,
      success: input.dumbbellSuccess,
    },
    fatigue: 0,
    F_P: 0,
    F_S: 0,
    F_U: 0,
    F_D: 0,
    F_DB: 0,
    F_total_raw: 0,
    inactive_time_ratio: inactiveTimeRatio,
    flag_suspicious: flagSuspicious,
    squat_completed: input.squatCompleted,
    pushup_completed: input.pushupCompleted,
    dumbbell_completed: input.dumbbellCompleted,
    day_type: input.dayType,
  }

  return { draftRecord, inactiveTimeRatio, flagSuspicious }
}
