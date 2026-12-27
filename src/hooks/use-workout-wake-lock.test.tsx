import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react'
import { Window } from 'happy-dom'
import type { PlankState } from '../types'
import type { WakeLockSentinelLike } from './use-wake-lock'
import { useWorkoutWakeLock } from './use-workout-wake-lock'

if (typeof document === 'undefined') {
  const window = new Window()
  Object.assign(globalThis, { window, document: window.document, navigator: window.navigator, Event: window.Event })
}

const requests: ((lock: WakeLockSentinelLike) => void)[] = []
const original = Object.getOwnPropertyDescriptor(navigator, 'wakeLock')

beforeEach(() => {
  requests.length = 0
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: { request: () => new Promise<WakeLockSentinelLike>((resolve) => requests.push(resolve)) },
  })
})

afterEach(() => {
  cleanup()
  if (original) Object.defineProperty(navigator, 'wakeLock', original)
  else Reflect.deleteProperty(navigator, 'wakeLock')
})

async function grant(index: number) {
  const lock = { released: false, async release() { this.released = true } }
  await act(async () => { requests[index](lock) })
  return lock
}

function renderCountdown() {
  return renderHook((state: PlankState) => useWorkoutWakeLock(state, 'IDLE'), {
    initialProps: 'COUNTDOWN' as PlankState,
  })
}

test('A late wake lock is released after the countdown is cancelled', async () => {
  const view = renderCountdown()
  view.rerender('IDLE')
  expect((await grant(0)).released).toBe(true)
})

test('A late wake lock cannot replace the lock acquired on visibility return', async () => {
  const view = renderCountdown()
  fireEvent(document, new window.Event('visibilitychange'))
  const current = await grant(1)
  expect((await grant(0)).released).toBe(true)
  expect(current.released).toBe(false)
  view.rerender('IDLE')
  expect(current.released).toBe(true)
})

test('Unmount releases the active wake lock', async () => {
  const view = renderCountdown()
  const lock = await grant(0)
  view.unmount()
  expect(lock.released).toBe(true)
})

test('A running timer keeps its countdown lock and reacquires it after a browser release', async () => {
  const view = renderCountdown()
  const lock = await grant(0)
  view.rerender('RUNNING')
  expect(requests).toHaveLength(1)
  expect(lock.released).toBe(false)

  lock.released = true
  fireEvent(document, new window.Event('visibilitychange'))
  const replacement = await grant(1)
  view.rerender('PAUSED')
  expect(replacement.released).toBe(true)
})
