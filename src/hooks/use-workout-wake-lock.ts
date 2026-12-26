import { useEffect, useRef, useState } from 'react'
import { getWakeLock, syncWakeLock, type WakeLockSentinelLike } from './use-wake-lock'
import { APP_COPY } from '../locales/ko'
import type { PlankState } from '../types'

async function release(lock: WakeLockSentinelLike) {
  try {
    await syncWakeLock('COMPLETED', lock)
  } catch (err) {
    console.warn('[useWorkoutWakeLock] Wake lock release failed:', err)
  }
}

export function useWorkoutWakeLock(plankState: PlankState, deadhangState: PlankState, initialNotice = ''): string {
  const lock = useRef<WakeLockSentinelLike | null>(null)
  const [wakeLockNotice, setWakeLockNotice] = useState(initialNotice)
  const activeState = [plankState, deadhangState].find((state) => state === 'RUNNING' || state === 'COUNTDOWN')
  const hasRunningTimer = activeState !== undefined

  // Keep the lock through countdown to running, but detach it before an asynchronous release.
  useEffect(() => {
    if (!hasRunningTimer) return
    return () => {
      const held = lock.current
      lock.current = null
      if (held && !held.released) void release(held)
    }
  }, [hasRunningTimer])

  useEffect(() => {
    if (!activeState) {
      setWakeLockNotice('')
      return
    }
    const state = activeState
    const wakeLock = getWakeLock()
    if (!wakeLock) {
      setWakeLockNotice(APP_COPY.wakeLockUnsupported)
      return
    }

    let isDisposed = false

    function held() {
      return lock.current && !lock.current.released
    }

    async function sync() {
      if (held()) return
      try {
        const next = await syncWakeLock(state, lock.current, wakeLock)
        if (!next) return
        // The timer may have stopped or a visibility change may have acquired a lock first.
        if (isDisposed || held()) {
          void release(next)
          return
        }
        lock.current = next
        setWakeLockNotice('')
      } catch (err) {
        console.warn('[useWorkoutWakeLock] Wake lock sync failed:', err)
        if (!isDisposed && !held()) setWakeLockNotice(APP_COPY.wakeLockFailed)
      }
    }

    void sync()

    function handleVisibilityChange() {
      if (document.visibilityState === 'visible') void sync()
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      isDisposed = true
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [activeState])

  return wakeLockNotice
}
