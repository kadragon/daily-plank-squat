import { useEffect, useRef, useState } from 'react'
import {
  applyRestore,
  backupDateKey,
  backupFileName,
  type BackupExport,
  type BackupFile,
  comparableTimedExercise,
  type ConflictChoice,
  exportBackup,
  parseBackup,
  previewRestore,
  recoverPendingRestore,
  type RestorePreview,
  serializeBackup,
  StaleRestorePreviewError,
} from '../storage/backup'
import { hasPendingRestore, PendingRestoreError, PENDING_RESTORE_KEY } from '../storage/restore-status'
import { BACKUP_COPY, DAY_TYPE_LABEL, EXERCISE_LABEL, HISTORY_COPY, formatExerciseValue } from '../locales/ko'
import { exerciseResult } from '../models/exercise-result'
import type { ExerciseId } from '../storage/settings'
import type { DailyRecord } from '../types'

interface BackupRestoreProps {
  onRestored: () => void
  onRecovered?: () => void
  downloadFile?: (fileName: string, contents: string) => void
}

interface PendingRestore {
  backup: BackupFile
  preview: RestorePreview
  choices: Record<string, ConflictChoice>
  includeSettings: boolean
}

function downloadViaBlob(fileName: string, contents: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  // Safari ignores clicks on detached anchors and aborts downloads whose URL is revoked immediately.
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function yesNo(value: boolean): string {
  return value ? BACKUP_COPY.yes : BACKUP_COPY.no
}

function exerciseParts(record: DailyRecord, id: ExerciseId): string[] {
  const name = EXERCISE_LABEL[id]
  const result = exerciseResult(record, id)
  if (!result) return [BACKUP_COPY.none(name)]
  return [
    BACKUP_COPY.actual(name, formatExerciseValue(id, result.actual)),
    result.target > 0 ? BACKUP_COPY.target(name, formatExerciseValue(id, result.target)) : HISTORY_COPY.entry(name, HISTORY_COPY.unknownGoal),
    BACKUP_COPY.success(name, yesNo(result.success)),
  ]
}

// The leading three parts are the main summary; the rest cover the other stored, non-derived fields except how a timed run went (differingRunParts).
function recordParts(record: DailyRecord): string[] {
  const main = (['plank', 'squat', 'pushup'] as const).map((id) => exerciseParts(record, id))
  return [
    ...main.map(([actual]) => actual),
    ...main.flatMap(([, ...rest]) => rest),
    ...exerciseParts(record, 'deadhang'),
    ...exerciseParts(record, 'dumbbell'),
    ...(['squat', 'pushup', 'dumbbell'] as const).map((id) => BACKUP_COPY.done(EXERCISE_LABEL[id], yesNo(record[`${id}_completed`]))),
    BACKUP_COPY.dayType(DAY_TYPE_LABEL[record.day_type ?? 'training']),
    BACKUP_COPY.flagged(yesNo(record.flag_suspicious)),
  ]
}

// The fewest decimals that tell two different ratios apart; restore ignores differences below 12 ratio decimals.
function distinctPercent(ratio: number, other: number): string {
  let digits = 0
  while (digits < 10 && (ratio * 100).toFixed(digits) === (other * 100).toFixed(digits)) digits++
  return (ratio * 100).toFixed(digits)
}

// How a timed run went, listed only where it differs from the other record.
function differingRunParts(record: DailyRecord, other: DailyRecord): string[] {
  return (['plank', 'deadhang'] as const).flatMap((key) => {
    const run = comparableTimedExercise(record, key)
    const otherRun = comparableTimedExercise(other, key)
    const parts: string[] = []
    // When success differs too, that part already tells the runs apart.
    if (run.cancelled !== otherRun.cancelled && run.success === otherRun.success) {
      parts.push(BACKUP_COPY.cancelled(EXERCISE_LABEL[key], yesNo(run.cancelled)))
    }
    if (run.inactive_time_ratio !== otherRun.inactive_time_ratio) {
      parts.push(BACKUP_COPY.inactiveTime(EXERCISE_LABEL[key], distinctPercent(run.inactive_time_ratio, otherRun.inactive_time_ratio)))
    }
    return parts
  })
}

// Show only the parts that differ; when only derived fields (fatigue) differ, fall back to the main summary.
function describeConflict(record: DailyRecord | null, others: (DailyRecord | null)[]): string {
  if (!record) return BACKUP_COPY.unreadableRecord
  const parts = recordParts(record)
  const differing = new Set<string>()
  for (const other of others) {
    if (!other) continue
    const otherParts = recordParts(other)
    parts.forEach((part, i) => {
      if (part !== otherParts[i]) differing.add(part)
    })
    for (const part of differingRunParts(record, other)) differing.add(part)
  }
  return (differing.size > 0 ? [...differing] : parts.slice(0, 3)).join(' · ')
}

export function RestoreRecovery({ onRecovered }: { onRecovered: () => void }) {
  const [failed, setFailed] = useState(false)

  function handleRecover() {
    try {
      recoverPendingRestore()
    } catch {
      setFailed(true)
      return
    }
    onRecovered()
  }

  return (
    <section className="settings__backup">
      <h3>{BACKUP_COPY.title}</h3>
      <p role="alert">{failed ? BACKUP_COPY.recoveryFailed : BACKUP_COPY.recoveryNeeded}</p>
      <button type="button" className="btn" onClick={handleRecover}>{BACKUP_COPY.recover}</button>
    </section>
  )
}

export default function BackupRestore({ onRestored, onRecovered, downloadFile = downloadViaBlob }: BackupRestoreProps) {
  const [needsRecovery, setNeedsRecovery] = useState(hasPendingRestore)
  const [pending, setPending] = useState<PendingRestore | null>(null)
  const [message, setMessage] = useState('')
  const readIdRef = useRef(0)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!needsRecovery) return
    const onStorage = ({ key, newValue }: StorageEvent) => {
      if (key === PENDING_RESTORE_KEY && newValue === null) setNeedsRecovery(false)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [needsRecovery])

  if (needsRecovery) {
    return <RestoreRecovery onRecovered={() => {
      onRecovered?.()
      setNeedsRecovery(false)
      setMessage(BACKUP_COPY.recovered)
    }} />
  }

  function dismissPreview() {
    setPending(null)
    fileRef.current?.focus()
  }

  function handleExport() {
    let result: BackupExport
    try {
      result = exportBackup()
    } catch (err) {
      if (err instanceof PendingRestoreError) setNeedsRecovery(true)
      else setMessage(BACKUP_COPY.storageReadFailed)
      return
    }
    const { backup, skippedDates } = result
    downloadFile(backupFileName(backup), serializeBackup(backup))
    setMessage(skippedDates.length > 0
      ? BACKUP_COPY.exportedWithSkipped(backup.records.length, skippedDates)
      : BACKUP_COPY.exported(backup.records.length))
  }

  async function handleFileChange(input: HTMLInputElement) {
    const file = input.files?.[0]
    input.value = ''
    if (!file) return

    // A later pick supersedes any read still in flight; the old preview goes away so it cannot be applied meanwhile.
    const readId = ++readIdRef.current
    setPending(null)
    setMessage(BACKUP_COPY.reading)
    let text: string
    try {
      text = await file.text()
    } catch (err) {
      if (readId !== readIdRef.current) return
      console.warn('[BackupRestore] file read failed:', err)
      setMessage(BACKUP_COPY.readFailed)
      return
    }
    if (readId !== readIdRef.current) return

    const result = parseBackup(text)
    if (!result.ok) {
      setMessage(BACKUP_COPY.invalid(result.error))
      return
    }

    let preview: RestorePreview
    try {
      preview = previewRestore(result.backup)
    } catch (err) {
      if (err instanceof PendingRestoreError) setNeedsRecovery(true)
      else setMessage(BACKUP_COPY.storageReadFailed)
      return
    }
    setMessage('')
    setPending({
      backup: result.backup,
      preview,
      choices: {},
      includeSettings: preview.settingsChanged,
    })
  }

  function handleConfirm() {
    if (!pending) return
    try {
      applyRestore(pending.backup, { conflicts: pending.choices, includeSettings: pending.includeSettings })
    } catch (err) {
      if (err instanceof PendingRestoreError) {
        setPending(null)
        setNeedsRecovery(true)
        return
      }
      if (err instanceof StaleRestorePreviewError) {
        dismissPreview()
        setMessage(BACKUP_COPY.stalePreview)
        return
      }
      console.warn('[BackupRestore] restore failed:', err)
      setMessage(BACKUP_COPY.restoreFailed)
      return
    }
    setPending(null)
    onRestored()
  }

  function setChoice(date: string, choice: ConflictChoice) {
    setPending((current) => current && { ...current, choices: { ...current.choices, [date]: choice } })
  }

  return (
    <section className="settings__backup">
      <h3>{BACKUP_COPY.title}</h3>
      <p className="settings__backup-note">{BACKUP_COPY.note}</p>
      <div className="settings__backup-actions">
        <button type="button" className="btn" onClick={handleExport}>
          {BACKUP_COPY.export}
        </button>
        <label className="btn btn--danger settings__backup-file">
          {BACKUP_COPY.restoreFromFile}
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => { void handleFileChange(e.currentTarget) }}
          />
        </label>
      </div>
      {message ? <p className="settings__backup-message" role="status">{message}</p> : null}
      {pending ? (
        <section className="settings__backup-preview" aria-label={BACKUP_COPY.previewAriaLabel}>
          <p>
            {BACKUP_COPY.previewSummary(
              backupDateKey(pending.backup),
              pending.preview.newDates.length,
              pending.preview.identicalDates.length,
              pending.preview.conflicts.length,
            )}
          </p>
          {pending.preview.conflicts.map((conflict) => {
            const choice = pending.choices[conflict.date] ?? 'keep'
            return (
              <fieldset className="settings__backup-conflict" key={conflict.date}>
                <legend>{conflict.date}</legend>
                {conflict.stored.length > 1 ? <p>{BACKUP_COPY.replaceAll(conflict.stored.length)}</p> : null}
                <label>
                  <input
                    type="radio"
                    name={`conflict-${conflict.date}`}
                    checked={choice === 'keep'}
                    onChange={() => setChoice(conflict.date, 'keep')}
                  />
                  {BACKUP_COPY.currentChoice(conflict.stored.map((copy) => describeConflict(copy, [conflict.incoming])).join(' / '))}
                </label>
                <label>
                  <input
                    type="radio"
                    name={`conflict-${conflict.date}`}
                    checked={choice === 'replace'}
                    onChange={() => setChoice(conflict.date, 'replace')}
                  />
                  {BACKUP_COPY.backupChoice(describeConflict(conflict.incoming, conflict.stored))}
                </label>
              </fieldset>
            )
          })}
          {pending.preview.settingsChanged ? (
            <label className="settings__backup-settings">
              <input
                type="checkbox"
                checked={pending.includeSettings}
                onChange={(e) => {
                  const includeSettings = e.currentTarget.checked
                  setPending((current) => current && { ...current, includeSettings })
                }}
              />
              {BACKUP_COPY.includeSettings}
            </label>
          ) : null}
          <div className="settings__backup-actions">
            <button type="button" className="btn" onClick={handleConfirm}>
              {BACKUP_COPY.apply}
            </button>
            <button type="button" className="btn btn--danger" onClick={dismissPreview}>
              {BACKUP_COPY.cancel}
            </button>
          </div>
        </section>
      ) : null}
    </section>
  )
}
