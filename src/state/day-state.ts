import { exerciseResult, perExercise } from '../models/exercise-result'
import type { RepsExerciseId, TimedExerciseId } from '../storage/settings'
import { planForDate, type DaySlots } from './build-daily-record'
import type { DailyRecord, ExerciseRecord } from '../types'

export interface DayState {
  slots: DaySlots
  /** Of the day's record, or as planned while there is none. */
  fatigue: number
}

// Whether the logged run reached its target; `success` alone may have been downgraded by a later target raise.
function reachedTarget(record: ExerciseRecord | undefined): boolean {
  // A record is also written for an exercise that was never started, with `cancelled: false`.
  if (!record || record.actual_sec === 0) return false
  return record.cancelled === undefined ? record.success : !record.cancelled
}

export function timedSlot(target: number, actual: number, reached: boolean, inactiveTimeRatio: number): Required<ExerciseRecord> {
  return {
    target_sec: target,
    actual_sec: actual,
    success: reached && actual >= target,
    inactive_time_ratio: inactiveTimeRatio,
    cancelled: actual > 0 && !reached,
  }
}

/** What the app shows for `today` when it is opened, or when the date changes while it is open. */
export function createDayState(records: DailyRecord[], today: string): DayState {
  const record = records.find(({ date }) => date === today)
  const { exercises, fatigue } = record
    ? { exercises: perExercise((id) => ({ target: exerciseResult(record, id)?.target ?? 0 })), fatigue: record.fatigue }
    : planForDate(records.filter(({ date }) => date < today), today)

  const timed = (id: TimedExerciseId) => timedSlot(
    exercises[id].target,
    record?.[id].actual_sec ?? 0,
    reachedTarget(record?.[id]),
    record?.[id].inactive_time_ratio ?? record?.inactive_time_ratio ?? 0,
  )
  const reps = (id: RepsExerciseId) => ({
    target: exercises[id].target,
    count: record?.[id]?.actual_reps ?? 0,
    success: record?.[id]?.success ?? false,
    completed: record?.[`${id}_completed`] ?? false,
  })

  return {
    slots: {
      plank: timed('plank'),
      squat: reps('squat'),
      pushup: reps('pushup'),
      deadhang: timed('deadhang'),
      dumbbell: reps('dumbbell'),
    },
    fatigue,
  }
}
