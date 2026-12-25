import type { ExerciseId } from '../storage/settings'
import type { DailyRecord } from '../types'
import { addDaysToDateKey, getTodayDateKey, isValidDateKey } from '../utils/date-key'
import { actualOf } from './exercise-result'

export type StatsRange = 'all' | '7d' | '30d'

// Upper bound on expanded days, so a stray ancient date cannot blow up the chart.
export const MAX_SERIES_DAYS = 3650

export interface DailyStatsPoint {
  date: string
  /** Null on a calendar day without a stored record, which is not the same as a recorded 0. */
  actuals: Record<ExerciseId, number> | null
}

function toSortedRecords(records: DailyRecord[]): DailyRecord[] {
  return records.toSorted((a, b) => a.date.localeCompare(b.date))
}

export function filterRecordsByRange(
  records: DailyRecord[],
  range: StatsRange,
  todayDateKey = getTodayDateKey(),
): DailyRecord[] {
  const sorted = toSortedRecords(records)
  if (range === 'all') return sorted

  const lowerBound = rangeStartDateKey(range, todayDateKey)

  return sorted.filter((record) => record.date >= lowerBound && record.date <= todayDateKey)
}

function perExercise(read: (id: ExerciseId) => number): Record<ExerciseId, number> {
  return {
    plank: read('plank'),
    squat: read('squat'),
    pushup: read('pushup'),
    deadhang: read('deadhang'),
    dumbbell: read('dumbbell'),
  }
}

export function computeWorkoutTotals(records: DailyRecord[]): Record<ExerciseId, number> {
  return perExercise((id) => records.reduce((total, record) => total + actualOf(record, id), 0))
}

function rangeStartDateKey(range: Exclude<StatsRange, 'all'>, todayDateKey: string): string {
  const days = range === '7d' ? 7 : 30
  return addDaysToDateKey(todayDateKey, -(days - 1))
}

/**
 * One point per calendar day: 7d/30d span the whole range ending today,
 * 'all' spans the first through the last stored record, capped at MAX_SERIES_DAYS.
 * Records with malformed or future dates are skipped.
 */
export function buildDailyStatsSeries(
  records: DailyRecord[],
  range: StatsRange = 'all',
  todayDateKey = getTodayDateKey(),
): DailyStatsPoint[] {
  // Future-dated records (wrong clock, imported backup) are not charted; they would push
  // every real day out of the capped 'all' window.
  const inRange = filterRecordsByRange(records, range, todayDateKey)
    .filter((record) => isValidDateKey(record.date) && record.date <= todayDateKey)
  if (range === 'all' && inRange.length === 0) return []

  const byDate = new Map(inRange.map((record) => [record.date, record]))
  const end = range === 'all' ? inRange[inRange.length - 1].date : todayDateKey
  const earliest = addDaysToDateKey(end, -(MAX_SERIES_DAYS - 1))
  const first = range === 'all' ? inRange[0].date : rangeStartDateKey(range, todayDateKey)
  const start = first < earliest ? earliest : first

  const series: DailyStatsPoint[] = []
  for (let date = start; date <= end; date = addDaysToDateKey(date, 1)) {
    const record = byDate.get(date)
    series.push({ date, actuals: record ? perExercise((id) => actualOf(record, id)) : null })
  }
  return series
}
