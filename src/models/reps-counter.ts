import { BASE_TARGETS } from './exercise-result'
import type { DumbbellRecord } from '../types'

export function sanitizeDoneReps(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.floor(value))
}

export function isRepsTargetMet(actualReps: number, targetReps: number): boolean {
  return actualReps >= targetReps
}

// Older clients saved a missing curl exercise with a zero goal when another exercise changed.
export function normalizeDumbbellGoal(record: DumbbellRecord): DumbbellRecord | null {
  if (record.target_reps !== 0) return record
  if (record.actual_reps === 0) return null
  return {
    ...record,
    target_reps: BASE_TARGETS.dumbbell,
    success: isRepsTargetMet(record.actual_reps, BASE_TARGETS.dumbbell),
  }
}
