import { normalizeDumbbellGoal } from '../models/reps-counter'
import type { DailyRecord, DayType, DumbbellRecord, ExerciseRecord, SquatRecord } from '../types'
import { isValidDateKey, toLocalDateKey } from '../utils/date-key'
import {
  asDailyRecord,
  DAILY_RECORDS_STORAGE_KEY,
  entryDate,
  readEntriesForUpdate,
  readStoredEntries,
} from './daily-record'
import { PENDING_RESTORE_KEY, PendingRestoreError } from './restore-status'
import { ALL_EXERCISES, loadSettings, SETTINGS_STORAGE_KEY, type AppSettings, type ExerciseId } from './settings'

export const BACKUP_SCHEMA_VERSION = 1
export const BACKUP_APP_ID = 'daily-plank-squat'
export const PRE_RESTORE_BACKUP_KEY = 'pre-restore-backup'

export interface BackupFile {
  schema_version: typeof BACKUP_SCHEMA_VERSION
  app: typeof BACKUP_APP_ID
  exported_at: string
  records: DailyRecord[]
  settings: AppSettings
}

export type ParseBackupResult = { ok: true, backup: BackupFile } | { ok: false, error: string }

export interface RestoreConflict {
  date: string
  // A missing target reads as 0; null when the stored entry cannot be shown at all.
  existing: DailyRecord | null
  stored: (DailyRecord | null)[]
  incoming: DailyRecord
}

export interface RestorePreview {
  newDates: string[]
  identicalDates: string[]
  conflicts: RestoreConflict[]
  settingsChanged: boolean
}

export type ConflictChoice = 'keep' | 'replace'

export interface RestoreOptions {
  // Dates missing from this map keep the existing record.
  conflicts: Record<string, ConflictChoice>
  includeSettings: boolean
}

class BackupValidationError extends Error {}
export class StaleRestorePreviewError extends Error {}

function fail(message: string): never {
  throw new BackupValidationError(message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readCount(value: unknown, path: string, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) {
    fail(`${path} must be a number between 0 and ${max}`)
  }
  return value
}

function readBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(`${path} must be a boolean`)
  return value
}

function readObject(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(`${path} must be an object`)
  return value
}

function readSecondsRecord(value: unknown, path: string): ExerciseRecord {
  const obj = readObject(value, path)
  const actualSec = readCount(obj.actual_sec, `${path}.actual_sec`)
  return {
    target_sec: readCount(obj.target_sec, `${path}.target_sec`),
    actual_sec: actualSec,
    // Same correction as daily-record.ts, so an older backup does not conflict with the corrected record.
    success: readBoolean(obj.success, `${path}.success`) && actualSec > 0,
    ...(obj.inactive_time_ratio !== undefined
      ? { inactive_time_ratio: readCount(obj.inactive_time_ratio, `${path}.inactive_time_ratio`, 1) }
      : {}),
    ...(obj.cancelled !== undefined ? { cancelled: readBoolean(obj.cancelled, `${path}.cancelled`) } : {}),
  }
}

function readRepsRecord(value: unknown, path: string): SquatRecord {
  const obj = readObject(value, path)
  return {
    target_reps: readCount(obj.target_reps, `${path}.target_reps`),
    actual_reps: readCount(obj.actual_reps, `${path}.actual_reps`),
    success: readBoolean(obj.success, `${path}.success`),
  }
}

function readDailyRecord(value: unknown, path: string): DailyRecord {
  const obj = readObject(value, path)
  if (typeof obj.date !== 'string' || !isValidDateKey(obj.date)) fail(`${path}.date must be a valid YYYY-MM-DD date`)

  let day_type: DayType | undefined
  if (obj.day_type !== undefined) {
    if (obj.day_type !== 'training' && obj.day_type !== 'recovery') fail(`${path}.day_type is not recognized`)
    day_type = obj.day_type
  }

  const dumbbell: DumbbellRecord | null = obj.dumbbell === null
    ? null
    : normalizeDumbbellGoal(readRepsRecord(obj.dumbbell, `${path}.dumbbell`))

  // Key order mirrors daily-record.ts so serialized records compare byte-for-byte.
  return {
    date: obj.date,
    plank: readSecondsRecord(obj.plank, `${path}.plank`),
    squat: readRepsRecord(obj.squat, `${path}.squat`),
    pushup: readRepsRecord(obj.pushup, `${path}.pushup`),
    deadhang: readSecondsRecord(obj.deadhang, `${path}.deadhang`),
    dumbbell,
    fatigue: readCount(obj.fatigue, `${path}.fatigue`, 1),
    F_P: readCount(obj.F_P, `${path}.F_P`),
    F_S: readCount(obj.F_S, `${path}.F_S`),
    F_U: readCount(obj.F_U, `${path}.F_U`),
    F_D: readCount(obj.F_D, `${path}.F_D`),
    F_DB: readCount(obj.F_DB, `${path}.F_DB`),
    F_total_raw: readCount(obj.F_total_raw, `${path}.F_total_raw`),
    inactive_time_ratio: readCount(obj.inactive_time_ratio, `${path}.inactive_time_ratio`, 1),
    flag_suspicious: readBoolean(obj.flag_suspicious, `${path}.flag_suspicious`),
    squat_completed: readBoolean(obj.squat_completed, `${path}.squat_completed`),
    pushup_completed: readBoolean(obj.pushup_completed, `${path}.pushup_completed`),
    dumbbell_completed: readBoolean(obj.dumbbell_completed, `${path}.dumbbell_completed`) && dumbbell !== null,
    day_type,
  }
}

function readSettings(value: unknown): AppSettings {
  const obj = readObject(value, 'settings')
  const exercisesRaw = readObject(obj.exercises, 'settings.exercises')
  const exercises = {} as Record<ExerciseId, { enabled: boolean }>
  for (const id of ALL_EXERCISES) {
    const entry = readObject(exercisesRaw[id], `settings.exercises.${id}`)
    exercises[id] = { enabled: readBoolean(entry.enabled, `settings.exercises.${id}.enabled`) }
  }
  const countdownSec = readCount(obj.countdownSec, 'settings.countdownSec', 10)
  if (!Number.isInteger(countdownSec)) fail('settings.countdownSec must be an integer')
  return { exercises, countdownSec }
}

function readBackup(value: unknown): BackupFile {
  const obj = readObject(value, 'backup')
  if (obj.app !== BACKUP_APP_ID) fail('not a daily-plank-squat backup file')
  if (typeof obj.schema_version !== 'number') fail('schema_version must be a number')
  if (obj.schema_version !== BACKUP_SCHEMA_VERSION) fail(`unsupported schema_version: ${obj.schema_version}`)
  if (typeof obj.exported_at !== 'string' || Number.isNaN(Date.parse(obj.exported_at))) {
    fail('exported_at must be an ISO date-time string')
  }
  if (!Array.isArray(obj.records)) fail('records must be an array')

  const seen = new Set<string>()
  const records = obj.records.map((item, index) => {
    const record = readDailyRecord(item, `records[${index}]`)
    if (seen.has(record.date)) fail(`records contain duplicate date ${record.date}`)
    seen.add(record.date)
    return record
  })

  return {
    schema_version: BACKUP_SCHEMA_VERSION,
    app: BACKUP_APP_ID,
    exported_at: obj.exported_at,
    records: records.toSorted((a, b) => a.date.localeCompare(b.date)),
    settings: readSettings(obj.settings),
  }
}

// Restored trackers multiply and divide ratios by elapsed milliseconds.
// Ignore roundoff below 12 decimal places only in comparisons, not stored data.
export function comparisonRatio(ratio: number): number {
  return Number(ratio.toFixed(12))
}

/** A timed exercise as restore compares it: fields an older record lacks get the values the app would write. */
export function comparableTimedExercise(record: DailyRecord, key: 'plank' | 'deadhang'): Required<ExerciseRecord> {
  const exercise = record[key]
  const logged = exercise.success || exercise.actual_sec > 0
  return {
    target_sec: exercise.target_sec,
    actual_sec: exercise.actual_sec,
    success: exercise.success,
    inactive_time_ratio: comparisonRatio(exercise.inactive_time_ratio ?? (logged ? record.inactive_time_ratio : 0)),
    cancelled: exercise.cancelled ?? (logged && !exercise.success),
  }
}

function canonicalRecord(record: DailyRecord): string {
  try {
    const normalized = readDailyRecord(record, 'record')
    // Match restored write defaults without changing imported or stored records.
    for (const key of ['plank', 'deadhang'] as const) normalized[key] = comparableTimedExercise(normalized, key)
    normalized.inactive_time_ratio = comparisonRatio(normalized.inactive_time_ratio)
    return JSON.stringify(normalized)
  } catch {
    // Legacy stored records may predate strict validation; compare them as-is.
    return JSON.stringify(record)
  }
}

export interface BackupExport {
  backup: BackupFile
  // Stored entries that would fail import validation are left out so every export restores; null for one without a date.
  skippedDates: (string | null)[]
}

export function exportBackup(now = new Date()): BackupExport {
  const records: DailyRecord[] = []
  const skippedDates: (string | null)[] = []
  const entries = readStoredEntries().toSorted((a, b) => (entryDate(a) ?? '').localeCompare(entryDate(b) ?? ''))
  for (const entry of entries) {
    try {
      const record = readDailyRecord(asDailyRecord(entry, false), 'record')
      // Import requires unique dates. The sorted list keeps the first readable entry, as opening a day does.
      if (records.at(-1)?.date === record.date) skippedDates.push(record.date)
      else records.push(record)
    } catch {
      skippedDates.push(entryDate(entry))
    }
  }

  return {
    backup: {
      schema_version: BACKUP_SCHEMA_VERSION,
      app: BACKUP_APP_ID,
      exported_at: now.toISOString(),
      records,
      settings: loadSettings(),
    },
    skippedDates,
  }
}

export function createBackup(now = new Date()): BackupFile {
  return exportBackup(now).backup
}

export function serializeBackup(backup: BackupFile): string {
  return JSON.stringify(backup, null, 2)
}

// Local calendar date of the export, matching how records are keyed.
export function backupDateKey(backup: BackupFile): string {
  return toLocalDateKey(new Date(backup.exported_at))
}

export function backupFileName(backup: BackupFile): string {
  return `daily-plank-squat-backup-${backupDateKey(backup)}.json`
}

export function parseBackup(text: string): ParseBackupResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'file is not valid JSON' }
  }
  try {
    return { ok: true, backup: readBackup(raw) }
  } catch (err) {
    if (err instanceof BackupValidationError) return { ok: false, error: err.message }
    throw err
  }
}

function matchesStoredEntry(entry: unknown, incoming: DailyRecord): boolean {
  // Read strictly: a missing target must not pass for a target of 0.
  const existing = asDailyRecord(entry, false)
  return existing !== null && canonicalRecord(existing) === canonicalRecord(incoming)
}

// The file object survives from preview to confirmation. Keep the comparison data out of exported JSON.
const previewed = new WeakMap<BackupFile, { conflicts: Map<string, string>, settings: string }>()

export function previewRestore(backup: BackupFile): RestorePreview {
  const entries = readStoredEntries()
  const settings = JSON.stringify(loadSettings())
  const conflicts = new Map<string, string>()
  const preview: RestorePreview = {
    newDates: [],
    identicalDates: [],
    conflicts: [],
    settingsChanged: settings !== JSON.stringify(backup.settings),
  }

  for (const incoming of backup.records) {
    const stored = entries.filter((entry) => entryDate(entry) === incoming.date)
    const differing = stored.findIndex((entry) => !matchesStoredEntry(entry, incoming))
    if (stored.length === 0) {
      preview.newDates.push(incoming.date)
    } else if (differing < 0) {
      preview.identicalDates.push(incoming.date)
    } else {
      conflicts.set(incoming.date, JSON.stringify(stored))
      // Replacing a date removes every copy, including readable ones behind a damaged entry.
      const copies = stored.map((entry) => asDailyRecord(entry, true))
      preview.conflicts.push({ date: incoming.date, existing: copies[differing], stored: copies, incoming })
    }
  }

  previewed.set(backup, { conflicts, settings })
  return preview
}

export function applyRestore(backup: BackupFile, options: RestoreOptions, now = new Date()): void {
  const previousRecords = localStorage.getItem(DAILY_RECORDS_STORAGE_KEY)
  const previousSettings = localStorage.getItem(SETTINGS_STORAGE_KEY)

  // Work on the raw entries, so the ones that cannot be read as records are written back too.
  const stored = readEntriesForUpdate()
  const storedDates = new Set(stored.map(entryDate))

  // A choice to replace what was shown does not cover newer data from another tab.
  const seen = previewed.get(backup)
  if (seen) {
    // A new or identical date could now need a choice the preview never offered.
    const incoming = new Map(backup.records.map((record) => [record.date, record]))
    for (const entry of stored) {
      const date = entryDate(entry)
      if (!date || seen.conflicts.has(date)) continue
      const record = incoming.get(date)
      if (record && !matchesStoredEntry(entry, record)) {
        throw new StaleRestorePreviewError('New conflict after restore preview')
      }
    }
    for (const [date, shown] of seen.conflicts) {
      // Keep follows newer local edits, but never imports a backup the user declined.
      if (options.conflicts[date] !== 'replace' && storedDates.has(date)) continue
      const current = stored.filter((entry) => entryDate(entry) === date)
      if (JSON.stringify(current) !== shown) throw new StaleRestorePreviewError('Workout changed after restore preview')
    }
    if (options.includeSettings && JSON.stringify(loadSettings()) !== seen.settings) {
      throw new StaleRestorePreviewError('Settings changed after restore preview')
    }
  }

  const written = backup.records.filter(({ date }) => !storedDates.has(date) || options.conflicts[date] === 'replace')
  const writtenDates = new Set<string | null>(written.map((record) => record.date))
  const entries = [...stored.filter((entry) => !writtenDates.has(entryDate(entry))), ...written]
  const records = JSON.stringify(entries)
  const savedAt = now.toISOString()
  localStorage.setItem(PRE_RESTORE_BACKUP_KEY, JSON.stringify({
    saved_at: savedAt,
    [DAILY_RECORDS_STORAGE_KEY]: previousRecords,
    [SETTINGS_STORAGE_KEY]: previousSettings,
  }))

  if (!options.includeSettings) {
    localStorage.setItem(DAILY_RECORDS_STORAGE_KEY, records)
    return
  }

  // Reserve recovery before either write. A quota error may prevent any further setItem.
  localStorage.setItem(PENDING_RESTORE_KEY, savedAt)
  try {
    localStorage.setItem(DAILY_RECORDS_STORAGE_KEY, records)
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(backup.settings))
    localStorage.removeItem(PENDING_RESTORE_KEY)
  } catch (err) {
    try {
      recoverPendingRestore()
    } catch (cause) {
      throw new PendingRestoreError('Could not roll back restore', { cause })
    }
    throw err
  }
}

export function recoverPendingRestore(): void {
  const pending = localStorage.getItem(PENDING_RESTORE_KEY)
  if (pending === null) return

  const snapshot = readObject(JSON.parse(localStorage.getItem(PRE_RESTORE_BACKUP_KEY) ?? 'null'), 'snapshot')
  const records = snapshot[DAILY_RECORDS_STORAGE_KEY]
  const settings = snapshot[SETTINGS_STORAGE_KEY]
  if (snapshot.saved_at !== pending ||
    (records !== null && typeof records !== 'string') ||
    (settings !== null && typeof settings !== 'string')) {
    throw new Error('Invalid pre-restore snapshot')
  }

  restoreRaw(DAILY_RECORDS_STORAGE_KEY, records)
  restoreRaw(SETTINGS_STORAGE_KEY, settings)
  localStorage.removeItem(PENDING_RESTORE_KEY)
}

function restoreRaw(key: string, value: string | null): void {
  if (localStorage.getItem(key) === value) return
  if (value === null) localStorage.removeItem(key)
  else localStorage.setItem(key, value)
}
