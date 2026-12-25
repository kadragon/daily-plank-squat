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
  const targets = record
    ? {
      plank_target_sec: record.plank.target_sec,
      squat_target_reps: record.squat.target_reps,
      pushup_target_reps: record.pushup.target_reps,
      deadhang_target_sec: record.deadhang.target_sec,
      dumbbell_target_reps: record.dumbbell?.target_reps ?? 0,
      fatigue: record.fatigue,
    }
    : planForDate(records.filter(({ date }) => date < today), today)

  const timed = (id: 'plank' | 'deadhang', target: number) => timedSlot(
    target,
    record?.[id].actual_sec ?? 0,
    reachedTarget(record?.[id]),
    record?.[id].inactive_time_ratio ?? record?.inactive_time_ratio ?? 0,
  )
  const reps = (id: 'squat' | 'pushup' | 'dumbbell', target: number) => ({
    target,
    count: record?.[id]?.actual_reps ?? 0,
    success: record?.[id]?.success ?? false,
    completed: record?.[`${id}_completed`] ?? false,
  })

  return {
    slots: {
      plank: timed('plank', targets.plank_target_sec),
      squat: reps('squat', targets.squat_target_reps),
      pushup: reps('pushup', targets.pushup_target_reps),
      deadhang: timed('deadhang', targets.deadhang_target_sec),
      dumbbell: reps('dumbbell', targets.dumbbell_target_reps),
    },
    fatigue: targets.fatigue,
  }
}
