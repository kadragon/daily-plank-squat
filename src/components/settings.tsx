import { useState } from 'react'
import { SAVE_FEEDBACK, SECONDS_UNIT, SETTINGS_COPY } from '../locales/ko'
import type { AppSettings, ExerciseId } from '../storage/settings'
import BackupRestore from './backup-restore'

interface ExerciseTarget {
  id: ExerciseId
  label: string
  currentTarget: number
  unit: string
  /** A session is in progress, so the exercise cannot be turned off. */
  unfinished?: boolean
  activeTarget?: boolean
  onFinishEdit?: () => void
}

interface SettingsProps {
  settings: AppSettings
  exerciseTargets: ExerciseTarget[]
  onToggleExercise: (id: ExerciseId, enabled: boolean) => void
  onChangeTarget: (id: ExerciseId, value: number) => void
  onChangeCountdownSec?: (value: number) => void
  onRestored?: () => void
  onRecovered?: () => void
  /** Day the targets belong to; a new day drops an open target edit. */
  day?: string
  /** A change on this screen could not be stored. */
  saveFailed?: boolean
}

interface NumberFieldProps {
  id: string
  value: number
  min: number
  max?: number
  disabled?: boolean
  deferSave?: boolean
  onFinishEdit?: () => void
  onSave: (value: number) => void
}

/** Shows the text being edited apart from the saved value, so the field can be cleared and retyped. */
function NumberField({ id, value, min, max = Infinity, disabled, deferSave = false, onFinishEdit, onSave }: NumberFieldProps) {
  const [edit, setEdit] = useState<{ text: string; valueBefore: number; deferred: boolean } | null>(null)

  const finishOnBlur = edit && (edit.deferred || onFinishEdit)

  function validNumber(text: string) {
    const next = Number(text)
    // Digits only: Number() would read 2e3 as 2000 and a blank as 0.
    return /^\d+$/.test(text.trim()) && Number.isInteger(next) && next >= min && next <= max ? next : null
  }

  function handleInput(text: string) {
    const valueBefore = edit?.valueBefore ?? value
    const deferred = edit?.deferred ?? deferSave
    setEdit({ text, valueBefore, deferred })
    // A running timer could finish on the first digit while the user types a longer goal.
    if (deferred) return
    if (text === '') {
      // Backspacing 20 saves 2 on the way, so an emptied field puts the value from before the edit back.
      if (value !== valueBefore) onSave(valueBefore)
      return
    }
    const next = validNumber(text)
    if (next !== null) onSave(next)
  }

  return (
    <input
      id={id}
      data-finish-on-tab-change={finishOnBlur ? true : undefined}
      className="settings__target-input"
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      value={edit?.text ?? value}
      disabled={disabled}
      onInput={(e) => handleInput((e.currentTarget as HTMLInputElement).value)}
      onKeyDown={(event) => {
        if (finishOnBlur && event.key === 'Enter') event.currentTarget.blur()
      }}
      onBlur={() => {
        if (!edit) return
        const next = validNumber(edit.text)
        if (edit.deferred && next !== null) onSave(next)
        // Rep targets save on input, but only the final value can trigger the day's alert.
        if (next === value && value !== edit.valueBefore) onFinishEdit?.()
        setEdit(null)
      }}
    />
  )
}

export default function Settings({
  settings,
  exerciseTargets,
  onToggleExercise,
  onChangeTarget,
  onChangeCountdownSec,
  onRestored = () => {},
  onRecovered,
  day,
  saveFailed = false,
}: SettingsProps) {
  return (
    <div className="settings">
      <h2 tabIndex={-1}>{SETTINGS_COPY.title}</h2>
      {saveFailed ? <p className="settings__save-error" role="alert">{SAVE_FEEDBACK.failed}</p> : null}
      <section className="settings__exercises">
        <h3>{SETTINGS_COPY.exercises}</h3>
        {exerciseTargets.map((exercise) => {
          const enabled = settings.exercises[exercise.id].enabled
          return (
            <div className="settings__exercise-row" key={exercise.id}>
              <label className="settings__toggle-label">
                <input
                  type="checkbox"
                  aria-label={SETTINGS_COPY.toggleAriaLabel(exercise.label)}
                  checked={enabled}
                  disabled={exercise.unfinished}
                  aria-describedby={exercise.unfinished ? `settings-toggle-note-${exercise.id}` : undefined}
                  onChange={(e) => onToggleExercise(exercise.id, e.currentTarget.checked)}
                />
                <span className="settings__toggle-track" />
                {exercise.label}
              </label>
              {exercise.unfinished ? (
                <p id={`settings-toggle-note-${exercise.id}`} className="settings__toggle-note">
                  {SETTINGS_COPY.unfinishedNote}
                </p>
              ) : null}
              <div className="settings__target-row">
                <label className="settings__target-label" htmlFor={`settings-target-${exercise.id}`}>
                  <span className="visually-hidden">{exercise.label} </span>
                  {SETTINGS_COPY.target}
                  <span className="visually-hidden"> ({exercise.unit})</span>
                </label>
                <NumberField
                  key={day}
                  id={`settings-target-${exercise.id}`}
                  value={exercise.currentTarget}
                  min={1}
                  disabled={!enabled}
                  deferSave={exercise.activeTarget}
                  onFinishEdit={exercise.onFinishEdit}
                  onSave={(value) => onChangeTarget(exercise.id, value)}
                />
                <span className="settings__target-unit">{exercise.unit}</span>
              </div>
            </div>
          )
        })}
      </section>
      <section className="settings__timer">
        <h3>{SETTINGS_COPY.timer}</h3>
        <div className="settings__target-row">
          <label className="settings__target-label" htmlFor="settings-countdown-sec">
            {SETTINGS_COPY.countdown}
            <span className="visually-hidden"> ({SECONDS_UNIT})</span>
          </label>
          <NumberField
            id="settings-countdown-sec"
            value={settings.countdownSec}
            min={0}
            max={10}
            onSave={(value) => onChangeCountdownSec?.(value)}
          />
          <span className="settings__target-unit">{SECONDS_UNIT}</span>
        </div>
      </section>
      <BackupRestore onRestored={onRestored} onRecovered={onRecovered} />
    </div>
  )
}
