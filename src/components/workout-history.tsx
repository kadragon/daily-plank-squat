import { EXERCISE_LABEL, HISTORY_COPY, formatExerciseValue } from '../locales/ko'
import { actualOf, exerciseResult } from '../models/exercise-result'
import { ALL_EXERCISES } from '../storage/settings'
import type { DailyRecord } from '../types'
import WorkoutStats from './workout-stats'

interface WorkoutHistoryProps {
  records?: DailyRecord[]
}

// Exercises with no activity that day are omitted so skipped or disabled ones don't read as failures.
function formatRecordEntries(record: DailyRecord): string[] {
  return ALL_EXERCISES
    .filter((id) => actualOf(record, id) > 0)
    .map((id) => HISTORY_COPY.entry(EXERCISE_LABEL[id], formatExerciseValue(id, actualOf(record, id))))
}

function formatGoalComparison(record: DailyRecord, id: 'plank' | 'squat'): string {
  const { target, actual } = exerciseResult(record, id)
  const goal = Number.isFinite(target) && target > 0 ? formatExerciseValue(id, target) : HISTORY_COPY.unknownGoal
  return HISTORY_COPY.entry(EXERCISE_LABEL[id], `${goal} / ${formatExerciseValue(id, actual)}`)
}

export default function WorkoutHistory({ records = [] }: WorkoutHistoryProps) {
  const newestFirst = records.toSorted((a, b) => b.date.localeCompare(a.date))

  return (
    <div className="workout-history">
      <WorkoutStats records={records} />
      <section className="workout-history__days">
        <h2>{HISTORY_COPY.title}</h2>
        {newestFirst.length === 0 ? (
          <p className="workout-history__empty">{HISTORY_COPY.empty}</p>
        ) : (
          <ul className="workout-history__list">
            {newestFirst.map((record) => {
              const compared = (['plank', 'squat'] as const).filter((id) => actualOf(record, id) > 0)
              const entries = formatRecordEntries(record).join(' · ') || HISTORY_COPY.noActivity
              const date = <span className="workout-history__date">{record.date}</span>
              const actuals = <span className="workout-history__entries">{entries}</span>

              return (
                <li key={record.date} className="workout-history__day">
                  {compared.length > 0 ? (
                    <details>
                      <summary>
                        {date}
                        {actuals}
                      </summary>
                      <div className="workout-history__comparison">
                        <p>{HISTORY_COPY.goalAndActual}</p>
                        {compared.map((id) => <p key={id}>{formatGoalComparison(record, id)}</p>)}
                      </div>
                    </details>
                  ) : <>{date}{actuals}</>}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
