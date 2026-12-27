import { isTimedExercise, type ExerciseId } from '../storage/settings'
import type { BaseTargets, DailyRecord } from '../types'

export const BASE_TARGETS: BaseTargets = {
  plank: 60,
  squat: 20,
  pushup: 15,
  deadhang: 30,
  dumbbell: 10,
}

/** What a day's record holds for one exercise: seconds for a timed one, repetitions for the others. */
export interface ExerciseResult {
  actual: number
  target: number
  success: boolean
}

/** Null when the record was saved before dumbbell curls existed; every other exercise always has a result. */
export function exerciseResult(record: DailyRecord, id: Exclude<ExerciseId, 'dumbbell'>): ExerciseResult
export function exerciseResult(record: DailyRecord, id: ExerciseId): ExerciseResult | null
export function exerciseResult(record: DailyRecord, id: ExerciseId): ExerciseResult | null {
  if (isTimedExercise(id)) {
    const { actual_sec, target_sec, success } = record[id]
    return { actual: actual_sec, target: target_sec, success }
  }
  const reps = record[id]
  return reps && { actual: reps.actual_reps, target: reps.target_reps, success: reps.success }
}

export function actualOf(record: DailyRecord, id: ExerciseId): number {
  return exerciseResult(record, id)?.actual ?? 0
}

export function perExercise<T>(read: (id: ExerciseId) => T): Record<ExerciseId, T> {
  return {
    plank: read('plank'),
    squat: read('squat'),
    pushup: read('pushup'),
    deadhang: read('deadhang'),
    dumbbell: read('dumbbell'),
  }
}
