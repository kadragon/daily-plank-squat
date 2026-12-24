export function sanitizeDoneReps(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.floor(value))
}

export function isRepsTargetMet(actualReps: number, targetReps: number): boolean {
  return actualReps >= targetReps
}
