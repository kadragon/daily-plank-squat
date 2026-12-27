import { isRepsTargetMet } from '../models/reps-counter'
import { comparisonRatio } from '../storage/backup'
import { ALL_EXERCISES, isTimedExercise, type ExerciseId } from '../storage/settings'
import type { DailyRecord } from '../types'
import { buildDailyRecord, type DaySlots, type RepsResult } from './build-daily-record'
import { createDayState, timedSlot } from './day-state'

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
  /** Per day, the exercises whose values could not be stored yet; the next save retries them. */
  unsaved: Record<string, ExerciseId[]>
  /** Days whose stored fatigue predates a result saved for an earlier day; the next save retries them. */
  staleFatigue: string[]
}

export function createDayLedger(records: DailyRecord[], today: string): DayLedger {
  const { slots, fatigue } = createDayState(records, today)
  return {
    today,
    records,
    plannedFatigue: fatigue,
    owners: { plank: today, squat: today, pushup: today, deadhang: today, dumbbell: today },
    slots: { [today]: slots },
    unsaved: {},
    staleFatigue: [],
  }
}

/** Marks changed exercises as not stored yet, each for the day it is being recorded for. */
export function markUnsaved(ledger: DayLedger, changed: Iterable<ExerciseId>): DayLedger {
  const unsaved = { ...ledger.unsaved }
  for (const id of changed) addUnsaved(unsaved, ledger.owners[id], id)
  return { ...ledger, unsaved }
}

function addUnsaved(unsaved: DayLedger['unsaved'], date: string, id: ExerciseId) {
  unsaved[date] = [...new Set([...(unsaved[date] ?? []), id])]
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

/** The values to store for a day: this window's for its unsaved exercises, the stored ones for the others. */
function mergedSlots(ledger: DayLedger, date: string, live: DaySlots, stored: DailyRecord[]): DaySlots {
  const own = slotsForDay(ledger, date, live)
  if (!stored.some((record) => record.date === date)) return own
  const kept = createDayState(stored, date).slots
  return { ...kept, ...Object.fromEntries((ledger.unsaved[date] ?? []).map((id) => [id, own[id]])) }
}

function sameValues(a: DaySlots, b: DaySlots, id: ExerciseId): boolean {
  if (!isTimedExercise(id)) {
    return a[id].count === b[id].count && a[id].target === b[id].target
      && a[id].success === b[id].success && a[id].completed === b[id].completed
  }
  if (a[id].actual_sec !== b[id].actual_sec || a[id].target_sec !== b[id].target_sec) return false
  // A run cancelled within its first second is logged live, but opens as not started.
  if (a[id].actual_sec === 0) return true
  return a[id].success === b[id].success && a[id].cancelled === b[id].cancelled
    && comparisonRatio(a[id].inactive_time_ratio) === comparisonRatio(b[id].inactive_time_ratio)
}

/** Exercises of today that show other values than the ledger holds, because another window saved newer ones. */
export function outdatedExercises(ledger: DayLedger, live: DaySlots, inProgress: Record<ExerciseId, boolean>): ExerciseId[] {
  return ALL_EXERCISES.filter((id) => ledger.owners[id] === ledger.today
    // Reps are saved as they are counted, so only an unfinished hold has values that storage does not know.
    && !(isTimedExercise(id) && inProgress[id])
    && !sameValues(live, ledger.slots[ledger.today], id))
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
  const moved = movedExercises(ledger, inProgress, today)
  return today === ledger.today && moved.length === 0 ? null : reloadDay(ledger, live, inProgress, today, loadRecords)
}

function movedExercises(ledger: DayLedger, inProgress: Record<ExerciseId, boolean>, today: string): ExerciseId[] {
  return ALL_EXERCISES.filter((id) => ledger.owners[id] !== today && !inProgress[id])
}

/** Opens `today` from the stored records, keeping what is in progress or not stored yet. */
export function reloadDay(
  ledger: DayLedger,
  live: DaySlots,
  inProgress: Record<ExerciseId, boolean>,
  today: string,
  loadRecords: () => DailyRecord[],
): DayRoll {
  const moved = movedExercises(ledger, inProgress, today)
  const records = Object.keys(ledger.unsaved).toSorted().reduce(
    (known, date) => buildDailyRecord({ today: date, records: known, ...mergedSlots(ledger, date, live, known) }).records,
    loadRecords(),
  )
  // Until today has a record its targets are only a plan, which a result just saved for an earlier day changes.
  const replan = today !== ledger.today || !records.some((record) => record.date === today)
  const state = createDayState(records, today)

  const owners = { ...ledger.owners }
  for (const id of moved) owners[id] = today
  const openDays = new Set([...Object.values(owners), ...Object.keys(ledger.unsaved)])
  const slots: Record<string, DaySlots> = {}
  for (const date of openDays) slots[date] = slotsForDay(ledger, date, live)
  slots[today] = state.slots

  const restart = replan
    ? ALL_EXERCISES.filter((id) => !inProgress[id])
    : [...moved, ...outdatedExercises({ ...ledger, today, slots }, live, inProgress)]
  return { ledger: { ...ledger, today, records, plannedFatigue: state.fatigue, owners, slots }, restart }
}

/** Saves the touched exercises to the days they belong to, plus the ones an earlier save failed for. */
export function saveOpenDays(
  ledger: DayLedger,
  live: DaySlots,
  touched: Iterable<ExerciseId>,
  save: (record: DailyRecord) => boolean,
  loadRecords: () => DailyRecord[],
): DayLedger {
  const pending = markUnsaved(ledger, touched)
  const slots = { ...ledger.slots }
  const unsaved = { ...pending.unsaved }
  let records = ledger.records

  // Another tab may have updated storage, but it cannot know about this tab's failed saves.
  const failed = new Map<string, DailyRecord>()
  function currentRecords() {
    const stored = loadRecords()
    if (failed.size === 0) return stored
    return [...stored.filter(({ date }) => !failed.has(date)), ...failed.values()]
  }

  function write(date: string) {
    const stored = currentRecords()
    slots[date] = mergedSlots(pending, date, live, stored)
    const built = buildDailyRecord({ today: date, records: stored, ...slots[date] })
    if (!save(built.record)) {
      failed.set(date, built.record)
      return
    }
    records = built.records
    delete unsaved[date]
  }

  const dates = Object.keys(pending.unsaved)
  for (const date of dates.toSorted()) write(date)

  // Saving an earlier day can also change the fatigue of an untouched workout today.
  const stale = new Set(ledger.staleFatigue)
  if (records !== ledger.records) stale.add(ledger.today)
  const staleFatigue = [...stale].toSorted().filter((date) => {
    if (dates.includes(date)) return false
    const stored = currentRecords()
    if (!stored.some((record) => record.date === date)) return false
    const built = buildDailyRecord({ today: date, records: stored, ...createDayState(stored, date).slots })
    if (!save(built.record)) return true
    records = built.records
    return false
  })

  return { ...ledger, records, slots, unsaved, staleFatigue }
}

/** Changes today's target of an exercise whose live values still belong to an earlier day. */
export function setTodayTarget(ledger: DayLedger, id: ExerciseId, target: number): DayLedger {
  const slots = ledger.slots[ledger.today]
  const next = isTimedExercise(id)
    ? { ...slots, [id]: timedSlot(target, slots[id].actual_sec, slots[id].actual_sec > 0 && !slots[id].cancelled, slots[id].inactive_time_ratio) }
    : { ...slots, [id]: withRepsTarget(slots[id], target) }
  const unsaved = { ...ledger.unsaved }
  addUnsaved(unsaved, ledger.today, id)
  return { ...ledger, slots: { ...ledger.slots, [ledger.today]: next }, unsaved }
}

function withRepsTarget(slot: RepsResult, target: number): RepsResult {
  return { ...slot, target, success: isRepsTargetMet(slot.count, target) }
}
