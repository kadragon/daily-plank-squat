import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { act, cleanup, renderHook } from '@testing-library/react'
import { Window } from 'happy-dom'
import { useSaveFeedback } from './use-save-feedback'

const happyWindow = new Window({ url: 'https://localhost/' })
happyWindow.SyntaxError = SyntaxError

if (typeof document === 'undefined') {
  Object.assign(globalThis, {
    window: happyWindow,
    document: happyWindow.document,
    navigator: happyWindow.navigator,
    Element: happyWindow.Element,
    HTMLElement: happyWindow.HTMLElement,
    Node: happyWindow.Node,
  })
}

// Timers the hook has pending, run by hand so the test does not wait for them.
const pending = new Map<number, () => void>()
let restoreTimers = () => {}

beforeEach(() => {
  let nextId = 0
  const set = spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void) => {
    nextId += 1
    pending.set(nextId, callback)
    return nextId
  }) as unknown as typeof setTimeout)
  const clear = spyOn(globalThis, 'clearTimeout').mockImplementation(((id: number) => {
    pending.delete(id)
  }) as unknown as typeof clearTimeout)
  restoreTimers = () => {
    set.mockRestore()
    clear.mockRestore()
  }
})

afterEach(() => {
  cleanup()
  restoreTimers()
  pending.clear()
})

function runPendingTimer() {
  expect(pending.size).toBe(1)
  const [[id, callback]] = [...pending]
  pending.delete(id)
  act(() => callback())
}

test('a saved set goes from saving to saved and then takes its message away', () => {
  const { result } = renderHook(() => useSaveFeedback())

  act(() => result.current.showSaving('squat'))
  act(() => result.current.showSaved('squat'))
  expect(result.current.feedback).toEqual({ exercise: 'squat', text: '저장 중...', tone: 'info' })

  runPendingTimer()
  expect(result.current.feedback).toEqual({ exercise: 'squat', text: '방금 저장됨', tone: 'success' })

  runPendingTimer()
  expect(result.current.feedback).toBeNull()
  expect(pending.size).toBe(0)
})

test('a newer message drops the timer of the one before', () => {
  const { result } = renderHook(() => useSaveFeedback())

  act(() => result.current.showSaved('squat'))
  act(() => result.current.showSaving('pushup'))
  expect(pending.size).toBe(0)

  act(() => result.current.showSaved('squat'))
  act(() => result.current.showFailed('pushup', '2026-02-20'))
  expect(pending.size).toBe(0)
  expect(result.current.feedback?.exercise).toBe('pushup')
})

test('a failed message goes away only when its own day is stored', () => {
  const { result } = renderHook(() => useSaveFeedback())
  act(() => result.current.showFailed('squat', '2026-02-20'))

  act(() => result.current.clearStored((day) => day === '2026-02-20'))
  expect(result.current.feedback?.tone).toBe('error')

  act(() => result.current.clearStored(() => false))
  expect(result.current.feedback).toBeNull()
})

test('a message without an unsaved day survives another save', () => {
  const { result } = renderHook(() => useSaveFeedback())
  act(() => result.current.showSaving('squat'))

  act(() => result.current.clearStored(() => false))

  expect(result.current.feedback?.text).toBe('저장 중...')
})

test('unmounting leaves no timer behind', () => {
  const { result, unmount } = renderHook(() => useSaveFeedback())
  act(() => result.current.showSaved('squat'))
  expect(pending.size).toBe(1)

  unmount()

  expect(pending.size).toBe(0)
})
