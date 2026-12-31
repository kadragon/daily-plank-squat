// Only an unfinished two-key restore owns this marker. Completed snapshots remain available.
export const PENDING_RESTORE_KEY = 'pending-restore'

export class PendingRestoreError extends Error {}

// UI hint only. A failed read must still block storage operations below.
export function hasPendingRestore(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(PENDING_RESTORE_KEY) !== null
  } catch {
    return false
  }
}

export function assertNoPendingRestore(): void {
  if (localStorage.getItem(PENDING_RESTORE_KEY) !== null) {
    throw new PendingRestoreError('Restore recovery required')
  }
}
