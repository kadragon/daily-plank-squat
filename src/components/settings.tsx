import { SECONDS_UNIT, SETTINGS_COPY } from '../locales/ko'
import type { AppSettings, ExerciseId } from '../storage/settings'
import BackupRestore from './backup-restore'

interface ExerciseTarget {
  id: ExerciseId
  label: string
  currentTarget: number
  unit: string
  /** A session is in progress, so the exercise cannot be turned off. */
  unfinished?: boolean
}

interface SettingsProps {
  settings: AppSettings
  exerciseTargets: ExerciseTarget[]
  onToggleExercise: (id: ExerciseId, enabled: boolean) => void
  onChangeTarget: (id: ExerciseId, value: number) => void
  onChangeCountdownSec?: (value: number) => void
  onRestored?: () => void
}

export default function Settings({
  settings,
  exerciseTargets,
  onToggleExercise,
  onChangeTarget,
  onChangeCountdownSec,
  onRestored = () => {},
}: SettingsProps) {
  return (
    <div className="settings">
      <h2>{SETTINGS_COPY.title}</h2>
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
                  {SETTINGS_COPY.target}
                </label>
                <input
                  id={`settings-target-${exercise.id}`}
                  className="settings__target-input"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={exercise.currentTarget}
                  disabled={!enabled}
                  onInput={(e) => {
                    const val = Number((e.currentTarget as HTMLInputElement).value)
                    if (Number.isInteger(val) && val >= 1) onChangeTarget(exercise.id, val)
                  }}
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
          </label>
          <input
            id="settings-countdown-sec"
            className="settings__target-input"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={settings.countdownSec}
            onInput={(e) => {
              const raw = (e.currentTarget as HTMLInputElement).value
              if (raw.trim() === '') return
              const val = Number(raw)
              if (Number.isInteger(val) && val >= 0 && val <= 10) onChangeCountdownSec?.(val)
            }}
          />
          <span className="settings__target-unit">{SECONDS_UNIT}</span>
        </div>
      </section>
      <BackupRestore onRestored={onRestored} />
    </div>
  )
}
