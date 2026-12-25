import { useCallback, useRef, useState } from 'react'
import type { GoalAlerts } from '../models/goal-alerts'
import { isRepsTargetMet, sanitizeDoneReps } from '../models/reps-counter'
import type { PersistReason, RepsResult } from '../state/build-daily-record'
import type { ExerciseId } from '../storage/settings'

// Reps have no end signal other than 완료, so a set left alone this long counts as over.
export const REPS_SET_IDLE_MS = 5 * 60_000

export interface UseRepsExerciseOptions {
  exercise: ExerciseId
  initialCount: number
  initialTarget: number
  initialSuccess: boolean
  initialCompleted: boolean
  goalAlerts: GoalAlerts
  persistReason: PersistReason
  requestPersist: (reason?: PersistReason) => void
  onComplete: (finalCount: number, target: number) => void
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
  /** Discards the live values and starts over from the given ones, as if the app had just opened. */
  restart: (from: RepsResult) => void
}

export function useRepsExercise({
  exercise,
  initialCount,
  initialTarget,
  initialSuccess,
  initialCompleted,
  goalAlerts,
  persistReason,
  requestPersist,
  onComplete,
}: UseRepsExerciseOptions): UseRepsExerciseReturn {
  // Ahead of `count` within one tap, before the change is rendered.
  const countRef = useRef(initialCount)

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

  const [count, setCount] = useState(initialCount)
  const [target, setTarget] = useState(initialTarget)
  const [success, setSuccess] = useState(initialSuccess)
  const [completed, setCompleted] = useState(initialCompleted)

  const handleDoneRepsChange = useCallback((rawValue: string) => {
    const nextCount = sanitizeDoneReps(Number(rawValue))
    countRef.current = nextCount
    lastActivityAtRef.current = Date.now()
    setCount(nextCount)
    setSuccess(isRepsTargetMet(nextCount, target))
    goalAlerts.onProgress(exercise, nextCount, target)
    requestPersist()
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
    onComplete(finalCount, target)
    requestPersist(persistReason)
  }, [exercise, target, goalAlerts, persistReason, requestPersist, onComplete])

  const restart = useCallback((from: RepsResult) => {
    countRef.current = from.count
    lastActivityAtRef.current = null
    editingAtRef.current = null
    setCount(from.count)
    setTarget(from.target)
    setSuccess(from.success)
    setCompleted(from.completed)
  }, [])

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
