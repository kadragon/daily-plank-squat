// Only an unfinished two-key restore owns this marker. Completed snapshots remain available.
export const PENDING_RESTORE_KEY = 'pending-restore'

export class PendingRestoreError extends Error {}

export function hasPendingRestore(): boolean {
  return typeof localStorage !== 'undefined' && localStorage.getItem(PENDING_RESTORE_KEY) !== null
}

export function assertNoPendingRestore(): void {
  if (hasPendingRestore()) {
    throw new PendingRestoreError('Restore recovery required')
  }
}
