import { BASE_TARGETS } from '../models/exercise-result'
import { isRepsTargetMet, normalizeDumbbellGoal } from '../models/reps-counter'
import type { DailyRecord, DayType, DumbbellRecord, ExerciseRecord, PushupRecord, SquatRecord } from '../types'
import { getTodayDateKey, isValidDateKey } from '../utils/date-key'
import { assertNoPendingRestore } from './restore-status'

export const DAILY_RECORDS_STORAGE_KEY = 'daily-records'
const STORAGE_KEY = DAILY_RECORDS_STORAGE_KEY
// Later copies get a numbered suffix, so an earlier one is never replaced.
export const UNREADABLE_RECORDS_KEY = 'daily-records-unreadable'

const NEUTRAL_PUSHUP: PushupRecord = { target_reps: 15, actual_reps: 15, success: true }
const NEUTRAL_DEADHANG: ExerciseRecord = { target_sec: 30, actual_sec: 30, success: true }

function hasLocalStorage(): boolean {
  return typeof localStorage !== 'undefined'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function asExerciseRecord(value: unknown, allowMissingTarget = false): ExerciseRecord | null {
  if (!isRecord(value)) return null
  if (
    (typeof value.target_sec !== 'number' && !allowMissingTarget)
    || typeof value.actual_sec !== 'number'
    || typeof value.success !== 'boolean'
  ) {
    return null
  }

  return {
    target_sec: typeof value.target_sec === 'number' ? value.target_sec : 0,
    actual_sec: value.actual_sec,
    // Targets are at least 1 second, so a 0-second success is an unstarted exercise an older version saved wrongly.
    success: value.success && value.actual_sec > 0,
    ...(typeof value.inactive_time_ratio === 'number' ? { inactive_time_ratio: value.inactive_time_ratio } : {}),
    ...(typeof value.cancelled === 'boolean' ? { cancelled: value.cancelled } : {}),
  }
}

function asSquatRecord(value: unknown, allowMissingTarget = false): SquatRecord | null {
  if (!isRecord(value)) return null

  // v1.1 schema
  if (
    typeof value.target_reps === 'number'
    && typeof value.actual_reps === 'number'
    && typeof value.success === 'boolean'
  ) {
    return {
      target_reps: value.target_reps,
      actual_reps: value.actual_reps,
      success: value.success,
    }
  }

  // legacy schema compatibility
  if (
    typeof value.target_count === 'number'
    && typeof value.actual_count === 'number'
    && typeof value.success === 'boolean'
  ) {
    return {
      target_reps: value.target_count,
      actual_reps: value.actual_count,
      success: value.success,
    }
  }

  // A partially migrated record can still supply both numbers under different schemas.
  if (typeof value.success === 'boolean') {
    const actual = typeof value.actual_reps === 'number' ? value.actual_reps : value.actual_count
    const target = typeof value.target_reps === 'number' ? value.target_reps : value.target_count
    if (typeof actual === 'number' && (allowMissingTarget || typeof target === 'number')) {
      return {
        target_reps: typeof target === 'number' ? target : 0,
        actual_reps: actual,
        success: value.success,
      }
    }
  }

  return null
}

function asPushupRecord(value: unknown): PushupRecord | null {
  if (!isRecord(value)) return null

  if (
    typeof value.target_reps === 'number'
    && typeof value.actual_reps === 'number'
    && typeof value.success === 'boolean'
  ) {
    return {
      target_reps: value.target_reps,
      actual_reps: value.actual_reps,
      success: value.success,
    }
  }

  return null
}

function asDumbbellRecord(value: unknown): DumbbellRecord | null {
  if (!isRecord(value)) return null

  if (
    typeof value.target_reps === 'number'
    && typeof value.actual_reps === 'number'
    && typeof value.success === 'boolean'
  ) {
    return normalizeDumbbellGoal({
      target_reps: value.target_reps,
      actual_reps: value.actual_reps,
      success: value.success,
    })
  }

  return null
}

export function asDailyRecord(value: unknown, allowMissingTarget: boolean): DailyRecord | null {
  if (!isRecord(value)) return null

  const plank = asExerciseRecord(value.plank, allowMissingTarget)
  const squat = asSquatRecord(value.squat, allowMissingTarget)
  if (!plank || !squat) return null

  if (
    typeof value.date !== 'string'
    || !isValidDateKey(value.date)
    || typeof value.fatigue !== 'number'
    || typeof value.F_P !== 'number'
    || typeof value.F_S !== 'number'
  ) {
    return null
  }

  const pushup = asPushupRecord(value.pushup) ?? NEUTRAL_PUSHUP
  const deadhang = asExerciseRecord(value.deadhang) ?? NEUTRAL_DEADHANG
  const dumbbell = asDumbbellRecord(value.dumbbell)

  const rawDayType = value.day_type
  const day_type: DayType | undefined = rawDayType === 'recovery' ? 'recovery'
    : rawDayType === 'training' ? 'training'
    : undefined

  return {
    date: value.date,
    plank,
    squat,
    pushup,
    deadhang,
    dumbbell,
    fatigue: value.fatigue,
    F_P: value.F_P,
    F_S: value.F_S,
    F_U: typeof value.F_U === 'number' ? value.F_U : 0,
    F_D: typeof value.F_D === 'number' ? value.F_D : 0,
    F_DB: typeof value.F_DB === 'number' ? value.F_DB : 0,
    F_total_raw: typeof value.F_total_raw === 'number' ? value.F_total_raw : 0,
    inactive_time_ratio: typeof value.inactive_time_ratio === 'number' ? value.inactive_time_ratio : 0,
    flag_suspicious: typeof value.flag_suspicious === 'boolean' ? value.flag_suspicious : false,
    squat_completed: typeof value.squat_completed === 'boolean' ? value.squat_completed : false,
    pushup_completed: typeof value.pushup_completed === 'boolean' ? value.pushup_completed : false,
    dumbbell_completed: dumbbell !== null && value.dumbbell_completed === true,
    day_type,
  }
}

// null when the stored value is not a readable list.
function parseEntries(raw: string): unknown[] | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** Every stored entry as it is, including the ones no reader can turn into a record. */
export function readStoredEntries(): unknown[] {
  if (!hasLocalStorage()) return []

  assertNoPendingRestore()
  const raw = localStorage.getItem(STORAGE_KEY)
  return raw ? parseEntries(raw) ?? [] : []
}

function keepUnreadableCopy(raw: string): void {
  let key = UNREADABLE_RECORDS_KEY
  for (let n = 2; ; n++) {
    const copy = localStorage.getItem(key)
    if (copy === raw) return
    if (copy === null) break
    key = `${UNREADABLE_RECORDS_KEY}-${n}`
  }
  localStorage.setItem(key, raw)
}

/** The stored entries, for a caller about to write them back. Throws when an unreadable value cannot be copied first. */
export function readEntriesForUpdate(): unknown[] {
  assertNoPendingRestore()
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return []

  const entries = parseEntries(raw)
  if (entries) return entries
  keepUnreadableCopy(raw)
  return []
}

// Only the editable day and planner need fallback goals. History and backup must see the original.
function repairInvalidGoals(record: DailyRecord): void {
  // A negative goal can make logarithmic load non-finite. Repair only that goal
  // so saving another exercise still carries forward all of today's actuals.
  const invalidGoal = (goal: number) => !Number.isFinite(goal) || goal < 0
  for (const id of ['plank', 'deadhang'] as const) {
    const run = record[id]
    if (!invalidGoal(run.target_sec)) continue
    run.target_sec = BASE_TARGETS[id]
    run.success = (run.cancelled === undefined ? run.success : !run.cancelled) && run.actual_sec >= run.target_sec
  }
  for (const id of ['squat', 'pushup', 'dumbbell'] as const) {
    const set = record[id]
    if (!set || !invalidGoal(set.target_reps)) continue
    set.target_reps = BASE_TARGETS[id]
    set.success = isRepsTargetMet(set.actual_reps, set.target_reps)
  }
}

function readAll(allowMissingTarget = false): DailyRecord[] {
  const records: DailyRecord[] = []
  const partial: DailyRecord[] = []
  for (const entry of readStoredEntries()) {
    const record = asDailyRecord(entry, false)
    if (record) {
      if (!allowMissingTarget) repairInvalidGoals(record)
      records.push(record)
    } else if (allowMissingTarget) {
      const fallback = asDailyRecord(entry, true)
      if (fallback) partial.push(fallback)
    }
  }
  // History uses a partial entry only if no complete record exists for the date.
  return records.concat(partial)
}

export function entryDate(entry: unknown): string | null {
  return isRecord(entry) && typeof entry.date === 'string' ? entry.date : null
}

export function saveRecord(record: DailyRecord): void {
  if (!hasLocalStorage()) return

  // Work on the raw entries: readAll drops the ones it cannot read, and writing its result back would delete them.
  const entries = readEntriesForUpdate()
  // Update the same entry the day was opened from. Never silently discard an unreadable workout.
  const sameDate = (entry: unknown) => entryDate(entry) === record.date
  let index = entries.findIndex((entry) => sameDate(entry) && asDailyRecord(entry, false) !== null)
  if (index < 0) {
    index = entries.findIndex(sameDate)
    if (index >= 0) keepUnreadableCopy(JSON.stringify([entries[index]]))
  }
  if (index >= 0) entries[index] = record
  else entries.push(record)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
}

export function loadAllRecords(): DailyRecord[] {
  return readAll().toSorted((a, b) => a.date.localeCompare(b.date))
}

// Opening a day and exporting a backup both use the first readable copy. Keep raw duplicates for restore.
export function firstRecordPerDate(records: DailyRecord[]): DailyRecord[] {
  const days = new Map<string, DailyRecord>()
  for (const record of records) {
    if (!days.has(record.date)) days.set(record.date, record)
  }
  return [...days.values()]
}

// The history list can display actuals even when their saved target is unavailable.
export function loadWorkoutHistoryRecords(): DailyRecord[] {
  return firstRecordPerDate(readAll(true))
}

export function loadTodayRecord(): DailyRecord | null {
  const today = getTodayDateKey()
  return readAll().find((record) => record.date === today) ?? null
}

export function loadHistory(days: number): DailyRecord[] {
  return readAll()
    .toSorted((a, b) => b.date.localeCompare(a.date))
    .slice(0, days)
}
