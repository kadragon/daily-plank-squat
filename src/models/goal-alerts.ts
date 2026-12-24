export type GoalExercise = 'plank' | 'squat' | 'pushup' | 'deadhang' | 'dumbbell'

type PlayGoalSound = (goal: GoalExercise) => void

export interface GoalAlerts {
  onPlankProgress(actualSec: number, targetSec: number): void
  onSquatProgress(actualReps: number, targetReps: number): void
  onPushupProgress(actualReps: number, targetReps: number): void
  onDeadhangProgress(actualSec: number, targetSec: number): void
  onDumbbellProgress(actualReps: number, targetReps: number): void
  /** Lets the goal sound play again, for an exercise that starts a new day. */
  reset(goal: GoalExercise): void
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
  const alerted = new Set<GoalExercise>()

  function onProgress(goal: GoalExercise, actual: number, target: number) {
    if (alerted.has(goal) || actual < target) return
    alerted.add(goal)
    playGoalSound(goal)
  }

  return {
    onPlankProgress: (actualSec, targetSec) => onProgress('plank', actualSec, targetSec),
    onSquatProgress: (actualReps, targetReps) => onProgress('squat', actualReps, targetReps),
    onPushupProgress: (actualReps, targetReps) => onProgress('pushup', actualReps, targetReps),
    onDeadhangProgress: (actualSec, targetSec) => onProgress('deadhang', actualSec, targetSec),
    onDumbbellProgress: (actualReps, targetReps) => onProgress('dumbbell', actualReps, targetReps),
    reset: (goal) => { alerted.delete(goal) },
  }
}
