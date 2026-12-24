import { EXERCISE_LABEL, REPS_COPY } from '../locales/ko'
import RepsCounter from './reps-counter'

interface SquatCounterProps {
  count?: number
  targetReps?: number
  showRecommendation?: boolean
  tomorrowTargetReps?: number
  tomorrowDeltaReps?: number
  recommendationReasonText?: string
  saveFeedbackText?: string
  saveFeedbackTone?: 'info' | 'success' | 'error'
  onDoneRepsChange?: (rawValue: string) => void
  onComplete?: () => void
  onEditing?: (editing: boolean) => void
  day?: string
}

export default function SquatCounter(props: SquatCounterProps) {
  return (
    <RepsCounter
      title={REPS_COPY.squatTitle}
      idPrefix="squat"
      exerciseName={EXERCISE_LABEL.squat}
      {...props}
    />
  )
}
