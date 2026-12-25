import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createVisibilityTracker, getInactiveTimeRatio, onVisibilityChange, type VisibilityTracker } from './use-visibility'
import type { GoalAlerts } from '../models/goal-alerts'
import { createPlankTimer, type PlankTimer as DomainPlankTimer } from '../models/plank-timer'
import type { TimedExerciseId } from '../storage/settings'
import type { ExerciseRecord, PlankState } from '../types'
import { nowMs } from '../utils/now-ms'

interface TimedWorkoutResult {
  actualSec: number
  success: boolean
}

interface UseTimedExerciseOptions {
  exercise: TimedExerciseId
  initial: Required<ExerciseRecord>
  /** Overrides the state the initial values lead to. */
  initialState?: PlankState
  countdownSec: number
  goalAlerts: GoalAlerts
  requestPersist: (exercise: TimedExerciseId) => void
}

export interface UseTimedExerciseReturn {
  state: PlankState
  /** Running or counting down. */
  active: boolean
  /** Active or paused: turning the exercise off now would hide a timer that still runs or blocks the other one. */
  unfinished: boolean
  elapsedMs: number
  countdownMs: number
  target: number
  setTarget: (value: number) => void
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

/** The live values a stored exercise starts from. */
function openRecord({ actual_sec, cancelled, inactive_time_ratio }: Required<ExerciseRecord>) {
  const logged = actual_sec > 0
  // A raised target may have downgraded the stored `success`, but the run itself was not cancelled.
  const success = logged && !cancelled
  const elapsedMs = actual_sec * 1000
  const endState: PlankState = success ? 'COMPLETED' : 'CANCELLED'
  return {
    logged,
    result: { actualSec: actual_sec, success },
    elapsedMs,
    state: logged ? endState : 'IDLE' as const,
    // A stored result has no live tracker; seed one with its ratio so later persists keep it.
    tracker: { ...createVisibilityTracker(), hiddenDurationMs: logged ? inactive_time_ratio * elapsedMs : 0 },
  }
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
  initial,
  initialState,
  countdownSec,
  goalAlerts,
  requestPersist,
}: UseTimedExerciseOptions): UseTimedExerciseReturn {
  const [opened] = useState(() => openRecord(initial))
  const timerRef = useRef<DomainPlankTimer | null>(null)
  const visibilityTrackerRef = useRef<VisibilityTracker>(opened.tracker)
  // Tracker of the run behind `result`; `visibilityTrackerRef` moves on to a rerun as soon as it starts.
  const loggedVisibilityTrackerRef = useRef(opened.tracker)
  const completedElapsedMsRef = useRef(opened.elapsedMs)

  if (timerRef.current === null) {
    timerRef.current = createPlankTimer()
  }

  const [targetSec, setTargetSec] = useState(initial.target_sec)
  const [state, setState] = useState<PlankState>(initialState ?? opened.state)
  const [elapsedMs, setElapsedMs] = useState(opened.elapsedMs)
  const [countdownMs, setCountdownMs] = useState(0)
  const countdownStartRef = useRef(0)
  const countdownDurationRef = useRef(0)
  const [result, setResult] = useState<TimedWorkoutResult>(opened.result)
  const [logged, setLogged] = useState(opened.logged)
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
      requestPersist(exercise)
    }
    syncState()
    if (wasCountdown && previousResultRef.current) {
      // A rerun cancelled before it began never beats the earlier result; logRun only reports it as kept.
      logRun({ actualSec: 0, success: false }, 0)
      // The timer is idle again, but the screen still ends on the kept result.
      setState('CANCELLED')
    }
  }, [exercise, logRun, requestPersist, syncState])

  const restart = useCallback((from: Required<ExerciseRecord>) => {
    const next = openRecord(from)
    timerRef.current = createPlankTimer()
    visibilityTrackerRef.current = next.tracker
    loggedVisibilityTrackerRef.current = next.tracker
    completedElapsedMsRef.current = next.elapsedMs
    previousResultRef.current = null
    setTargetSec(from.target_sec)
    setState(next.state)
    setElapsedMs(next.elapsedMs)
    setCountdownMs(0)
    setResult(next.result)
    setLogged(next.logged)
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
          requestPersist(exercise)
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

  const active = state === 'RUNNING' || state === 'COUNTDOWN'

  return {
    state,
    active,
    unfinished: active || state === 'PAUSED',
    elapsedMs,
    countdownMs,
    target: targetSec,
    setTarget: setTargetSec,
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
