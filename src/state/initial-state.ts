import { planForDate, summarizeDay } from './build-daily-record'
import { loadAllRecords } from '../storage/daily-record'
import type { DailyRecord, ExerciseRecord, PlankState } from '../types'
import { getTodayDateKey } from '../utils/date-key'

export interface InitialAppState {
  summary: ReturnType<typeof summarizeDay>
  plankTargetSec: number
  squatTargetReps: number
  pushupTargetReps: number
  deadhangTargetSec: number
  plankActualSec: number
  plankSuccess: boolean
  deadhangActualSec: number
  deadhangSuccess: boolean
  squatActualReps: number
  squatSuccess: boolean
  pushupActualReps: number
  pushupSuccess: boolean
  dumbbellTargetReps: number
  dumbbellActualReps: number
  dumbbellSuccess: boolean
  fatigue: number
  plankInactiveTimeRatio: number
  deadhangInactiveTimeRatio: number
  today: string
  plankState: PlankState
  deadhangState: PlankState
  alreadyLoggedPlankToday: boolean
  alreadyLoggedDeadhangToday: boolean
  squatCompleted: boolean
  pushupCompleted: boolean
  dumbbellCompleted: boolean
}

export function computeSquatSuccess(actualReps: number, targetReps: number): boolean {
  return actualReps >= targetReps
}

function isPlankLogged(record: DailyRecord | null): boolean {
  if (!record) return false
  return record.plank.success || record.plank.actual_sec > 0
}

function isDeadhangLogged(record: DailyRecord | null): boolean {
  if (!record) return false
  return record.deadhang.success || record.deadhang.actual_sec > 0
}

// Whether the logged run reached its target; `success` alone may have been downgraded by a later target raise.
function reachedTarget(record: ExerciseRecord | undefined): boolean {
  // A record is also written for an exercise that was never started, with `cancelled: false`.
  if (!record || record.actual_sec === 0) return false
  return record.cancelled === undefined ? record.success : !record.cancelled
}

export function resolveTimedExerciseState(logged: boolean, success: boolean | undefined): PlankState {
  if (!logged) return 'IDLE'
  return success ? 'COMPLETED' : 'CANCELLED'
}

export function createInitialAppState(initialPlankState?: PlankState): InitialAppState {
  return createDayState(loadAllRecords(), getTodayDateKey(), initialPlankState)
}

/** What the app shows for `today` when it is opened, or when the date changes while it is open. */
export function createDayState(records: DailyRecord[], today: string, initialPlankState?: PlankState): InitialAppState {
  const summary = summarizeDay(records, today)
  const { todayRecord } = summary
  const historyBeforeToday = records.filter((record) => record.date < today)

  const todayTargets = todayRecord
    ? {
      plank_target_sec: todayRecord.plank.target_sec,
      squat_target_reps: todayRecord.squat.target_reps,
      pushup_target_reps: todayRecord.pushup.target_reps,
      deadhang_target_sec: todayRecord.deadhang.target_sec,
      dumbbell_target_reps: todayRecord.dumbbell?.target_reps ?? 0,
      fatigue: todayRecord.fatigue,
    }
    : planForDate(historyBeforeToday, today)

  const plankLoggedToday = isPlankLogged(todayRecord)
  const deadhangLoggedToday = isDeadhangLogged(todayRecord)

  return {
    summary,
    plankTargetSec: todayTargets.plank_target_sec,
    squatTargetReps: todayTargets.squat_target_reps,
    pushupTargetReps: todayTargets.pushup_target_reps,
    deadhangTargetSec: todayTargets.deadhang_target_sec,
    dumbbellTargetReps: todayTargets.dumbbell_target_reps,
    plankActualSec: todayRecord?.plank.actual_sec ?? 0,
    plankSuccess: reachedTarget(todayRecord?.plank),
    deadhangActualSec: todayRecord?.deadhang.actual_sec ?? 0,
    deadhangSuccess: reachedTarget(todayRecord?.deadhang),
    squatActualReps: todayRecord?.squat.actual_reps ?? 0,
    squatSuccess: todayRecord?.squat.success ?? false,
    pushupActualReps: todayRecord?.pushup.actual_reps ?? 0,
    pushupSuccess: todayRecord?.pushup.success ?? false,
    dumbbellActualReps: todayRecord?.dumbbell?.actual_reps ?? 0,
    dumbbellSuccess: todayRecord?.dumbbell?.success ?? false,
    fatigue: todayTargets.fatigue,
    plankInactiveTimeRatio: todayRecord?.plank.inactive_time_ratio ?? todayRecord?.inactive_time_ratio ?? 0,
    deadhangInactiveTimeRatio: todayRecord?.deadhang.inactive_time_ratio ?? todayRecord?.inactive_time_ratio ?? 0,
    today,
    plankState: initialPlankState ?? resolveTimedExerciseState(plankLoggedToday, reachedTarget(todayRecord?.plank)),
    deadhangState: resolveTimedExerciseState(deadhangLoggedToday, reachedTarget(todayRecord?.deadhang)),
    alreadyLoggedPlankToday: plankLoggedToday,
    alreadyLoggedDeadhangToday: deadhangLoggedToday,
    squatCompleted: todayRecord?.squat_completed ?? false,
    pushupCompleted: todayRecord?.pushup_completed ?? false,
    dumbbellCompleted: todayRecord?.dumbbell_completed ?? false,
  }
}
