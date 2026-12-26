import type { ExerciseId } from '../storage/settings'

type PlayGoalSound = (goal: ExerciseId) => void

export interface GoalAlerts {
  /** Plays the goal sound the first time `actual` reaches `target`. */
  onProgress(goal: ExerciseId, actual: number, target: number): void
  /** Lets the goal sound play again, for an exercise that starts a new day. */
  reset(goal: ExerciseId): void
}

export function playGoalFeedback(): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate([300, 100, 300])
  }

  if (typeof window !== 'undefined' && typeof window.AudioContext !== 'undefined') {
    const context = new window.AudioContext()
    const oscillator = context.createOscillator()
    const gain = context.createGain()

    oscillator.type = 'sine'
    oscillator.frequency.value = 880
    gain.gain.value = 0.05

    oscillator.connect(gain)
    gain.connect(context.destination)

    oscillator.start()
    oscillator.stop(context.currentTime + 0.12)

    oscillator.onended = () => {
      void context.close()
    }
  }
}

export function createGoalAlerts(playGoalSound: PlayGoalSound): GoalAlerts {
  const alerted = new Set<ExerciseId>()

  return {
    onProgress(goal, actual, target) {
      if (alerted.has(goal) || actual < target) return
      alerted.add(goal)
      try {
        playGoalSound(goal)
      } catch (err) {
        // Optional feedback must not interrupt workout completion or saving.
        console.warn('[goal-alerts] Goal feedback failed:', err)
      }
    },
    reset: (goal) => { alerted.delete(goal) },
  }
}
