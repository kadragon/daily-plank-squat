import { useCallback, useEffect, useRef, useState } from 'react'
import { SAVE_FEEDBACK } from '../locales/ko'
import type { RepsExerciseId } from '../storage/settings'

const SAVED_DELAY_MS = 120
const SAVED_VISIBLE_MS = 2500

export interface SaveFeedback {
  exercise: RepsExerciseId
  text: string
  tone: 'info' | 'success' | 'error'
  /** The day a failed save was for. */
  unsavedDay?: string
}

export interface UseSaveFeedbackReturn {
  feedback: SaveFeedback | null
  showSaving: (exercise: RepsExerciseId) => void
  /** Shows the saved message shortly after, and takes it away again by itself. */
  showSaved: (exercise: RepsExerciseId) => void
  /** Stays until another message replaces it or its day is stored. */
  showFailed: (exercise: RepsExerciseId, day: string) => void
  /** Takes a failed message away once its day is no longer unsaved. */
  clearStored: (isUnsaved: (day: string) => boolean) => void
}

/** The message about storing a finished reps set. */
export function useSaveFeedback(): UseSaveFeedbackReturn {
  const [feedback, setFeedback] = useState<SaveFeedback | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = null
  }, [])

  useEffect(() => clearTimer, [clearTimer])

  const showSaving = useCallback((exercise: RepsExerciseId) => {
    clearTimer()
    setFeedback({ exercise, text: SAVE_FEEDBACK.saving, tone: 'info' })
  }, [clearTimer])

  const showSaved = useCallback((exercise: RepsExerciseId) => {
    clearTimer()
    timerRef.current = setTimeout(() => {
      setFeedback({ exercise, text: SAVE_FEEDBACK.saved, tone: 'success' })
      timerRef.current = setTimeout(() => {
        setFeedback(null)
        timerRef.current = null
      }, SAVED_VISIBLE_MS)
    }, SAVED_DELAY_MS)
  }, [clearTimer])

  const showFailed = useCallback((exercise: RepsExerciseId, day: string) => {
    clearTimer()
    setFeedback({ exercise, text: SAVE_FEEDBACK.failed, tone: 'error', unsavedDay: day })
  }, [clearTimer])

  const clearStored = useCallback((isUnsaved: (day: string) => boolean) => {
    setFeedback((current) => (current?.unsavedDay && !isUnsaved(current.unsavedDay) ? null : current))
  }, [])

  return { feedback, showSaving, showSaved, showFailed, clearStored }
}
