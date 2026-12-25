import { useCallback, useRef, useState } from 'react'
import type { GoalAlerts } from '../models/goal-alerts'
import { isRepsTargetMet, sanitizeDoneReps } from '../models/reps-counter'
import type { RepsResult } from '../state/build-daily-record'
import type { RepsExerciseId } from '../storage/settings'

// Reps have no end signal other than 완료, so a set left alone this long counts as over.
export const REPS_SET_IDLE_MS = 5 * 60_000

export interface UseRepsExerciseOptions {
  exercise: RepsExerciseId
  initial: RepsResult
  goalAlerts: GoalAlerts
  requestPersist: (exercise: RepsExerciseId) => void
  /** Called in place of `requestPersist` when the set is finished, so it has to save as well. */
  onComplete: (exercise: RepsExerciseId) => void
}

export interface UseRepsExerciseReturn {
  count: number
  target: number
  success: boolean
  completed: boolean
  setTarget: (value: number) => void
  handleDoneRepsChange: (rawValue: string) => void
  handleComplete: () => void
  /** Tells whether a count is being typed; until it is applied it is not part of the set yet. */
  handleEditing: (editing: boolean) => void
  isSetInProgress: () => boolean
  /** Replaces the live values with the given ones. */
  restart: (from: RepsResult) => void
}

export function useRepsExercise({
  exercise,
  initial,
  goalAlerts,
  requestPersist,
  onComplete,
}: UseRepsExerciseOptions): UseRepsExerciseReturn {
  // Ahead of `count` within one tap, before the change is rendered.
  const countRef = useRef(initial.count)

  // Wall-clock time, because performance.now() may stand still while the device sleeps.
  const lastActivityAtRef = useRef<number | null>(null)

  const editingAtRef = useRef<number | null>(null)

  const handleEditing = useCallback((editing: boolean) => {
    editingAtRef.current = editing ? Date.now() : null
  }, [])

  const isSetInProgress = useCallback(
    () => [lastActivityAtRef.current, editingAtRef.current].some((at) => at !== null && Date.now() - at < REPS_SET_IDLE_MS),
    [],
  )

  const [count, setCount] = useState(initial.count)
  const [target, setTarget] = useState(initial.target)
  const [success, setSuccess] = useState(initial.success)
  const [completed, setCompleted] = useState(initial.completed)

  const handleDoneRepsChange = useCallback((rawValue: string) => {
    const nextCount = sanitizeDoneReps(Number(rawValue))
    countRef.current = nextCount
    lastActivityAtRef.current = Date.now()
    setCount(nextCount)
    setSuccess(isRepsTargetMet(nextCount, target))
    goalAlerts.onProgress(exercise, nextCount, target)
    requestPersist(exercise)
  }, [exercise, target, goalAlerts, requestPersist])

  const updateTarget = useCallback((value: number) => {
    setTarget(value)
    setSuccess(isRepsTargetMet(count, value))
    goalAlerts.onProgress(exercise, count, value)
  }, [exercise, count, goalAlerts])

  const handleComplete = useCallback(() => {
    // Read the ref, not `count`: a direct-entry draft committed in the same tap is not rendered yet.
    if (countRef.current === 0) countRef.current = target
    const finalCount = countRef.current
    lastActivityAtRef.current = null
    setCount(finalCount)
    goalAlerts.onProgress(exercise, finalCount, target)
    setSuccess(isRepsTargetMet(finalCount, target))
    setCompleted(true)
    onComplete(exercise)
  }, [exercise, target, goalAlerts, onComplete])

  const restart = useCallback((from: RepsResult) => {
    countRef.current = from.count
    // Another tab finished the set. Otherwise a set in progress goes on, with the values another tab stored.
    if (from.completed && !completed) lastActivityAtRef.current = null
    setCount(from.count)
    setTarget(from.target)
    setSuccess(from.success)
    setCompleted(from.completed)
  }, [completed])

  return {
    count,
    target,
    success,
    completed,
    setTarget: updateTarget,
    handleDoneRepsChange,
    handleComplete,
    handleEditing,
    isSetInProgress,
    restart,
  }
}
