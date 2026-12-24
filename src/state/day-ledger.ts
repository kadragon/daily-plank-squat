import { isRepsTargetMet } from '../models/reps-counter'
import { ALL_EXERCISES, type ExerciseId } from '../storage/settings'
import type { DailyRecord, ExerciseRecord } from '../types'
import { buildDailyRecord, type DaySlots, type RepsResult } from './build-daily-record'
import { createDayState, type InitialAppState } from './initial-state'

/**
 * Which day each exercise is being recorded for. An exercise still in progress at midnight keeps the day it
 * started on while the others move to the new day, so two days can be open at once.
 */
export interface DayLedger {
  today: string
  records: DailyRecord[]
  /** Fatigue planned for today, shown until today has a record. */
  plannedFatigue: number
  owners: Record<ExerciseId, string>
  /** Per open day, the values of the exercises recorded for another day right now. */
  slots: Record<string, DaySlots>
  /** Days whose values could not be stored yet; the next save retries them. */
  unsaved: string[]
  /** Days whose stored fatigue predates a result saved for an earlier day; the next save retries them. */
  staleFatigue: string[]
}

function timedSlot(target: number, actual: number, reachedTarget: boolean, inactiveTimeRatio: number): Required<ExerciseRecord> {
  return {
    target_sec: target,
    actual_sec: actual,
    success: reachedTarget && actual >= target,
    inactive_time_ratio: inactiveTimeRatio,
    cancelled: actual > 0 && !reachedTarget,
  }
}

function slotsFromState(state: InitialAppState): DaySlots {
  return {
    plank: timedSlot(state.plankTargetSec, state.plankActualSec, state.plankSuccess, state.plankInactiveTimeRatio),
    squat: { target: state.squatTargetReps, count: state.squatActualReps, success: state.squatSuccess, completed: state.squatCompleted },
    pushup: { target: state.pushupTargetReps, count: state.pushupActualReps, success: state.pushupSuccess, completed: state.pushupCompleted },
    deadhang: timedSlot(state.deadhangTargetSec, state.deadhangActualSec, state.deadhangSuccess, state.deadhangInactiveTimeRatio),
    dumbbell: { target: state.dumbbellTargetReps, count: state.dumbbellActualReps, success: state.dumbbellSuccess, completed: state.dumbbellCompleted },
  }
}

export function createDayLedger(state: InitialAppState): DayLedger {
  const { today } = state
  return {
    today,
    records: state.summary.records,
    plannedFatigue: state.fatigue,
    owners: { plank: today, squat: today, pushup: today, deadhang: today, dumbbell: today },
    slots: { [today]: slotsFromState(state) },
    unsaved: [],
    staleFatigue: [],
  }
}

/** The values of one open day: live for the exercises recorded for it, kept for the others. */
export function slotsForDay(ledger: DayLedger, date: string, live: DaySlots): DaySlots {
  const kept = ledger.slots[date] ?? live
  const pick = <K extends ExerciseId>(id: K): DaySlots[K] => (ledger.owners[id] === date ? live[id] : kept[id])
  return {
    plank: pick('plank'),
    squat: pick('squat'),
    pushup: pick('pushup'),
    deadhang: pick('deadhang'),
    dumbbell: pick('dumbbell'),
  }
}

export interface DayRoll {
  ledger: DayLedger
  /** Exercises that must restart from their values in `ledger.slots[ledger.today]`. */
  restart: ExerciseId[]
}

/** Moves every exercise that is not in progress to `today`; null when all of them are already there. */
export function rollToDay(
  ledger: DayLedger,
  live: DaySlots,
  inProgress: Record<ExerciseId, boolean>,
  today: string,
  loadRecords: () => DailyRecord[],
): DayRoll | null {
  const moved = ALL_EXERCISES.filter((id) => ledger.owners[id] !== today && !inProgress[id])
  if (today === ledger.today && moved.length === 0) return null

  const records = ledger.unsaved.toSorted().reduce(
    (known, date) => buildDailyRecord({ today: date, records: known, ...slotsForDay(ledger, date, live) }).records,
    loadRecords(),
  )
  // Until today has a record its targets are only a plan, which a result just saved for an earlier day changes.
  const replan = today !== ledger.today || !records.some((record) => record.date === today)
  const state = createDayState(records, today)

  const owners = { ...ledger.owners }
  for (const id of moved) owners[id] = today
  const openDays = new Set([...Object.values(owners), ...ledger.unsaved])
  const slots: Record<string, DaySlots> = {}
  for (const date of openDays) slots[date] = slotsForDay(ledger, date, live)
  slots[today] = replan ? slotsFromState(state) : slotsForDay(ledger, today, live)

  return {
    ledger: { ...ledger, today, records, plannedFatigue: state.fatigue, owners, slots },
    restart: replan ? ALL_EXERCISES.filter((id) => !inProgress[id]) : moved,
  }
}

/** Saves the days the touched exercises belong to, plus the days an earlier save failed for. */
export function saveOpenDays(
  ledger: DayLedger,
  live: DaySlots,
  touched: Iterable<ExerciseId>,
  save: (record: DailyRecord) => boolean,
  loadRecords: () => DailyRecord[],
): DayLedger {
  const slots = { ...ledger.slots }
  const unsaved: string[] = []
  let records = ledger.records

  function write(date: string) {
    slots[date] = slotsForDay(ledger, date, live)
    const built = buildDailyRecord({ today: date, records, ...slots[date] })
    if (save(built.record)) records = built.records
    else unsaved.push(date)
  }

  const dates = new Set([...ledger.unsaved, ...Array.from(touched, (id) => ledger.owners[id])])
  for (const date of [...dates].toSorted()) write(date)

  // A result saved for an earlier day changes the fatigue stored with today's record. Nothing was done for that
  // record here, so both its results and the days before it come from storage: another window may have saved newer ones.
  const stale = new Set(ledger.staleFatigue)
  if (records !== ledger.records) stale.add(ledger.today)
  const staleFatigue = [...stale].toSorted().filter((date) => {
    if (dates.has(date)) return false
    const stored = loadRecords()
    if (!stored.some((record) => record.date === date)) return false
    const built = buildDailyRecord({ today: date, records: stored, ...slotsFromState(createDayState(stored, date)) })
    if (!save(built.record)) return true
    records = built.records
    return false
  })

  return { ...ledger, records, slots, unsaved, staleFatigue }
}

/** Changes today's target of an exercise whose live values still belong to an earlier day. */
export function setTodayTarget(ledger: DayLedger, id: ExerciseId, target: number): DayLedger {
  const slots = ledger.slots[ledger.today]
  const next = id === 'plank' || id === 'deadhang'
    ? { ...slots, [id]: timedSlot(target, slots[id].actual_sec, slots[id].actual_sec > 0 && !slots[id].cancelled, slots[id].inactive_time_ratio) }
    : { ...slots, [id]: withRepsTarget(slots[id], target) }
  return {
    ...ledger,
    slots: { ...ledger.slots, [ledger.today]: next },
    unsaved: ledger.unsaved.includes(ledger.today) ? ledger.unsaved : [...ledger.unsaved, ledger.today],
  }
}

function withRepsTarget(slot: RepsResult, target: number): RepsResult {
  return { ...slot, target, success: isRepsTargetMet(slot.count, target) }
}
