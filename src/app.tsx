import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { RestoreRecovery } from './components/backup-restore'
import { hasPendingRestore, PendingRestoreError, PENDING_RESTORE_KEY } from './storage/restore-status'
import PlankTimer from './components/plank-timer'
import RepsCounter from './components/reps-counter'
import Settings from './components/settings'
import TodayWorkout, { type TodayExerciseCard } from './components/today-workout'
import WorkoutHistory from './components/workout-history'
import { useRepsExercise } from './hooks/use-reps-exercise'
import { useSaveFeedback } from './hooks/use-save-feedback'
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
import { DAILY_RECORDS_STORAGE_KEY, loadAllRecords, loadWorkoutHistoryRecords, saveRecord } from './storage/daily-record'
import { buildHealthPayload, buildShortcutRunUrl } from './integrations/apple-health-shortcut'
import {
  APP_COPY,
  DAY_COPY,
  DETAIL_COPY,
  EXERCISE_LABEL,
  HISTORY_COPY,
  REPS_COPY,
  SAVE_FEEDBACK,
  TIMER_COPY,
  exerciseUnit,
  formatReps,
  formatSeconds,
  formatTomorrowRecommendation,
  getRecommendationReasonText,
} from './locales/ko'
import {
  ALL_EXERCISES,
  isTimedExercise,
  loadSettings,
  saveSettings,
  type AppSettings,
  type SettingKey,
  type ExerciseId,
  type RepsExerciseId,
  type TimedExerciseId,
} from './storage/settings'
import {
  summarizeDay,
  type DaySlots,
  type RepsResult,
} from './state/build-daily-record'
import {
  createDayLedger,
  markUnsaved,
  outdatedExercises,
  reloadDay,
  rollToDay,
  saveOpenDays,
  setTodayTarget,
  type DayLedger,
  type DayRoll,
} from './state/day-ledger'
import type { DailyRecord, PlankState } from './types'
import { getTodayDateKey } from './utils/date-key'
import { nowMs } from './utils/now-ms'

interface AppProps {
  initialView?: AppView
  initialPlankState?: PlankState
  initialWakeLockNotice?: string
}

const APPLE_HEALTH_SHORTCUT_NAME = 'DailyPlankSquatToHealth'

/** What a save has to report on besides storing the record. */
type PersistReason = 'general' | 'settings-target' | { completed: RepsExerciseId }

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

function readInitialState() {
  try {
    return { records: loadAllRecords(), settings: loadSettings() }
  } catch (err) {
    // Starting with defaults could overwrite existing data once storage becomes accessible.
    return err instanceof PendingRestoreError ? err : null
  }
}

export default function App(props: AppProps) {
  const [initial, setInitial] = useState(readInitialState)

  if (initial instanceof PendingRestoreError) {
    return <main className="main-content"><RestoreRecovery onRecovered={() => setInitial(readInitialState())} /></main>
  }
  if (!initial) return <main className="main-content"><p role="alert">{APP_COPY.startupFailed}</p></main>
  return <WorkoutApp {...props} initialRecords={initial.records} initialSettings={initial.settings} />
}

interface WorkoutAppProps extends AppProps {
  initialRecords: DailyRecord[]
  initialSettings: AppSettings
}

function WorkoutApp({ initialView = 'today', initialPlankState, initialWakeLockNotice, initialRecords, initialSettings }: WorkoutAppProps) {
  const [goalAlerts] = useState(() => createGoalAlerts(playGoalFeedback))

  const [ledger, setLedger] = useState(() => createDayLedger(initialRecords, getTodayDateKey()))
  const [initial] = useState(() => ledger.slots[ledger.today])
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
  const [appSettings, setAppSettings] = useState(initialSettings)
  const enabledExerciseViews = useMemo(() => getEnabledExerciseViews(appSettings), [appSettings])
  const [view, setView] = useState<AppView>(() => resolveView(initialView, appSettings))
  const activeTab = getActiveTab(view)
  const mainRef = useRef<HTMLElement>(null)
  const previousViewRef = useRef(view)
  const stageRef = useRef<HTMLDivElement>(null)

  // Reset before the timer can focus an action lower in the new workout.
  useLayoutEffect(() => {
    if (isWorkoutView(view) && stageRef.current) stageRef.current.scrollTop = 0
  }, [view])

  useEffect(() => {
    const previous = previousViewRef.current
    previousViewRef.current = view
    if (previous === view) return
    const main = mainRef.current
    if (getActiveTab(previous) !== activeTab) {
      main?.querySelector<HTMLElement>('h2, [role="alert"]')?.focus()
    } else if (view === 'today') {
      main?.querySelector<HTMLButtonElement>(`[data-exercise="${previous}"]`)?.focus()
    } else if (document.activeElement === document.body) {
      // A timer may already have focused its next action.
      main?.querySelector<HTMLButtonElement>('.exercise-chip--active')?.focus()
    }
  }, [view, activeTab])

  const fatigue = todayRecord?.fatigue ?? ledger.plannedFatigue
  const suspiciousSession = todayRecord?.flag_suspicious ?? false
  const [healthExportHint, setHealthExportHint] = useState('')
  const summaryHealthHint = healthExportHint || (suspiciousSession ? APP_COPY.suspiciousExportHint : '')

  const [persistRequest, setPersistRequest] = useState<{ id: number, reason: PersistReason }>({ id: 0, reason: 'general' })
  const { feedback: saveFeedback, showSaving, showSaved, showFailed, clearStored } = useSaveFeedback()
  // Kept apart because settings and targets are stored separately, so storing one does not mean the other is stored.
  const [unsavedSettings, setUnsavedSettings] = useState<Set<SettingKey> | null>(null)
  // A successful import in another tab must not trigger unrelated, older failed edits.
  const pausedSaves = useRef({ settings: false, records: false })
  const [targetUnsaved, setTargetUnsaved] = useState(false)

  const requestPersist = useCallback((reason: PersistReason = 'general') => {
    setPersistRequest((current) => ({ id: current.id + 1, reason }))
  }, [])

  // Exercises changed since the last save; they decide which day's record is written.
  const touchedRef = useRef(new Set<ExerciseId>())
  const persistExercise = useCallback((id: ExerciseId, reason?: PersistReason) => {
    touchedRef.current.add(id)
    requestPersist(reason)
  }, [requestPersist])

  // Timed exercise hooks
  const plank = useTimedExercise({
    exercise: 'plank',
    initial: initial.plank,
    initialState: initialPlankState,
    countdownSec: appSettings.countdownSec,
    goalAlerts,
    requestPersist: persistExercise,
  })

  const deadhang = useTimedExercise({
    exercise: 'deadhang',
    initial: initial.deadhang,
    countdownSec: appSettings.countdownSec,
    goalAlerts,
    requestPersist: persistExercise,
  })

  const handleRepsComplete = useCallback((id: RepsExerciseId) => {
    showSaving(id)
    persistExercise(id, { completed: id })
  }, [showSaving, persistExercise])

  // Reps exercise hooks
  const squat = useRepsExercise({
    exercise: 'squat',
    initial: initial.squat,
    goalAlerts,
    requestPersist: persistExercise,
    onComplete: handleRepsComplete,
  })

  const pushup = useRepsExercise({
    exercise: 'pushup',
    initial: initial.pushup,
    goalAlerts,
    requestPersist: persistExercise,
    onComplete: handleRepsComplete,
  })

  const dumbbell = useRepsExercise({
    exercise: 'dumbbell',
    initial: initial.dumbbell,
    goalAlerts,
    requestPersist: persistExercise,
    onComplete: handleRepsComplete,
  })

  const timed = { plank, deadhang }
  const reps = { squat, pushup, dumbbell }
  const exercises = { ...timed, ...reps }

  // Mutual exclusion: only one timed exercise can run at a time
  function isOtherTimerActive(id: TimedExerciseId): boolean {
    return timed[id === 'plank' ? 'deadhang' : 'plank'].active
  }

  function startTimer(id: TimedExerciseId) {
    if (isOtherTimerActive(id)) return
    setLateNotice(null)
    timed[id].handleStart()
  }

  function resumeTimer(id: TimedExerciseId) {
    if (isOtherTimerActive(id)) return
    timed[id].handleResume()
  }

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

  function applySettings(next: AppSettings, key: SettingKey) {
    setAppSettings(next)
    const changed = new Set(unsavedSettings).add(key)
    const saved = saveSettings(next, changed)
    pausedSaves.current.settings = !saved && hasPendingRestore()
    setUnsavedSettings(saved ? null : changed)
  }

  function handleToggleExercise(id: ExerciseId, enabled: boolean) {
    const next: AppSettings = {
      ...appSettings,
      exercises: { ...appSettings.exercises, [id]: { enabled } },
    }
    applySettings(next, id)
    setView((current) => resolveView(current, next))
  }

  function handleSettingsTargetChange(id: ExerciseId, value: number) {
    // The exercise is still finishing an earlier day, whose target must not change any more.
    if (isLate(id)) {
      commitLedger(setTodayTarget(ledgerRef.current, id, value))
      requestPersist('settings-target')
      return
    }
    exercises[id].setTarget(value)
    persistExercise(id, 'settings-target')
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
      dumbbell: toRepsResult(dumbbell),
    }
  }

  function getInProgress(): Record<ExerciseId, boolean> {
    return {
      plank: plank.unfinished,
      squat: squat.isSetInProgress(),
      pushup: pushup.isSetInProgress(),
      deadhang: deadhang.unfinished,
      dumbbell: dumbbell.isSetInProgress(),
    }
  }

  function applyDayRoll({ ledger: next, restart }: DayRoll) {
    const previousOwners = ledgerRef.current.owners
    commitLedger(next)
    if (restart.length > 0) setHealthExportHint('')
    const slots = next.slots[next.today]
    for (const id of restart) {
      if (previousOwners[id] !== next.owners[id]) goalAlerts.reset(id)
      if (isTimedExercise(id)) timed[id].restart(slots[id])
      else reps[id].restart(slots[id])
    }
  }

  // Storage can become blocked while the app is open. Saving then fails too, and the results are kept for a retry.
  function loadRecords(): DailyRecord[] {
    try {
      return loadAllRecords()
    } catch {
      return ledgerRef.current.records
    }
  }

  const checkDay = useEffectEvent(() => {
    const from = markUnsaved(ledgerRef.current, touchedRef.current)
    const roll = rollToDay(from, getLiveSlots(), getInProgress(), getTodayDateKey(), loadRecords)
    if (roll) applyDayRoll(roll)
  })

  function retryPausedSaves() {
    const paused = pausedSaves.current
    pausedSaves.current = { settings: false, records: false }
    if (paused.settings && unsavedSettings && saveSettings(appSettings, unsavedSettings)) setUnsavedSettings(null)
    if (paused.records) requestPersist()
  }

  const reloadRecords = useEffectEvent((restoreFinished: boolean) => {
    const from = markUnsaved(ledgerRef.current, touchedRef.current)
    applyDayRoll(reloadDay(from, getLiveSlots(), getInProgress(), getTodayDateKey(), loadRecords))
    if (restoreFinished) retryPausedSaves()
  })

  // Another tab stored records: without them this tab would go on from old values and save those again.
  useEffect(() => {
    const onStorage = ({ key, newValue }: StorageEvent) => {
      // The records event can arrive before a restore has committed or rolled back.
      const restoreFinished = key === PENDING_RESTORE_KEY && newValue === null
      if (key === DAILY_RECORDS_STORAGE_KEY || restoreFinished) {
        flushSync(() => reloadRecords(restoreFinished))
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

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
    try {
      saveRecord(record)
      return true
    } catch (err) {
      if (err instanceof PendingRestoreError) pausedSaves.current.records = true
      return false
    }
  }

  const persist = useEffectEvent((reason: PersistReason) => {
    const before = ledgerRef.current
    const touched = [...touchedRef.current]
    touchedRef.current.clear()
    const live = getLiveSlots()
    const saved = saveOpenDays(before, live, touched, storeRecord, loadRecords)

    if (!saved.unsaved[saved.today]) setTargetUnsaved(false)
    else if (reason === 'settings-target') setTargetUnsaved(true)

    if (typeof reason === 'object') {
      const { completed } = reason
      const day = before.owners[completed]
      if (saved.unsaved[day]) showFailed(completed, day)
      else showSaved(completed)
    } else if (saveFeedback && saved.unsaved[before.owners[saveFeedback.exercise]]?.includes(saveFeedback.exercise)) {
      // Cancel the pending success message so it cannot reappear after a quick retry.
      showFailed(saveFeedback.exercise, before.owners[saveFeedback.exercise])
    } else {
      clearStored((day) => saved.unsaved[day] !== undefined)
    }

    const roll = rollToDay(saved, live, getInProgress(), getTodayDateKey(), loadRecords)
    if (!roll) {
      applyDayRoll({ ledger: saved, restart: outdatedExercises(saved, live, getInProgress()) })
      return
    }
    applyDayRoll(roll)
    // The finished exercise now shows the new day, so say where its result went.
    const finished = touched.find((id) => roll.restart.includes(id))
    if (finished) setLateNotice({ id: finished, startDay: before.owners[finished] })
  })

  // A tab can close as soon as the result is visible. Save before the browser paints it.
  useLayoutEffect(() => {
    if (persistRequest.id !== 0) persist(persistRequest.reason)
  }, [persistRequest])

  // An exercise still finishing an earlier day shows that day only on its own screen.
  function getProgress(id: ExerciseId): ExerciseProgress {
    const stored = isLate(id) ? ledger.slots[today] : null
    if (isTimedExercise(id)) {
      const { target, result, logged } = timed[id]
      const shown = stored
        ? { actual: stored[id].actual_sec, target: stored[id].target_sec, success: stored[id].success, finished: stored[id].actual_sec > 0 }
        : { actual: result.actualSec, target, success: result.success, finished: logged }
      return { ...shown, tomorrowTarget: tomorrowPlan.exercises[id].target, format: formatSeconds }
    }
    const { count, target, success, completed } = stored ? stored[id] : reps[id]
    return { actual: count, target, success, finished: completed, tomorrowTarget: tomorrowPlan.exercises[id].target, format: formatReps }
  }

  const showLateNotice = lateNotice !== null && lateNotice.id === view && getProgress(lateNotice.id).actual === 0

  const todayCards: TodayExerciseCard[] = enabledExerciseViews.map((id) => {
    const { actual, target, tomorrowTarget, success, finished, format } = getProgress(id)
    // Completed = target met; the recommendation follows the exercise screen's own reveal rule.
    return {
      id,
      label: EXERCISE_LABEL[id],
      actual: format(actual),
      target: format(target),
      completed: success,
      recommendationText: finished ? formatTomorrowRecommendation(tomorrowTarget, target, format) : undefined,
    }
  })

  function openNextExercise(current: ExerciseId) {
    setView(getNextExerciseView(current, enabledExerciseViews, (id) => getProgress(id).success))
  }

  function renderTimer(id: TimedExerciseId) {
    const exercise = timed[id]
    return (
      <>
        <PlankTimer
          exercise={id}
          title={TIMER_COPY[`${id}Title`]}
          elapsedMs={exercise.elapsedMs}
          targetSec={exercise.target}
          state={exercise.state}
          countdownMs={exercise.countdownMs}
          tomorrowTargetSec={tomorrowPlan.exercises[id].target}
          recommendationReasonText={getRecommendationReasonText(tomorrowPlan.exercises[id].reason, id)}
          keptResultSec={exercise.earlierResultKept ? exercise.result.actualSec : null}
          startDisabled={isOtherTimerActive(id)}
          onStart={() => startTimer(id)}
          onPause={exercise.handlePause}
          onResume={() => resumeTimer(id)}
          onCancel={exercise.handleCancel}
          onNext={() => openNextExercise(id)}
        />
        {exercise.logged && !isLate(id) && ledger.unsaved[today]?.includes(id) ? (
          <p className="timer-save-error" role="alert">{TIMER_COPY.saveFailed}</p>
        ) : null}
        {wakeLockNotice ? <div className="wake-lock-notice" role="alert">{wakeLockNotice}</div> : null}
      </>
    )
  }

  function renderRepsCounter(id: RepsExerciseId) {
    const exercise = reps[id]
    const ownFeedback = saveFeedback?.exercise === id ? saveFeedback : null
    const unsaved = ledger.unsaved[ledger.owners[id]]?.includes(id)
    return (
      <RepsCounter
        key={id}
        title={REPS_COPY[`${id}Title`]}
        idPrefix={id}
        exerciseName={EXERCISE_LABEL[id]}
        count={exercise.count}
        targetReps={exercise.target}
        showRecommendation={exercise.completed && !isLate(id)}
        tomorrowTargetReps={tomorrowPlan.exercises[id].target}
        recommendationReasonText={getRecommendationReasonText(tomorrowPlan.exercises[id].reason, id)}
        saveFeedbackText={unsaved ? SAVE_FEEDBACK.failed : ownFeedback?.text}
        saveFeedbackTone={unsaved ? 'error' : ownFeedback?.tone}
        onDoneRepsChange={exercise.handleDoneRepsChange}
        onComplete={exercise.handleComplete}
        onEditing={exercise.handleEditing}
        day={ledger.owners[id]}
      />
    )
  }

  function renderView() {
    if (isWorkoutView(view)) return isTimedExercise(view) ? renderTimer(view) : renderRepsCounter(view)
    switch (view) {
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
      case 'history': {
        let records: DailyRecord[]
        try {
          records = loadWorkoutHistoryRecords()
        } catch {
          return <p role="alert" tabIndex={-1}>{HISTORY_COPY.readFailed}</p>
        }
        return <WorkoutHistory records={records} />
      }
      case 'settings':
        return (
          <Settings
            settings={appSettings}
            exerciseTargets={ALL_EXERCISES.map((id) => ({
              id,
              label: EXERCISE_LABEL[id],
              currentTarget: getProgress(id).target,
              unit: exerciseUnit(id),
              onFinishEdit: isTimedExercise(id) || isLate(id)
                ? undefined
                : () => goalAlerts.onProgress(id, reps[id].count, reps[id].target),
              activeTarget: isTimedExercise(id) && timed[id].active && !isLate(id),
              unfinished: isTimedExercise(id) && timed[id].unfinished,
            }))}
            onToggleExercise={handleToggleExercise}
            onChangeTarget={handleSettingsTargetChange}
            onChangeCountdownSec={(value) => applySettings({ ...appSettings, countdownSec: value }, 'countdownSec')}
            day={today}
            saveFailed={unsavedSettings !== null || targetUnsaved}
            onRestored={() => window.location.reload()}
            onRecovered={retryPausedSaves}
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
          ref={mainRef}
          className={`main-content${isWorkoutView(view) ? ' main-content--workout' : ''}${isWorkoutView(view) && !swipe.zoomed ? ' main-content--swipe' : ''}`}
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
          <div ref={stageRef} className={`view-stage${isScrollableView(view) ? ' view-stage--scrollable' : ''}`}>
            {renderView()}
          </div>
          {showLateNotice ? (
            <div className="wake-lock-notice" role="status">
              {ledger.unsaved[lateNotice.startDay] ? DAY_COPY.startDayNotSaved : DAY_COPY.savedToStartDay(lateNotice.startDay)}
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
              onClick={() => {
                // Some browsers leave the input focused when tapping a tab, so finish the edit before unmount.
                if (view === 'settings' && item.tab !== view) {
                  document.querySelector<HTMLInputElement>('input[data-finish-on-tab-change]:focus')?.blur()
                }
                setView(item.tab)
              }}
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
