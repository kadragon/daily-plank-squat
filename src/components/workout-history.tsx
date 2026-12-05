import { EXERCISE_LABEL, HISTORY_COPY, formatReps, formatSeconds } from '../locales/ko'
import type { DailyRecord } from '../types'
import WorkoutStats from './workout-stats'

interface WorkoutHistoryProps {
  records?: DailyRecord[]
  dayRecords?: DailyRecord[]
}

// Exercises with no activity that day are omitted so skipped or disabled ones don't read as failures.
function formatRecordEntries(record: DailyRecord): string[] {
  const values: [string, number, (value: number) => string][] = [
    [EXERCISE_LABEL.plank, record.plank.actual_sec, formatSeconds],
    [EXERCISE_LABEL.squat, record.squat.actual_reps, formatReps],
    [EXERCISE_LABEL.pushup, record.pushup.actual_reps, formatReps],
    [EXERCISE_LABEL.deadhang, record.deadhang.actual_sec, formatSeconds],
    [EXERCISE_LABEL.dumbbell, record.dumbbell?.actual_reps ?? 0, formatReps],
  ]
  return values
    .filter(([, value]) => value > 0)
    .map(([label, value, format]) => HISTORY_COPY.entry(label, format(value)))
}

function formatGoalComparison(label: string, target: number, actual: number, format: (value: number) => string): string {
  const goal = Number.isFinite(target) && target > 0 ? format(target) : HISTORY_COPY.unknownGoal
  return HISTORY_COPY.entry(label, `${goal} / ${format(actual)}`)
}

export default function WorkoutHistory({ records = [], dayRecords = records }: WorkoutHistoryProps) {
  const newestFirst = dayRecords.toSorted((a, b) => b.date.localeCompare(a.date))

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
              const { plank, squat } = record
              const entries = formatRecordEntries(record).join(' · ') || HISTORY_COPY.noActivity
              const date = <span className="workout-history__date">{record.date}</span>
              const actuals = <span className="workout-history__entries">{entries}</span>

              return (
                <li key={record.date} className="workout-history__day">
                  {plank.actual_sec > 0 || squat.actual_reps > 0 ? (
                    <details>
                      <summary>
                        {date}
                        {actuals}
                      </summary>
                      <div className="workout-history__comparison">
                        <p>{HISTORY_COPY.goalAndActual}</p>
                        {plank.actual_sec > 0 && (
                          <p>{formatGoalComparison(EXERCISE_LABEL.plank, plank.target_sec, plank.actual_sec, formatSeconds)}</p>
                        )}
                        {squat.actual_reps > 0 && (
                          <p>{formatGoalComparison(EXERCISE_LABEL.squat, squat.target_reps, squat.actual_reps, formatReps)}</p>
                        )}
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
