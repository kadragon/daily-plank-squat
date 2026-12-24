import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import PlankTimer from './components/plank-timer'
import RepsCounter from './components/reps-counter'
import Settings from './components/settings'
import SquatCounter from './components/squat-counter'
import TodayWorkout, { type TodayExerciseCard } from './components/today-workout'
import WorkoutHistory from './components/workout-history'
import { useRepsExercise } from './hooks/use-reps-exercise'
import { useSwipeNavigation } from './hooks/use-swipe-navigation'
import { useTimedExercise } from './hooks/use-timed-exercise'
import { useWorkoutWakeLock } from './hooks/use-workout-wake-lock'
import { createGoalAlerts, playGoalFeedback } from './models/goal-alerts'
import {
  type AppView,
  TAB_ITEMS,
  getActiveTab,
  getEnabledExerciseViews,
  getNextExerciseView,
  isWorkoutView,
  isScrollableView,
  resolveView,
} from './models/navigation'
import { TabIcon } from './components/tab-icon'
import { loadAllRecords, loadWorkoutHistoryRecords, saveRecord } from './storage/daily-record'
import { buildHealthPayload, buildShortcutRunUrl } from './integrations/apple-health-shortcut'
import {
  APP_COPY,
  DAY_COPY,
  DETAIL_COPY,
  EXERCISE_LABEL,
  REPS_COPY,
  REPS_UNIT,
  SAVE_FEEDBACK,
  SECONDS_UNIT,
  TIMER_COPY,
  formatReps,
  formatSeconds,
  formatTomorrowRecommendation,
  getRecommendationReasonText,
} from './locales/ko'
import { ALL_EXERCISES, loadSettings, saveSettings, type AppSettings, type ExerciseId } from './storage/settings'
import {
  createInitialAppState,
  computeSquatSuccess,
} from './state/initial-state'
import {
  summarizeDay,
  getCompleteSaveFeedbackTarget,
  type DaySlots,
  type PersistReason,
  type RepsResult,
  type CompleteSaveFeedbackTarget,
  type SaveFeedbackTone,
} from './state/build-daily-record'
import {
  createDayLedger,
  rollToDay,
  saveOpenDays,
  setTodayTarget,
  type DayLedger,
  type DayRoll,
} from './state/day-ledger'
import type { DailyRecord, PlankState } from './types'
import { getTodayDateKey } from './utils/date-key'
import { nowMs } from './utils/now-ms'

export { computeSquatSuccess }

interface AppProps {
  initialView?: AppView
  initialPlankState?: PlankState
  initialWakeLockNotice?: string
}

const APPLE_HEALTH_SHORTCUT_NAME = 'DailyPlankSquatToHealth'
interface ExerciseProgress {
  actual: number
  target: number
  tomorrowTarget: number
  success: boolean
  finished: boolean
  format: (value: number) => string
}

const DAY_CHECK_INTERVAL_MS = 30_000

function toRepsResult({ count, target, success, completed }: RepsResult): RepsResult {
  return { count, target, success, completed }
}

export default function App({ initialView = 'today', initialPlankState, initialWakeLockNotice }: AppProps) {
  const [initial] = useState(() => createInitialAppState(initialPlankState))
  const goalAlertsRef = useRef(createGoalAlerts(() => playGoalFeedback()))
  const lastSavedSnapshotRef = useRef('')

  const [ledger, setLedger] = useState(() => createDayLedger(initial))
  // Saves and day changes can follow each other before a render, so both read the ledger from here.
  const ledgerRef = useRef(ledger)
  const commitLedger = useCallback((next: DayLedger) => {
    ledgerRef.current = next
    setLedger(next)
  }, [])
  const { today } = ledger
  const { todayRecord, tomorrowPlan, overloadWarning } = useMemo(
    () => summarizeDay(ledger.records, ledger.today),
    [ledger.records, ledger.today],
  )
  const [lateNotice, setLateNotice] = useState<{ id: ExerciseId, startDay: string } | null>(null)
  const [appSettings, setAppSettings] = useState<AppSettings>(() => loadSettings())
  const enabledExerciseViews = useMemo(() => getEnabledExerciseViews(appSettings), [appSettings])
  const [view, setView] = useState<AppView>(() => resolveView(initialView, appSettings))
  const activeTab = getActiveTab(view)

  const [plankTargetSec, setPlankTargetSec] = useState(initial.plankTargetSec)
  const [deadhangTargetSec, setDeadhangTargetSec] = useState(initial.deadhangTargetSec)
  const fatigue = todayRecord?.fatigue ?? ledger.plannedFatigue
  const suspiciousSession = todayRecord?.flag_suspicious ?? false
  const [healthExportHint, setHealthExportHint] = useState('')
  const summaryHealthHint = healthExportHint || (suspiciousSession ? APP_COPY.suspiciousExportHint : '')

  const [persistRequest, setPersistRequest] = useState<{ id: number, reason: PersistReason }>({ id: 0, reason: 'general' })
  const [completeSaveFeedback, setCompleteSaveFeedback] = useState<{
    target: CompleteSaveFeedbackTarget
    text: string
    tone: SaveFeedbackTone
  } | null>(null)
  // Kept apart because settings and targets are stored separately, so storing one does not mean the other is stored.
  const [settingsUnsaved, setSettingsUnsaved] = useState(false)
  const [targetUnsaved, setTargetUnsaved] = useState(false)
  const completeSaveFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearCompleteSaveFeedbackTimer = useCallback(() => {
    if (completeSaveFeedbackTimerRef.current !== null) {
      clearTimeout(completeSaveFeedbackTimerRef.current)
      completeSaveFeedbackTimerRef.current = null
    }
  }, [])

  const requestPersist = useCallback((reason: PersistReason = 'general') => {
    setPersistRequest((current) => ({ id: current.id + 1, reason }))
  }, [])

  // Exercises changed since the last save; they decide which day's record is written.
  const touchedRef = useRef(new Set<ExerciseId>())
  const persistExercise = useMemo(() => {
    const forExercise = (id: ExerciseId) => (reason?: PersistReason) => {
      touchedRef.current.add(id)
      requestPersist(reason)
    }
    return {
      plank: forExercise('plank'),
      squat: forExercise('squat'),
      pushup: forExercise('pushup'),
      deadhang: forExercise('deadhang'),
      dumbbell: forExercise('dumbbell'),
    }
  }, [requestPersist])

  // Timed exercise goal alert callbacks
  const onPlankProgressSeconds = useCallback((elapsedSec: number) => {
    goalAlertsRef.current.onPlankProgress(elapsedSec, plankTargetSec)
  }, [plankTargetSec])

  const onDeadhangProgressSeconds = useCallback((elapsedSec: number) => {
    goalAlertsRef.current.onDeadhangProgress(elapsedSec, deadhangTargetSec)
  }, [deadhangTargetSec])

  // Timed exercise hooks
  const plank = useTimedExercise({
    initialState: initial.plankState,
    initialActualSec: initial.plankActualSec,
    initialSuccess: initial.plankSuccess,
    initialLogged: initial.alreadyLoggedPlankToday,
    initialInactiveTimeRatio: initial.plankInactiveTimeRatio,
    targetSec: plankTargetSec,
    countdownSec: appSettings.countdownSec,
    onProgressSeconds: onPlankProgressSeconds,
    requestPersist: persistExercise.plank,
  })

  const deadhang = useTimedExercise({
    initialState: initial.deadhangState,
    initialActualSec: initial.deadhangActualSec,
    initialSuccess: initial.deadhangSuccess,
    initialLogged: initial.alreadyLoggedDeadhangToday,
    initialInactiveTimeRatio: initial.deadhangInactiveTimeRatio,
    targetSec: deadhangTargetSec,
    countdownSec: appSettings.countdownSec,
    onProgressSeconds: onDeadhangProgressSeconds,
    requestPersist: persistExercise.deadhang,
  })

  // Mutual exclusion: only one timed exercise can run at a time
  const plankActive = plank.state === 'RUNNING' || plank.state === 'COUNTDOWN'
  const deadhangActive = deadhang.state === 'RUNNING' || deadhang.state === 'COUNTDOWN'

  // Turning off an unfinished exercise would hide its timer while it keeps running and blocks the other one.
  const plankUnfinished = plankActive || plank.state === 'PAUSED'
  const deadhangUnfinished = deadhangActive || deadhang.state === 'PAUSED'

  const handlePlankStart = useCallback(() => {
    if (deadhangActive) return
    setLateNotice(null)
    plank.handleStart()
  }, [deadhangActive, plank.handleStart])

  const handlePlankResume = useCallback(() => {
    if (deadhangActive) return
    plank.handleResume()
  }, [deadhangActive, plank.handleResume])

  const handleDeadhangStart = useCallback(() => {
    if (plankActive) return
    setLateNotice(null)
    deadhang.handleStart()
  }, [plankActive, deadhang.handleStart])

  const handleDeadhangResume = useCallback(() => {
    if (plankActive) return
    deadhang.handleResume()
  }, [plankActive, deadhang.handleResume])

  // Reps exercise goal alert callbacks
  const squatGoalAlerts = useMemo(() => ({
    onProgress: (count: number, target: number) => goalAlertsRef.current.onSquatProgress(count, target),
  }), [])
  const pushupGoalAlerts = useMemo(() => ({
    onProgress: (count: number, target: number) => goalAlertsRef.current.onPushupProgress(count, target),
  }), [])
  const dumbbellGoalAlerts = useMemo(() => ({
    onProgress: (count: number, target: number) => goalAlertsRef.current.onDumbbellProgress(count, target),
  }), [])

  const showSaveFeedback = useCallback((target: CompleteSaveFeedbackTarget) => {
    clearCompleteSaveFeedbackTimer()
    setCompleteSaveFeedback({ target, text: SAVE_FEEDBACK.saving, tone: 'info' })
  }, [clearCompleteSaveFeedbackTimer])

  const onSquatComplete = useCallback(() => {
    showSaveFeedback('squat')
  }, [showSaveFeedback])

  const onPushupComplete = useCallback(() => {
    showSaveFeedback('pushup')
  }, [showSaveFeedback])

  const onDumbbellComplete = useCallback(() => {
    showSaveFeedback('dumbbell')
  }, [showSaveFeedback])

  // Reps exercise hooks
  const squat = useRepsExercise({
    initialCount: initial.squatActualReps,
    initialTarget: initial.squatTargetReps,
    initialSuccess: initial.squatSuccess,
    initialCompleted: initial.squatCompleted,
    goalAlerts: squatGoalAlerts,
    persistReason: 'squat-complete',
    requestPersist: persistExercise.squat,
    onComplete: onSquatComplete,
  })

  const pushup = useRepsExercise({
    initialCount: initial.pushupActualReps,
    initialTarget: initial.pushupTargetReps,
    initialSuccess: initial.pushupSuccess,
    initialCompleted: initial.pushupCompleted,
    goalAlerts: pushupGoalAlerts,
    persistReason: 'pushup-complete',
    requestPersist: persistExercise.pushup,
    onComplete: onPushupComplete,
  })

  const dumbbellExercise = useRepsExercise({
    initialCount: initial.dumbbellActualReps,
    initialTarget: initial.dumbbellTargetReps,
    initialSuccess: initial.dumbbellSuccess,
    initialCompleted: initial.dumbbellCompleted,
    goalAlerts: dumbbellGoalAlerts,
    persistReason: 'dumbbell-complete',
    requestPersist: persistExercise.dumbbell,
    onComplete: onDumbbellComplete,
  })

  const handleExportToHealth = useCallback(() => {
    if (!todayRecord) return
    try {
      const payload = buildHealthPayload(todayRecord)
      const shortcutUrl = buildShortcutRunUrl(payload, APPLE_HEALTH_SHORTCUT_NAME)
      if (typeof window === 'undefined') throw new Error('window is unavailable')
      window.location.href = shortcutUrl
      setHealthExportHint('')
    } catch (err) {
      console.warn('[handleExportToHealth] Health export failed:', err)
      setHealthExportHint(APP_COPY.healthExportError)
    }
  }, [todayRecord])

  function applySettings(next: AppSettings) {
    setAppSettings(next)
    setSettingsUnsaved(!saveSettings(next))
  }

  function handleToggleExercise(id: ExerciseId, enabled: boolean) {
    const next: AppSettings = {
      ...appSettings,
      exercises: { ...appSettings.exercises, [id]: { enabled } },
    }
    applySettings(next)
    setView((current) => resolveView(current, next))
  }

  function handleSettingsTargetChange(id: ExerciseId, value: number) {
    // The exercise is still finishing an earlier day, whose target must not change any more.
    if (isLate(id)) {
      commitLedger(setTodayTarget(ledgerRef.current, id, value))
      requestPersist('settings-target')
      return
    }
    switch (id) {
      case 'plank': setPlankTargetSec(value); break
      case 'squat': squat.setTarget(value); break
      case 'pushup': pushup.setTarget(value); break
      case 'deadhang': setDeadhangTargetSec(value); break
      case 'dumbbell': dumbbellExercise.setTarget(value); break
    }
    persistExercise[id]('settings-target')
  }

  // Swipe navigation
  const swipe = useSwipeNavigation({ activeNavViews: enabledExerciseViews, view, setView })

  // Wake lock
  const wakeLockNotice = useWorkoutWakeLock(plank.state, deadhang.state, initialWakeLockNotice)

  function isLate(id: ExerciseId): boolean {
    return ledger.owners[id] !== today
  }

  function getLiveSlots(): DaySlots {
    const now = nowMs()
    return {
      plank: plank.getRecord(now),
      squat: toRepsResult(squat),
      pushup: toRepsResult(pushup),
      deadhang: deadhang.getRecord(now),
      dumbbell: toRepsResult(dumbbellExercise),
    }
  }

  function rollDay(from: DayLedger): DayRoll | null {
    const inProgress = {
      plank: plankUnfinished,
      squat: squat.isSetInProgress(),
      pushup: pushup.isSetInProgress(),
      deadhang: deadhangUnfinished,
      dumbbell: dumbbellExercise.isSetInProgress(),
    }
    return rollToDay(from, getLiveSlots(), inProgress, getTodayDateKey(), loadAllRecords)
  }

  function applyDayRoll({ ledger: next, restart }: DayRoll) {
    commitLedger(next)
    setHealthExportHint('')
    const slots = next.slots[next.today]
    for (const id of restart) {
      goalAlertsRef.current.reset(id)
      switch (id) {
        case 'plank': plank.restart(slots.plank); setPlankTargetSec(slots.plank.target_sec); break
        case 'squat': squat.restart(slots.squat); break
        case 'pushup': pushup.restart(slots.pushup); break
        case 'deadhang': deadhang.restart(slots.deadhang); setDeadhangTargetSec(slots.deadhang.target_sec); break
        case 'dumbbell': dumbbellExercise.restart(slots.dumbbell); break
      }
    }
  }

  const checkDay = useEffectEvent(() => {
    const roll = rollDay(ledgerRef.current)
    if (roll) applyDayRoll(roll)
  })

  // The app can stay open past midnight, often in the background, so the date it opened on goes stale.
  useEffect(() => {
    const check = () => flushSync(() => checkDay())
    const intervalId = setInterval(check, DAY_CHECK_INTERVAL_MS)
    // Checked ahead of the app's own handlers, so whatever the user starts now belongs to the current day.
    const events = ['visibilitychange', 'pointerdown', 'keydown', 'click'] as const
    for (const type of events) document.addEventListener(type, check, { capture: true })
    return () => {
      clearInterval(intervalId)
      for (const type of events) document.removeEventListener(type, check, { capture: true })
    }
  }, [])

  function storeRecord(record: DailyRecord): boolean {
    const snapshotKey = JSON.stringify(record)
    if (snapshotKey === lastSavedSnapshotRef.current) return true
    try {
      saveRecord(record)
    } catch {
      return false
    }
    lastSavedSnapshotRef.current = snapshotKey
    return true
  }

  const persist = useEffectEvent((reason: PersistReason) => {
    const feedbackTarget = getCompleteSaveFeedbackTarget(reason)
    const scheduleCompleteSaveFeedbackSuccess = (target: CompleteSaveFeedbackTarget) => {
      clearCompleteSaveFeedbackTimer()
      completeSaveFeedbackTimerRef.current = setTimeout(() => {
        setCompleteSaveFeedback({ target, text: SAVE_FEEDBACK.saved, tone: 'success' })
        completeSaveFeedbackTimerRef.current = setTimeout(() => {
          setCompleteSaveFeedback((current) => (current?.target === target ? null : current))
          completeSaveFeedbackTimerRef.current = null
        }, 2500)
      }, 120)
    }

    const before = ledgerRef.current
    const touched = [...touchedRef.current]
    touchedRef.current.clear()
    const saved = saveOpenDays(before, getLiveSlots(), touched, storeRecord, loadAllRecords)

    if (!saved.unsaved.includes(saved.today)) setTargetUnsaved(false)
    else if (reason === 'settings-target') setTargetUnsaved(true)

    if (feedbackTarget) {
      if (saved.unsaved.includes(before.owners[feedbackTarget])) {
        clearCompleteSaveFeedbackTimer()
        setCompleteSaveFeedback({ target: feedbackTarget, text: SAVE_FEEDBACK.failed, tone: 'error' })
      } else {
        scheduleCompleteSaveFeedbackSuccess(feedbackTarget)
      }
    }

    const roll = rollDay(saved)
    if (!roll) {
      commitLedger(saved)
      return
    }
    applyDayRoll(roll)
    // The finished exercise now shows the new day, so say where its result went.
    const finished = touched.find((id) => roll.restart.includes(id))
    if (finished) setLateNotice({ id: finished, startDay: before.owners[finished] })
  })

  useEffect(() => {
    if (persistRequest.id !== 0) persist(persistRequest.reason)
  }, [persistRequest])

  useEffect(() => () => {
    clearCompleteSaveFeedbackTimer()
  }, [clearCompleteSaveFeedbackTimer])

  const exerciseProgress: Record<ExerciseId, ExerciseProgress> = {
    plank: { actual: plank.result.actualSec, target: plankTargetSec, tomorrowTarget: tomorrowPlan.plank_target_sec, success: plank.result.success, finished: plank.logged, format: formatSeconds },
    squat: { actual: squat.count, target: squat.target, tomorrowTarget: tomorrowPlan.squat_target_reps, success: squat.success, finished: squat.completed, format: formatReps },
    pushup: { actual: pushup.count, target: pushup.target, tomorrowTarget: tomorrowPlan.pushup_target_reps, success: pushup.success, finished: pushup.completed, format: formatReps },
    deadhang: { actual: deadhang.result.actualSec, target: deadhangTargetSec, tomorrowTarget: tomorrowPlan.deadhang_target_sec, success: deadhang.result.success, finished: deadhang.logged, format: formatSeconds },
    dumbbell: { actual: dumbbellExercise.count, target: dumbbellExercise.target, tomorrowTarget: tomorrowPlan.dumbbell_target_reps, success: dumbbellExercise.success, finished: dumbbellExercise.completed, format: formatReps },
  }
  // An exercise still finishing an earlier day shows that day only on its own screen.
  const todaySlots = ledger.slots[today]
  for (const id of ALL_EXERCISES) {
    if (!isLate(id)) continue
    const slot = todaySlots[id]
    exerciseProgress[id] = {
      ...exerciseProgress[id],
      ...('target_sec' in slot
        ? { actual: slot.actual_sec, target: slot.target_sec, success: slot.success, finished: slot.actual_sec > 0 }
        : { actual: slot.count, target: slot.target, success: slot.success, finished: slot.completed }),
    }
  }

  const showLateNotice = lateNotice !== null && lateNotice.id === view && exerciseProgress[lateNotice.id].actual === 0

  const todayCards: TodayExerciseCard[] = enabledExerciseViews.map((id) => {
    const { actual, target, tomorrowTarget, success, finished, format } = exerciseProgress[id]
    // Completed = target met; the recommendation follows the exercise screen's own reveal rule.
    return {
      id,
      label: EXERCISE_LABEL[id],
      actual: format(actual),
      target: format(target),
      completed: success,
      recommendationText: finished ? formatTomorrowRecommendation(tomorrowTarget, tomorrowTarget - target, format) : undefined,
    }
  })

  function openNextExercise(current: ExerciseId) {
    setView(getNextExerciseView(current, enabledExerciseViews, (id) => exerciseProgress[id].success))
  }

  function renderView() {
    switch (view) {
      case 'plank':
        return (
          <>
            <PlankTimer
              elapsedMs={plank.elapsedMs}
              targetSec={plankTargetSec}
              state={plank.state}
              countdownMs={plank.countdownMs}
              tomorrowTargetSec={tomorrowPlan.plank_target_sec}
              tomorrowDeltaSec={tomorrowPlan.plank_target_sec - plankTargetSec}
              recommendationReasonText={getRecommendationReasonText(tomorrowPlan.plank_reason, 'plank')}
              keptResultSec={plank.earlierResultKept ? plank.result.actualSec : null}
              startDisabled={deadhangActive}
              onStart={handlePlankStart}
              onPause={plank.handlePause}
              onResume={handlePlankResume}
              onCancel={plank.handleCancel}
              onNext={() => openNextExercise('plank')}
            />
            {wakeLockNotice ? <div className="wake-lock-notice">{wakeLockNotice}</div> : null}
          </>
        )
      case 'squat':
        {
          const squatSaveFeedback = completeSaveFeedback?.target === 'squat' ? completeSaveFeedback : null
          return (
            <SquatCounter
              count={squat.count}
              targetReps={squat.target}
              showRecommendation={squat.completed && !isLate('squat')}
              tomorrowTargetReps={tomorrowPlan.squat_target_reps}
              tomorrowDeltaReps={tomorrowPlan.squat_target_reps - squat.target}
              recommendationReasonText={getRecommendationReasonText(tomorrowPlan.squat_reason, 'squat')}
              saveFeedbackText={squatSaveFeedback?.text}
              saveFeedbackTone={squatSaveFeedback?.tone}
              onDoneRepsChange={squat.handleDoneRepsChange}
              onComplete={squat.handleComplete}
              onEditing={squat.handleEditing}
              day={ledger.owners.squat}
            />
          )
        }
      case 'pushup':
        {
          const pushupSaveFeedback = completeSaveFeedback?.target === 'pushup' ? completeSaveFeedback : null
          return (
            <RepsCounter
              key="pushup"
              title={REPS_COPY.pushupTitle}
              idPrefix="pushup"
              exerciseName={EXERCISE_LABEL.pushup}
              count={pushup.count}
              targetReps={pushup.target}
              showRecommendation={pushup.completed && !isLate('pushup')}
              tomorrowTargetReps={tomorrowPlan.pushup_target_reps}
              tomorrowDeltaReps={tomorrowPlan.pushup_target_reps - pushup.target}
              recommendationReasonText={getRecommendationReasonText(tomorrowPlan.pushup_reason, 'pushup')}
              saveFeedbackText={pushupSaveFeedback?.text}
              saveFeedbackTone={pushupSaveFeedback?.tone}
              onDoneRepsChange={pushup.handleDoneRepsChange}
              onComplete={pushup.handleComplete}
              onEditing={pushup.handleEditing}
              day={ledger.owners.pushup}
            />
          )
        }
      case 'deadhang':
        return (
          <>
            <PlankTimer
              title={TIMER_COPY.deadhangTitle}
              elapsedMs={deadhang.elapsedMs}
              targetSec={deadhangTargetSec}
              state={deadhang.state}
              countdownMs={deadhang.countdownMs}
              tomorrowTargetSec={tomorrowPlan.deadhang_target_sec}
              tomorrowDeltaSec={tomorrowPlan.deadhang_target_sec - deadhangTargetSec}
              recommendationReasonText={getRecommendationReasonText(tomorrowPlan.deadhang_reason, 'deadhang')}
              keptResultSec={deadhang.earlierResultKept ? deadhang.result.actualSec : null}
              startDisabled={plankActive}
              onStart={handleDeadhangStart}
              onPause={deadhang.handlePause}
              onResume={handleDeadhangResume}
              onCancel={deadhang.handleCancel}
              onNext={() => openNextExercise('deadhang')}
            />
            {wakeLockNotice ? <div className="wake-lock-notice">{wakeLockNotice}</div> : null}
          </>
        )
      case 'dumbbell':
        {
          const dumbbellSaveFeedback = completeSaveFeedback?.target === 'dumbbell' ? completeSaveFeedback : null
          return (
            <RepsCounter
              key="dumbbell"
              title={REPS_COPY.dumbbellTitle}
              idPrefix="dumbbell"
              exerciseName={EXERCISE_LABEL.dumbbell}
              count={dumbbellExercise.count}
              targetReps={dumbbellExercise.target}
              showRecommendation={dumbbellExercise.completed && !isLate('dumbbell')}
              tomorrowTargetReps={tomorrowPlan.dumbbell_target_reps}
              tomorrowDeltaReps={tomorrowPlan.dumbbell_target_reps - dumbbellExercise.target}
              recommendationReasonText={getRecommendationReasonText(tomorrowPlan.dumbbell_reason, 'dumbbell')}
              saveFeedbackText={dumbbellSaveFeedback?.text}
              saveFeedbackTone={dumbbellSaveFeedback?.tone}
              onDoneRepsChange={dumbbellExercise.handleDoneRepsChange}
              onComplete={dumbbellExercise.handleComplete}
              onEditing={dumbbellExercise.handleEditing}
              day={ledger.owners.dumbbell}
            />
          )
        }
      case 'today':
        return (
          <TodayWorkout
            exercises={todayCards}
            tomorrowDayType={tomorrowPlan.day_type}
            fatigue={fatigue}
            overloadWarning={overloadWarning}
            suspiciousSession={suspiciousSession}
            onOpenExercise={setView}
            onExportToHealth={handleExportToHealth}
            healthExportEnabled={todayRecord !== null}
            healthExportHint={summaryHealthHint}
          />
        )
      case 'history':
        return <WorkoutHistory records={loadWorkoutHistoryRecords()} />
      case 'settings':
        return (
          <Settings
            settings={appSettings}
            exerciseTargets={[
              { id: 'plank', label: EXERCISE_LABEL.plank, currentTarget: exerciseProgress.plank.target, unit: SECONDS_UNIT, unfinished: plankUnfinished },
              { id: 'squat', label: EXERCISE_LABEL.squat, currentTarget: exerciseProgress.squat.target, unit: REPS_UNIT },
              { id: 'pushup', label: EXERCISE_LABEL.pushup, currentTarget: exerciseProgress.pushup.target, unit: REPS_UNIT },
              { id: 'deadhang', label: EXERCISE_LABEL.deadhang, currentTarget: exerciseProgress.deadhang.target, unit: SECONDS_UNIT, unfinished: deadhangUnfinished },
              { id: 'dumbbell', label: EXERCISE_LABEL.dumbbell, currentTarget: exerciseProgress.dumbbell.target, unit: REPS_UNIT },
            ]}
            onToggleExercise={handleToggleExercise}
            onChangeTarget={handleSettingsTargetChange}
            onChangeCountdownSec={(value) => applySettings({ ...appSettings, countdownSec: value })}
            day={today}
            saveFailed={settingsUnsaved || targetUnsaved}
            onRestored={() => window.location.reload()}
          />
        )
      default:
        return null
    }
  }

  return (
    <div className="app">
      <div className="app-shell">
        <header className="app-header" data-swipe-ignore="true">
          <h1 className="app-title">{APP_COPY.title}</h1>
          <p className="app-subtitle">{APP_COPY.subtitle}</p>
        </header>
        <main
          className={`main-content${isWorkoutView(view) ? ' main-content--workout main-content--swipe' : ''}`}
          onPointerDown={swipe.handlePointerDown}
          onPointerUp={swipe.handlePointerUp}
          onPointerCancel={swipe.handlePointerCancel}
          onPointerLeave={swipe.handlePointerLeave}
          onLostPointerCapture={swipe.handleLostPointerCapture}
        >
          {isWorkoutView(view) ? (
            <div className="detail-header" data-swipe-ignore="true">
              <button
                type="button"
                className="detail-header__back"
                aria-label={DETAIL_COPY.backAriaLabel}
                onClick={() => setView('today')}
              >
                <span aria-hidden="true">←</span> {DETAIL_COPY.back}
              </button>
              <fieldset className="detail-header__chips" aria-label={DETAIL_COPY.chipsAriaLabel}>
                {enabledExerciseViews.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={`exercise-chip${view === id ? ' exercise-chip--active' : ''}`}
                    aria-pressed={view === id}
                    onClick={() => setView(id)}
                  >
                    {EXERCISE_LABEL[id]}
                  </button>
                ))}
              </fieldset>
            </div>
          ) : null}
          <div className={`view-stage${isScrollableView(view) ? ' view-stage--scrollable' : ''}`}>
            {renderView()}
          </div>
          {showLateNotice ? (
            <div className="wake-lock-notice" role="status">
              {ledger.unsaved.includes(lateNotice.startDay) ? DAY_COPY.startDayNotSaved : DAY_COPY.savedToStartDay(lateNotice.startDay)}
            </div>
          ) : null}
        </main>
        <nav className="nav app-tabbar" aria-label={APP_COPY.navLabel} data-swipe-ignore="true">
          {TAB_ITEMS.map((item) => (
            <button
              key={item.tab}
              type="button"
              className={`nav-btn app-tabbar__button${activeTab === item.tab ? ' app-tabbar__button--active' : ''}`}
              aria-current={activeTab === item.tab ? 'page' : undefined}
              onClick={() => setView(item.tab)}
            >
              <TabIcon tab={item.tab} />
              <span className="app-tabbar__label">{item.label}</span>
            </button>
          ))}
        </nav>
      </div>
    </div>
  )
}
