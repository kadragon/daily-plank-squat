import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react'
import { Window } from 'happy-dom'
import { useTimedExercise } from './use-timed-exercise'

const happyWindow = new Window({ url: 'https://localhost/' })
happyWindow.SyntaxError = SyntaxError

if (typeof document === 'undefined') {
  Object.assign(globalThis, {
    window: happyWindow,
    document: happyWindow.document,
    navigator: happyWindow.navigator,
    localStorage: happyWindow.localStorage,
    Element: happyWindow.Element,
    HTMLElement: happyWindow.HTMLElement,
    Node: happyWindow.Node,
    Event: happyWindow.Event,
  })
}

let now = 0
let nowSpy: ReturnType<typeof spyOn> | null = null
let pendingFrames: FrameRequestCallback[] = []

function flushFrames() {
  const frames = pendingFrames
  pendingFrames = []
  act(() => { for (const frame of frames) frame(now) })
}

const originalFrameApi = {
  requestAnimationFrame: globalThis.requestAnimationFrame,
  cancelAnimationFrame: globalThis.cancelAnimationFrame,
}

beforeEach(() => {
  now = 1_000
  nowSpy = spyOn(performance, 'now').mockImplementation(() => now)
  // Frames fire only through flushFrames(), so each test controls when the running timer ticks.
  pendingFrames = []
  Object.assign(globalThis, {
    requestAnimationFrame: (callback: FrameRequestCallback) => pendingFrames.push(callback),
    cancelAnimationFrame: (id: number) => { pendingFrames[id - 1] = () => {} },
  })
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(document, 'hidden')
  nowSpy?.mockRestore()
  Object.assign(globalThis, originalFrameApi)
})

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
  fireEvent(document, new Event('visibilitychange'))
}

function renderTimed(
  initial: { actualSec: number, success: boolean, logged: boolean, inactiveTimeRatio?: number },
  initialTargetSec = 600,
  countdownSec = 0,
) {
  const persisted: number[] = []
  const view = renderHook(({ targetSec }) => useTimedExercise({
    exercise: 'plank',
    initialState: 'IDLE',
    initialActualSec: initial.actualSec,
    initialSuccess: initial.success,
    initialLogged: initial.logged,
    initialInactiveTimeRatio: initial.inactiveTimeRatio ?? 0,
    targetSec,
    countdownSec,
    goalAlerts: { onProgress: () => {}, reset: () => {} },
    requestPersist: () => { persisted.push(now) },
  }), { initialProps: { targetSec: initialTargetSec } })
  return { view, persisted }
}

test('restarting keeps the earlier logged result while the new run is in progress', () => {
  const { view } = renderTimed({ actualSec: 60, success: true, logged: true, inactiveTimeRatio: 0.7 }, 60)

  act(() => view.result.current.handleStart())

  expect(view.result.current.state).toBe('RUNNING')
  expect(view.result.current.result).toEqual({ actualSec: 60, success: true })
  expect(view.result.current.logged).toBe(true)
  expect(view.result.current.getRecord(now).inactive_time_ratio).toBeCloseTo(0.7)
})

test('cancelling a shorter rerun keeps the earlier result and its snapshot', () => {
  const { view, persisted } = renderTimed({ actualSec: 60, success: true, logged: true, inactiveTimeRatio: 0.7 }, 60)

  act(() => view.result.current.handleStart())
  now += 10_000
  act(() => view.result.current.handleCancel())

  expect(view.result.current.state).toBe('CANCELLED')
  expect(view.result.current.result).toEqual({ actualSec: 60, success: true })
  expect(view.result.current.logged).toBe(true)
  expect(view.result.current.getRecord(now).inactive_time_ratio).toBeCloseTo(0.7)
  expect(persisted).toHaveLength(1)
})

test('cancelling a longer rerun replaces the earlier unsuccessful result', () => {
  const { view } = renderTimed({ actualSec: 20, success: false, logged: true })

  act(() => view.result.current.handleStart())
  setDocumentHidden(true)
  now += 18_100
  setDocumentHidden(false)
  now += 27_150
  act(() => view.result.current.handleCancel())

  expect(view.result.current.result).toEqual({ actualSec: 45, success: false })
  expect(view.result.current.getRecord(now).inactive_time_ratio).toBeCloseTo(0.4, 6)
})

test('a first run that is cancelled is logged as before', () => {
  const { view } = renderTimed({ actualSec: 0, success: false, logged: false })

  act(() => view.result.current.handleStart())
  now += 5_000
  act(() => view.result.current.handleCancel())

  expect(view.result.current.result).toEqual({ actualSec: 5, success: false })
  expect(view.result.current.logged).toBe(true)
})

test('starting a rerun or a fresh timer does not request a save', () => {
  const kept = renderTimed({ actualSec: 60, success: true, logged: true })
  act(() => kept.view.result.current.handleStart())
  expect(kept.persisted).toEqual([])

  cleanup()
  const fresh = renderTimed({ actualSec: 0, success: false, logged: false })
  act(() => fresh.view.result.current.handleStart())
  expect(fresh.persisted).toEqual([])
})

test('an earlier success under a lower target does not beat a longer rerun under the raised target', () => {
  const { view } = renderTimed({ actualSec: 60, success: true, logged: true }, 90)

  act(() => view.result.current.handleStart())
  now += 70_000
  act(() => view.result.current.handleCancel())

  expect(view.result.current.result).toEqual({ actualSec: 70, success: false })
})

test('an earlier cancelled run that meets a lowered target loses to a successful rerun', () => {
  const { view } = renderTimed({ actualSec: 60, success: false, logged: true }, 50)

  act(() => view.result.current.handleStart())
  now += 50_000
  flushFrames()

  expect(view.result.current.state).toBe('COMPLETED')
  expect(view.result.current.result).toEqual({ actualSec: 50, success: true })
})

test('a kept earlier result is re-judged against a raised target', () => {
  const { view } = renderTimed({ actualSec: 60, success: true, logged: true }, 90)

  act(() => view.result.current.handleStart())
  now += 50_000
  act(() => view.result.current.handleCancel())

  expect(view.result.current.result).toEqual({ actualSec: 60, success: false })
})

test('a rerun that reaches the target replaces an earlier unsuccessful result', () => {
  const { view, persisted } = renderTimed({ actualSec: 30, success: false, logged: true }, 45)

  act(() => view.result.current.handleStart())
  setDocumentHidden(true)
  now += 18_000
  setDocumentHidden(false)
  now += 2_000
  flushFrames()
  expect(view.result.current.result).toEqual({ actualSec: 30, success: false })

  now += 25_000
  flushFrames()

  expect(view.result.current.state).toBe('COMPLETED')
  expect(view.result.current.result).toEqual({ actualSec: 45, success: true })
  expect(view.result.current.getRecord(now).inactive_time_ratio).toBeCloseTo(0.4)
  expect(persisted).toHaveLength(1)
})

test('a rerun that is not better reports that the earlier result was kept', () => {
  const { view } = renderTimed({ actualSec: 60, success: true, logged: true }, 60)
  expect(view.result.current.earlierResultKept).toBe(false)

  act(() => view.result.current.handleStart())
  now += 10_000
  act(() => view.result.current.handleCancel())
  expect(view.result.current.earlierResultKept).toBe(true)

  act(() => view.result.current.handleStart())
  expect(view.result.current.earlierResultKept).toBe(false)
})

test('a rerun that ties the earlier result does not report it as better', () => {
  const { view } = renderTimed({ actualSec: 60, success: true, logged: true }, 60)

  act(() => view.result.current.handleStart())
  now += 60_000
  flushFrames()

  expect(view.result.current.state).toBe('COMPLETED')
  expect(view.result.current.result).toEqual({ actualSec: 60, success: true })
  expect(view.result.current.earlierResultKept).toBe(false)
})

test('a rerun that replaces the earlier result does not report it as kept', () => {
  const { view } = renderTimed({ actualSec: 20, success: false, logged: true })

  act(() => view.result.current.handleStart())
  now += 45_000
  act(() => view.result.current.handleCancel())

  expect(view.result.current.earlierResultKept).toBe(false)
})

test('a restored logged result keeps its stored inactive ratio for later persists', () => {
  const { view } = renderTimed({ actualSec: 60, success: true, logged: true, inactiveTimeRatio: 0.7 }, 60)

  expect(view.result.current.getRecord(now).inactive_time_ratio).toBeCloseTo(0.7)
})

test('a logged success is re-judged when the target is raised', () => {
  const { view } = renderTimed({ actualSec: 60, success: true, logged: true }, 60)
  expect(view.result.current.result).toEqual({ actualSec: 60, success: true })

  view.rerender({ targetSec: 90 })
  expect(view.result.current.result).toEqual({ actualSec: 60, success: false })

  view.rerender({ targetSec: 60 })
  expect(view.result.current.result).toEqual({ actualSec: 60, success: true })
})

test('a logged cancelled run is not upgraded when the target is lowered', () => {
  const { view } = renderTimed({ actualSec: 50, success: false, logged: true }, 60)

  view.rerender({ targetSec: 45 })
  expect(view.result.current.result).toEqual({ actualSec: 50, success: false })
})

test('cancelling a rerun during its countdown reports that the earlier result was kept', () => {
  const { view, persisted } = renderTimed({ actualSec: 60, success: true, logged: true }, 60, 3)

  act(() => view.result.current.handleStart())
  expect(view.result.current.state).toBe('COUNTDOWN')
  act(() => view.result.current.handleCancel())

  expect(view.result.current.state).toBe('CANCELLED')
  expect(view.result.current.result).toEqual({ actualSec: 60, success: true })
  expect(view.result.current.earlierResultKept).toBe(true)
  expect(persisted).toEqual([])
})

test('cancelling a rerun of a 0s result during its countdown does not report it as kept', () => {
  const { view } = renderTimed({ actualSec: 0, success: false, logged: true }, 60, 3)

  act(() => view.result.current.handleStart())
  act(() => view.result.current.handleCancel())

  expect(view.result.current.earlierResultKept).toBe(false)
})

test('a completed run downgraded by a raised target is not reported as cancelled', () => {
  const { view } = renderTimed({ actualSec: 60, success: true, logged: true }, 60)
  view.rerender({ targetSec: 90 })

  expect(view.result.current.result).toEqual({ actualSec: 60, success: false })
  expect(view.result.current.getRecord(now).cancelled).toBe(false)

  cleanup()
  const cancelled = renderTimed({ actualSec: 50, success: false, logged: true }, 60)
  expect(cancelled.view.result.current.getRecord(now).cancelled).toBe(true)
})

test('cancelling a first countdown does not log or persist a run and can be started again', () => {
  const { view, persisted } = renderTimed({ actualSec: 0, success: false, logged: false }, 60, 3)
  act(() => view.result.current.handleStart())
  expect(view.result.current.state).toBe('COUNTDOWN')
  act(() => view.result.current.handleCancel())
  expect(view.result.current.state).toBe('IDLE')
  expect(view.result.current.logged).toBe(false)
  expect(persisted).toEqual([])

  act(() => view.result.current.handleStart())
  now += 3_000
  flushFrames()
  expect(view.result.current.state).toBe('RUNNING')
})

test('returning to a visible page syncs the elapsed time without waiting for a frame', () => {
  const { view } = renderTimed({ actualSec: 0, success: false, logged: false })

  act(() => view.result.current.handleStart())
  setDocumentHidden(true)
  now += 15_000
  expect(view.result.current.elapsedMs).toBe(0)
  setDocumentHidden(false)

  expect(view.result.current.elapsedMs).toBe(15_000)
})

test('time hidden while paused is not counted as inactive', () => {
  const { view } = renderTimed({ actualSec: 0, success: false, logged: false })

  act(() => view.result.current.handleStart())
  now += 10_000
  act(() => view.result.current.handlePause())
  setDocumentHidden(true)
  now += 30_000
  setDocumentHidden(false)
  act(() => view.result.current.handleCancel())

  expect(view.result.current.result.actualSec).toBe(10)
  expect(view.result.current.getRecord(now).inactive_time_ratio).toBe(0)
})
