import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createVisibilityTracker, getInactiveTimeRatio, onVisibilityChange, type VisibilityTracker } from './use-visibility'
import type { GoalAlerts } from '../models/goal-alerts'
import { createPlankTimer, type PlankTimer as DomainPlankTimer } from '../models/plank-timer'
import { resolveTimedExerciseState } from '../state/initial-state'
import type { ExerciseId } from '../storage/settings'
import type { ExerciseRecord, PlankState } from '../types'
import { nowMs } from '../utils/now-ms'

interface TimedWorkoutResult {
  actualSec: number
  success: boolean
}

interface UseTimedExerciseOptions {
  exercise: ExerciseId
  initialState: PlankState
  initialActualSec: number
  initialSuccess: boolean
  initialLogged: boolean
  initialInactiveTimeRatio: number
  targetSec: number
  countdownSec: number
  goalAlerts: GoalAlerts
  requestPersist: () => void
}

export interface UseTimedExerciseReturn {
  state: PlankState
  elapsedMs: number
  countdownMs: number
  result: TimedWorkoutResult
  logged: boolean
  getRecord: (now: number) => Required<ExerciseRecord>
  earlierResultKept: boolean
  handleStart: () => void
  handlePause: () => void
  handleResume: () => void
  handleCancel: () => void
  /** Discards the live values and starts over from the given ones, as if the app had just opened. */
  restart: (from: Required<ExerciseRecord>) => void
}

function createLoggedTracker(logged: boolean, actualSec: number, inactiveTimeRatio: number): VisibilityTracker {
  return { ...createVisibilityTracker(), hiddenDurationMs: logged ? inactiveTimeRatio * actualSec * 1000 : 0 }
}

// Re-judging only downgrades: a cancelled run never finished, so a lowered target does not make it a success.
function judgeResult(result: TimedWorkoutResult, targetSec: number): TimedWorkoutResult {
  const success = result.success && result.actualSec >= targetSec
  return success === result.success ? result : { actualSec: result.actualSec, success }
}

function isBetterResult(next: TimedWorkoutResult, previous: TimedWorkoutResult): boolean {
  if (next.success !== previous.success) return next.success
  return next.actualSec > previous.actualSec
}

export function useTimedExercise({
  exercise,
  initialState,
  initialActualSec,
  initialSuccess,
  initialLogged,
  initialInactiveTimeRatio,
  targetSec,
  countdownSec,
  goalAlerts,
  requestPersist,
}: UseTimedExerciseOptions): UseTimedExerciseReturn {
  const timerRef = useRef<DomainPlankTimer | null>(null)
  // A restored logged result has no live tracker; seed one with the stored ratio so later persists keep its flag.
  const visibilityTrackerRef = useRef<VisibilityTracker>(
    createLoggedTracker(initialLogged, initialActualSec, initialInactiveTimeRatio),
  )
  // Tracker of the run behind `result`; `visibilityTrackerRef` moves on to a rerun as soon as it starts.
  const loggedVisibilityTrackerRef = useRef(visibilityTrackerRef.current)
  const completedElapsedMsRef = useRef(initialActualSec * 1000)

  if (timerRef.current === null) {
    timerRef.current = createPlankTimer()
  }

  const [state, setState] = useState<PlankState>(initialState)
  const [elapsedMs, setElapsedMs] = useState(initialActualSec * 1000)
  const [countdownMs, setCountdownMs] = useState(0)
  const countdownStartRef = useRef(0)
  const countdownDurationRef = useRef(0)
  const [result, setResult] = useState<TimedWorkoutResult>({ actualSec: initialActualSec, success: initialSuccess })
  const [logged, setLogged] = useState(initialLogged)
  const [earlierResultKept, setEarlierResultKept] = useState(false)
  // Result a rerun must not discard: kept unless the rerun ends with a better result.
  const previousResultRef = useRef<TimedWorkoutResult | null>(null)

  const syncState = useCallback((now = nowMs()) => {
    setState(timerRef.current?.state() ?? 'IDLE')
    setElapsedMs(timerRef.current?.getCurrentElapsed(now) ?? 0)
  }, [])

  const handleStart = useCallback(() => {
    previousResultRef.current = logged ? result : null
    setEarlierResultKept(false)
    visibilityTrackerRef.current = createVisibilityTracker()
    // The shared warning describes stored results until the next persist recomputes it.
    if (countdownSec > 0) {
      const now = nowMs()
      timerRef.current?.startCountdown(now)
      countdownStartRef.current = now
      countdownDurationRef.current = countdownSec * 1000
      setCountdownMs(countdownSec * 1000)
    } else {
      timerRef.current?.start(nowMs())
    }
    syncState()
  }, [logged, result, countdownSec, syncState])

  const logRun = useCallback((next: TimedWorkoutResult, elapsedMs: number) => {
    const stored = previousResultRef.current
    previousResultRef.current = null
    const previous = stored && judgeResult(stored, targetSec)
    if (previous && !isBetterResult(next, previous)) {
      // A tie keeps the earlier result too, but only a strictly better one is worth telling the user about.
      setEarlierResultKept(isBetterResult(previous, next))
      return
    }
    completedElapsedMsRef.current = elapsedMs
    loggedVisibilityTrackerRef.current = visibilityTrackerRef.current
    setResult(next)
    setLogged(true)
  }, [targetSec])

  const handlePause = useCallback(() => {
    timerRef.current?.pause(nowMs())
    syncState()
  }, [syncState])

  const handleResume = useCallback(() => {
    timerRef.current?.resume(nowMs())
    syncState()
  }, [syncState])

  const handleCancel = useCallback(() => {
    const now = nowMs()
    const wasCountdown = timerRef.current?.state() === 'COUNTDOWN'
    const cancelResult = timerRef.current?.cancel(now)
    if (cancelResult && !wasCountdown) {
      const elapsed = timerRef.current?.getCurrentElapsed(now) ?? 0
      logRun({ actualSec: cancelResult.actual_sec, success: false }, elapsed)
      requestPersist()
    }
    syncState()
    if (wasCountdown && previousResultRef.current) {
      // A rerun cancelled before it began never beats the earlier result; logRun only reports it as kept.
      logRun({ actualSec: 0, success: false }, 0)
      // The timer is idle again, but the screen still ends on the kept result.
      setState('CANCELLED')
    }
  }, [logRun, requestPersist, syncState])

  const restart = useCallback((from: Required<ExerciseRecord>) => {
    const isLogged = from.actual_sec > 0
    // As in initial-state.ts: a raised target may have downgraded `success`, but the run itself was not cancelled.
    const success = isLogged && !from.cancelled
    timerRef.current = createPlankTimer()
    visibilityTrackerRef.current = createLoggedTracker(isLogged, from.actual_sec, from.inactive_time_ratio)
    loggedVisibilityTrackerRef.current = visibilityTrackerRef.current
    completedElapsedMsRef.current = from.actual_sec * 1000
    previousResultRef.current = null
    setState(resolveTimedExerciseState(isLogged, success))
    setElapsedMs(from.actual_sec * 1000)
    setCountdownMs(0)
    setResult({ actualSec: from.actual_sec, success })
    setLogged(isLogged)
    setEarlierResultKept(false)
  }, [])

  // Hidden time counts against the run in progress; returning to the page refreshes the display at once.
  useEffect(() => {
    const onChange = () => {
      const now = nowMs()
      onVisibilityChange({
        tracker: visibilityTrackerRef.current,
        isHidden: document.hidden,
        timerState: state,
        now,
      })
      // A restored result has no live timer behind it: the idle timer must not overwrite it.
      if (!document.hidden && timerRef.current?.state() !== 'IDLE') syncState(now)
    }

    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [state, syncState])

  // Animation frame loop for countdown
  useEffect(() => {
    if (state !== 'COUNTDOWN') return undefined

    let frameId = 0
    const tick = () => {
      const now = nowMs()
      const elapsed = now - countdownStartRef.current
      const remaining = countdownDurationRef.current - elapsed

      if (remaining <= 0) {
        setCountdownMs(0)
        timerRef.current?.countdownDone(now)
        syncState(now)
        return
      }

      setCountdownMs(remaining)
      frameId = requestAnimationFrame(tick)
    }

    frameId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frameId)
  }, [state, syncState])

  // Animation frame loop for running timer
  useEffect(() => {
    if (state !== 'RUNNING') return undefined

    let frameId = 0
    const tick = () => {
      const now = nowMs()
      const currentElapsed = timerRef.current?.getCurrentElapsed(now) ?? 0
      setElapsedMs(currentElapsed)
      goalAlerts.onProgress(exercise, Math.floor(currentElapsed / 1000), targetSec)

      if (currentElapsed >= targetSec * 1000) {
        const completeResult = timerRef.current?.complete(now)
        if (completeResult) {
          logRun(
            { actualSec: completeResult.actual_sec, success: completeResult.success },
            timerRef.current?.getCurrentElapsed(now) ?? currentElapsed,
          )
          requestPersist()
        }
        syncState(now)
        return
      }

      frameId = requestAnimationFrame(tick)
    }

    frameId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frameId)
  }, [exercise, state, targetSec, goalAlerts, logRun, requestPersist, syncState])

  // A logged result is judged against the current target, which may have changed since it was logged.
  const judgedResult = useMemo(
    () => (logged ? judgeResult(result, targetSec) : result),
    [logged, result, targetSec],
  )

  const getRecord = useCallback((now: number): Required<ExerciseRecord> => ({
    target_sec: targetSec,
    actual_sec: judgedResult.actualSec,
    success: judgedResult.success,
    inactive_time_ratio: logged
      ? getInactiveTimeRatio(loggedVisibilityTrackerRef.current, completedElapsedMsRef.current || judgedResult.actualSec * 1000, now)
      : 0,
    // Cancellation reflects the original run, even after a target change.
    cancelled: logged && !result.success,
  }), [targetSec, judgedResult, logged, result.success])

  return {
    state,
    elapsedMs,
    countdownMs,
    result: judgedResult,
    logged,
    getRecord,
    earlierResultKept,
    handleStart,
    handlePause,
    handleResume,
    handleCancel,
    restart,
  }
}
