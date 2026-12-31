import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { Window } from 'happy-dom'
import { Profiler } from 'react'
import App from './app'
import { planForDate } from './state/build-daily-record'
import type { DailyRecord } from './types'
import { addDaysToDateKey, getTodayDateKey } from './utils/date-key'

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
    PointerEvent: happyWindow.PointerEvent,
    requestAnimationFrame: happyWindow.requestAnimationFrame.bind(happyWindow),
    cancelAnimationFrame: happyWindow.cancelAnimationFrame.bind(happyWindow),
  })
}

afterEach(() => {
  cleanup()
  happyWindow.localStorage.clear()
})

function swipe(main: HTMLElement, startX: number, endX: number, y = 220) {
  fireEvent.pointerDown(main, {
    clientX: startX,
    clientY: y,
    pointerId: 1,
    pointerType: 'touch',
  })
  fireEvent.pointerUp(main, {
    clientX: endX,
    clientY: y,
    pointerId: 1,
    pointerType: 'touch',
  })
}

// Holds past the 600ms cancel threshold with real timers, then releases.
async function longPress(button: HTMLElement) {
  fireEvent.pointerDown(button, { pointerId: 7, button: 0, pointerType: 'touch' })
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 700)))
  fireEvent.pointerUp(button, { pointerId: 7, button: 0, pointerType: 'touch' })
}

function readStoredRecords(): DailyRecord[] {
  const raw = happyWindow.localStorage.getItem('daily-records')
  if (!raw) return []
  return JSON.parse(raw) as DailyRecord[]
}

/** The browser tells every other tab that the stored records changed. */
const announceSave = () => fireEvent(window, Object.assign(new Event('storage'), { key: 'daily-records' }))

function setNumberInputValue(input: Element, value: string) {
  const field = input as HTMLInputElement
  field.value = value
  fireEvent.input(field)
  fireEvent.change(field)
}

function openDoneRepsEntry(view: ReturnType<typeof render>, idPrefix: string): HTMLInputElement {
  fireEvent.click(view.getByRole('button', { name: /^완료 횟수 \d+회/ }))
  const input = view.container.querySelector<HTMLInputElement>(`#${idPrefix}-done-reps`)
  if (!input) throw new Error(`${idPrefix} done reps input not found`)
  return input
}

function enterDoneReps(view: ReturnType<typeof render>, idPrefix: string, value: string) {
  const input = openDoneRepsEntry(view, idPrefix)
  setNumberInputValue(input, value)
  fireEvent.submit(input.form as HTMLFormElement)
}

function seedTodayRecord(overrides: Partial<DailyRecord> = {}) {
  const record: DailyRecord = {
    date: getTodayDateKey(),
    plank: { target_sec: 60, actual_sec: 63, success: true },
    squat: { target_reps: 20, actual_reps: 21, success: true },
    pushup: { target_reps: 15, actual_reps: 16, success: true },
    deadhang: { target_sec: 30, actual_sec: 31, success: true },
    dumbbell: { target_reps: 10, actual_reps: 10, success: true },
    fatigue: 0.2,
    F_P: 0.2,
    F_S: 0.2,
    F_U: 0.2,
    F_D: 0.2,
    F_DB: 0.2,
    F_total_raw: 0.2,
    inactive_time_ratio: 0.1,
    flag_suspicious: false,
    squat_completed: false,
    pushup_completed: false,
    dumbbell_completed: false,
    ...overrides,
  }

  happyWindow.localStorage.setItem('daily-records', JSON.stringify([record]))
}

test('Swipe left from plank moves to squat', () => {
  const view = render(<App initialView="plank" />)
  const main = view.container.querySelector('main')
  if (!main) throw new Error('main element not found')

  swipe(main, 260, 120)

  expect(view.getByText('스쿼트 카운터')).toBeTruthy()
})

test('Swipe right on first tab is a no-op', () => {
  const view = render(<App initialView="plank" />)
  const main = view.container.querySelector('main')
  if (!main) throw new Error('main element not found')

  swipe(main, 120, 260)

  expect(view.getByText('플랭크 타이머')).toBeTruthy()
})

test('Swipe started from input does not navigate', () => {
  const view = render(<App initialView="squat" />)
  const doneInput = openDoneRepsEntry(view, 'squat')

  fireEvent.pointerDown(doneInput, {
    clientX: 260,
    clientY: 260,
    pointerId: 1,
    pointerType: 'touch',
  })
  fireEvent.pointerUp(doneInput, {
    clientX: 120,
    clientY: 260,
    pointerId: 1,
    pointerType: 'touch',
  })

  expect(view.getByText('스쿼트 카운터')).toBeTruthy()
})

function getTab(view: ReturnType<typeof render>, label: string): HTMLElement {
  const tab = Array.from(view.container.querySelectorAll<HTMLElement>('nav button'))
    .find((button) => button.querySelector('.app-tabbar__label')?.textContent?.trim() === label)
  if (!tab) throw new Error(`${label} tab button not found`)
  return tab
}

function getChip(view: ReturnType<typeof render>, label: string): HTMLElement {
  const chips = view.getByRole('group', { name: '운동 선택' })
  const chip = Array.from(chips.querySelectorAll<HTMLElement>('button'))
    .find((button) => button.textContent?.trim() === label)
  if (!chip) throw new Error(`${label} chip not found`)
  return chip
}

test('Tap navigation switches between the three tabs and updates active state', () => {
  const view = render(<App initialView="today" />)

  fireEvent.click(getTab(view, '기록'))
  expect(view.getByText('운동 통계')).toBeTruthy()
  expect(view.getByText('날짜별 기록')).toBeTruthy()
  expect(getTab(view, '기록').getAttribute('aria-current')).toBe('page')
  expect(getTab(view, '오늘 운동').getAttribute('aria-current')).toBeNull()

  fireEvent.click(getTab(view, '설정'))
  expect(view.getByRole('checkbox', { name: '플랭크 활성화' })).toBeTruthy()
  expect(getTab(view, '설정').getAttribute('aria-current')).toBe('page')

  fireEvent.click(getTab(view, '오늘 운동'))
  expect(view.getByRole('list', { name: '오늘 운동 목록' })).toBeTruthy()
  expect(getTab(view, '오늘 운동').getAttribute('aria-current')).toBe('page')
})

test('History discloses each saved goal after the current plank goal changes', () => {
  seedTodayRecord({
    date: '2026-01-01',
    plank: { target_sec: 30, actual_sec: 40, success: true },
    squat: { target_reps: 20, actual_reps: 0, success: false },
  })
  const [first] = readStoredRecords()
  const second = {
    ...first,
    date: '2026-01-02',
    plank: { target_sec: 45, actual_sec: 40, success: false },
    squat: { target_reps: 20, actual_reps: 21, success: true },
  }
  const saved = JSON.stringify([first, second])
  happyWindow.localStorage.setItem('daily-records', saved)

  const view = render(<App initialView="settings" />)
  const target = view.container.querySelector<HTMLInputElement>('#settings-target-plank')
  if (!target) throw new Error('Plank settings input not found')
  setNumberInputValue(target, '55')
  setNumberInputValue(target, '60')
  expect(target.value).toBe('60')
  expect(readStoredRecords().filter(({ date }) => date === first.date || date === second.date)).toEqual([first, second])
  const savedAfterSettings = happyWindow.localStorage.getItem('daily-records')
  fireEvent.click(getTab(view, '기록'))

  const firstDay = view.getByText(first.date).closest('details')
  const secondDay = view.getByText(second.date).closest('details')
  expect(firstDay?.open).toBe(false)
  expect(secondDay?.open).toBe(false)
  act(() => view.getByText(first.date).click())
  expect(firstDay?.open).toBe(true)
  expect(secondDay?.open).toBe(false)
  act(() => view.getByText(second.date).click())
  expect(secondDay?.open).toBe(true)
  expect(firstDay?.textContent).toContain('플랭크 30초 / 40초')
  expect(firstDay?.textContent).not.toContain('스쿼트')
  expect(secondDay?.textContent).toContain('플랭크 45초 / 40초')
  expect(secondDay?.textContent).toContain('스쿼트 20회 / 21회')
  expect(happyWindow.localStorage.getItem('daily-records')).toBe(savedAfterSettings)
})

test('History keeps actuals when a saved goal is unreadable and reads legacy squat goals', () => {
  seedTodayRecord({ date: '2026-01-01' })
  const [record] = readStoredRecords()
  const saved = JSON.stringify([
    {
      ...record,
      plank: { actual_sec: 40, success: true },
      squat: { target_count: 20, actual_reps: 21, success: true },
    },
    {
      ...record,
      date: '2026-01-02',
      squat: { target_reps: 'unreadable', actual_reps: 18, success: false },
    },
  ])
  happyWindow.localStorage.setItem('daily-records', saved)

  const view = render(<App initialView="history" />)
  expect(view.getByText('플랭크 합계').parentElement?.textContent).toContain('103초')
  expect(view.getByText('플랭크 목표 미확인 / 40초')).toBeTruthy()
  expect(view.getByText('스쿼트 20회 / 21회')).toBeTruthy()
  expect(view.getByText('스쿼트 목표 미확인 / 18회')).toBeTruthy()
  expect(happyWindow.localStorage.getItem('daily-records')).toBe(saved)
})

test('Card opens exercise detail, keeps today tab active, and back returns to the list', () => {
  const view = render(<App initialView="today" />)

  fireEvent.click(view.getByRole('button', { name: /^푸시업 열기/ }))
  expect(view.getByText('푸시업 카운터')).toBeTruthy()
  expect(getTab(view, '오늘 운동').getAttribute('aria-current')).toBe('page')

  fireEvent.click(view.getByRole('button', { name: '오늘 운동 목록으로 돌아가기' }))
  expect(view.queryByText('푸시업 카운터')).toBeNull()
  expect(view.getByRole('list', { name: '오늘 운동 목록' })).toBeTruthy()
})

test('Today tab tap from a detail view returns to the card list', () => {
  const view = render(<App initialView="plank" />)

  fireEvent.click(getTab(view, '오늘 운동'))

  expect(view.queryByText('플랭크 타이머')).toBeNull()
  expect(view.getByRole('list', { name: '오늘 운동 목록' })).toBeTruthy()
})

test('Exercise chip switches detail view and marks the chip pressed', () => {
  const view = render(<App initialView="plank" />)

  fireEvent.click(getChip(view, '데드행'))

  expect(view.getByText('데드행 타이머')).toBeTruthy()
  expect(getChip(view, '데드행').getAttribute('aria-pressed')).toBe('true')
  expect(getChip(view, '플랭크').getAttribute('aria-pressed')).toBe('false')
  expect(getTab(view, '오늘 운동').getAttribute('aria-current')).toBe('page')
})

test('Disabled exercises are excluded from cards and chips', () => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ exercises: { pushup: { enabled: false } } }))
  const view = render(<App initialView="today" />)

  expect(view.queryByRole('button', { name: /^푸시업 열기/ })).toBeNull()
  expect(view.getByRole('button', { name: /^스쿼트 열기/ })).toBeTruthy()

  fireEvent.click(view.getByRole('button', { name: /^스쿼트 열기/ }))
  const chipLabels = Array.from(view.getByRole('group', { name: '운동 선택' }).querySelectorAll('button'))
    .map((button) => button.textContent?.trim())
  expect(chipLabels).toEqual(['플랭크', '스쿼트', '데드행', '덤벨 컬'])
})

test('initialView for a disabled exercise falls back to the today list', () => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ exercises: { squat: { enabled: false } } }))
  const view = render(<App initialView="squat" />)

  expect(view.queryByText('스쿼트 카운터')).toBeNull()
  expect(view.getByRole('list', { name: '오늘 운동 목록' })).toBeTruthy()
})

test('Disabling an exercise in settings removes it from the today list', () => {
  const view = render(<App initialView="settings" />)

  fireEvent.click(view.getByRole('checkbox', { name: '덤벨 컬 활성화' }))
  fireEvent.click(getTab(view, '오늘 운동'))

  expect(view.queryByRole('button', { name: /^덤벨 컬 열기/ })).toBeNull()
  expect(view.getByText('0 / 4 완료')).toBeTruthy()
})

test('Pointer up from a different pointer id does not trigger swipe navigation', () => {
  const view = render(<App initialView="plank" />)
  const main = view.container.querySelector('main')
  if (!main) throw new Error('main element not found')

  fireEvent.pointerDown(main, {
    clientX: 260,
    clientY: 220,
    pointerId: 1,
    pointerType: 'touch',
  })
  fireEvent.pointerUp(main, {
    clientX: 120,
    clientY: 220,
    pointerId: 2,
    pointerType: 'touch',
  })

  expect(view.getByText('플랭크 타이머')).toBeTruthy()
})

test('Swipe on the today tab is a no-op', () => {
  const view = render(<App initialView="today" />)
  const main = view.container.querySelector('main')
  if (!main) throw new Error('main element not found')

  swipe(main, 260, 120)
  swipe(main, 120, 260)

  expect(view.getByRole('list', { name: '오늘 운동 목록' })).toBeTruthy()
})

test('Swipe left from the last enabled exercise does not move into history or settings', () => {
  const view = render(<App initialView="dumbbell" />)
  const main = view.container.querySelector('main')
  if (!main) throw new Error('main element not found')

  swipe(main, 260, 120)

  expect(view.getByText('덤벨 컬 카운터')).toBeTruthy()
  expect(view.queryByText('운동 통계')).toBeNull()
})

test('Swipe skips disabled exercises', () => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ exercises: { squat: { enabled: false } } }))
  const view = render(<App initialView="plank" />)
  const main = view.container.querySelector('main')
  if (!main) throw new Error('main element not found')

  swipe(main, 260, 120)

  expect(view.getByText('푸시업 카운터')).toBeTruthy()
})

test('Summary export button is disabled when there is no today record', () => {
  const view = render(<App initialView="today" />)
  const button = view.getByRole('button', { name: 'Apple 건강에 기록' })

  expect(button.hasAttribute('disabled')).toBe(true)
})

test('App does not persist any record on initial render without interaction', () => {
  render(<App initialView="squat" />)

  expect(readStoredRecords()).toHaveLength(0)
})

test('Changing squat done reps immediately saves today record', async () => {
  const view = render(<App initialView="squat" />)
  enterDoneReps(view, 'squat', '12')
  await waitFor(() => {
    const stored = readStoredRecords()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.date).toBe(getTodayDateKey())
    expect(stored[0]?.squat.actual_reps).toBe(12)
  })
})

test('Changing squat target reps in settings immediately saves today record', async () => {
  const view = render(<App initialView="settings" />)
  const targetInput = view.container.querySelector('#settings-target-squat')
  if (!targetInput) throw new Error('squat settings target input not found')

  setNumberInputValue(targetInput, '24')
  await waitFor(() => {
    const stored = readStoredRecords()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.date).toBe(getTodayDateKey())
    expect(stored[0]?.squat.target_reps).toBe(24)
  })
})

test('Changing pushup done reps updates existing today record instead of appending', async () => {
  const view = render(<App initialView="pushup" />)
  enterDoneReps(view, 'pushup', '10')
  await waitFor(() => {
    const stored = readStoredRecords()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.pushup.actual_reps).toBe(10)
  })
  enterDoneReps(view, 'pushup', '13')
  await waitFor(() => {
    const stored = readStoredRecords()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.date).toBe(getTodayDateKey())
    expect(stored[0]?.pushup.actual_reps).toBe(13)
  })
})

test('Changing pushup target reps in settings immediately saves today record', async () => {
  const view = render(<App initialView="settings" />)
  const targetInput = view.container.querySelector('#settings-target-pushup')
  if (!targetInput) throw new Error('pushup settings target input not found')

  setNumberInputValue(targetInput, '19')
  await waitFor(() => {
    const stored = readStoredRecords()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.date).toBe(getTodayDateKey())
    expect(stored[0]?.pushup.target_reps).toBe(19)
  })
})

test.each(['plank', 'squat', 'pushup', 'deadhang', 'dumbbell'] as const)('A decimal %s target in settings is not applied, a whole number is', (exercise) => {
  const view = render(<App initialView="settings" />)
  const targetInput = view.container.querySelector(`#settings-target-${exercise}`)
  if (!targetInput) throw new Error(`${exercise} settings target input not found`)
  const savedTarget = () => {
    const record = readStoredRecords()[0]?.[exercise]
    if (!record) return undefined
    return 'target_sec' in record ? record.target_sec : record.target_reps
  }

  setNumberInputValue(targetInput, '24')
  expect(savedTarget()).toBe(24)
  setNumberInputValue(targetInput, '1.5')
  expect(savedTarget()).toBe(24)
})

test('A decimal countdown in settings is not applied, a whole number is', () => {
  const view = render(<App initialView="settings" />)
  const countdownInput = view.container.querySelector('#settings-countdown-sec')
  if (!countdownInput) throw new Error('countdown settings input not found')
  const savedCountdown = () => JSON.parse(happyWindow.localStorage.getItem('app-settings') ?? '{}').countdownSec

  setNumberInputValue(countdownInput, '3')
  expect(savedCountdown()).toBe(3)
  setNumberInputValue(countdownInput, '2.5')
  expect(savedCountdown()).toBe(3)
})

test('A blank countdown in settings is not applied, an entered 0 is', () => {
  const view = render(<App initialView="settings" />)
  const countdownInput = view.container.querySelector('#settings-countdown-sec')
  if (!countdownInput) throw new Error('countdown settings input not found')
  const savedCountdown = () => JSON.parse(happyWindow.localStorage.getItem('app-settings') ?? '{}').countdownSec

  setNumberInputValue(countdownInput, '3')
  expect(savedCountdown()).toBe(3)
  setNumberInputValue(countdownInput, ' ')
  expect(savedCountdown()).toBe(3)
  setNumberInputValue(countdownInput, '0')
  expect(savedCountdown()).toBe(0)
})

const SAVE_FAILED = '저장하지 못했습니다. 다시 시도하세요.'

function withFailingStorage(run: () => void) {
  const originalSetItem = happyWindow.localStorage.setItem
  Object.defineProperty(happyWindow.localStorage, 'setItem', {
    configurable: true,
    value: () => {
      throw new Error('storage failed')
    },
  })
  try {
    run()
  } finally {
    Object.defineProperty(happyWindow.localStorage, 'setItem', { configurable: true, value: originalSetItem })
  }
}

/** As when the user blocks site data: reading fails as well. */
function withBlockedStorage(run: () => void) {
  const { getItem } = happyWindow.localStorage
  Object.defineProperty(happyWindow.localStorage, 'getItem', {
    configurable: true,
    value: () => {
      throw new Error('storage blocked')
    },
  })
  try {
    withFailingStorage(run)
  } finally {
    Object.defineProperty(happyWindow.localStorage, 'getItem', { configurable: true, value: getItem })
  }
}

test.each(['daily-records', 'app-settings'])('Blocked startup read of %s shows an error before workouts open', (key) => {
  const { getItem } = localStorage
  Object.defineProperty(localStorage, 'getItem', {
    configurable: true,
    value(name: string) {
      if (name === key) throw new DOMException('Access denied', 'SecurityError')
      return getItem.call(localStorage, name)
    },
  })
  try {
    const view = render(<App />)
    expect(view.getByRole('alert').textContent).toContain('운동 기록과 설정을 불러오지 못했습니다.')
    expect(view.queryByRole('navigation')).toBeNull()
  } finally {
    Object.defineProperty(localStorage, 'getItem', { configurable: true, value: getItem })
  }
})

test('Settings reports a denied localStorage getter and recovers on the next save', () => {
  const view = render(<App initialView="settings" />)
  const input = view.container.querySelector('#settings-countdown-sec') as Element
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage') as PropertyDescriptor
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { throw new DOMException('Access denied', 'SecurityError') },
  })
  try {
    setNumberInputValue(input, '3')
    expect(view.getByRole('alert').textContent).toBe(SAVE_FAILED)
  } finally {
    Object.defineProperty(globalThis, 'localStorage', storage)
  }
  setNumberInputValue(input, '4')
  expect(view.queryByRole('alert')).toBeNull()
  expect(JSON.parse(localStorage.getItem('app-settings') ?? '{}').countdownSec).toBe(4)
})

test('Opening history while storage is blocked preserves a failed workout for retry', () => {
  const view = render(<App initialView="squat" />)
  withBlockedStorage(() => {
    fireEvent.click(view.getByRole('button', { name: '스쿼트 완료' }))
    fireEvent.click(getTab(view, '기록'))
    expect(view.getByRole('alert').textContent).toBe('운동 기록을 불러오지 못했습니다.')
  })

  fireEvent.click(getTab(view, '오늘 운동'))
  fireEvent.click(view.getByRole('button', { name: /^푸시업 열기/ }))
  fireEvent.click(view.getByRole('button', { name: '1회 추가' }))
  expect(readStoredRecords()[0]?.squat_completed).toBe(true)
  fireEvent.click(getTab(view, '기록'))
  expect(view.getByText('날짜별 기록')).toBeTruthy()
})

test.each([
  ['Turning an exercise off', (view: ReturnType<typeof render>) => {
    fireEvent.click(view.getByRole('checkbox', { name: '푸시업 활성화' }))
  }],
  ['Changing the countdown', (view: ReturnType<typeof render>) => {
    setNumberInputValue(view.container.querySelector('#settings-countdown-sec') as Element, '3')
  }],
  ['Changing a target', (view: ReturnType<typeof render>) => {
    setNumberInputValue(view.container.querySelector('#settings-target-squat') as Element, '24')
  }],
] as const)('%s in settings shows a failure message until it is stored', (_name, change) => {
  const view = render(<App initialView="settings" />)

  withFailingStorage(() => change(view))
  expect(view.getByRole('alert').textContent).toBe(SAVE_FAILED)

  change(view)
  expect(view.queryByRole('alert')).toBeNull()
})

test('A stored countdown does not hide that a target could not be stored', () => {
  const view = render(<App initialView="settings" />)

  withFailingStorage(() => {
    setNumberInputValue(view.container.querySelector('#settings-target-squat') as Element, '24')
  })
  setNumberInputValue(view.container.querySelector('#settings-countdown-sec') as Element, '3')

  expect(view.getByRole('alert').textContent).toBe(SAVE_FAILED)
})

// happy-dom never puts a controlled value back after a rejected key, so check that part in a real browser.
function typeKeys(input: HTMLInputElement, keys: string[]) {
  for (const key of keys) {
    const value = key === 'Backspace' ? input.value.slice(0, -1) : input.value + key
    fireEvent.input(input, { target: { value } })
  }
}

test('A squat target cleared with backspace and retyped in settings is saved as typed', () => {
  const view = render(<App initialView="settings" />)
  const input = view.container.querySelector<HTMLInputElement>('#settings-target-squat')
  if (!input) throw new Error('squat settings target input not found')
  setNumberInputValue(input, '20')
  fireEvent.blur(input)

  typeKeys(input, ['Backspace', 'Backspace'])
  expect(input.value).toBe('')
  typeKeys(input, ['4', '5'])
  fireEvent.blur(input)

  expect(input.value).toBe('45')
  expect(readStoredRecords()[0]?.squat.target_reps).toBe(45)
})

test('A countdown cleared with backspace and retyped in settings is saved as typed', () => {
  const view = render(<App initialView="settings" />)
  const input = view.container.querySelector<HTMLInputElement>('#settings-countdown-sec')
  if (!input) throw new Error('countdown settings input not found')
  expect(input.value).toBe('5')

  typeKeys(input, ['Backspace', '9'])
  fireEvent.blur(input)

  expect(input.value).toBe('9')
  expect(JSON.parse(happyWindow.localStorage.getItem('app-settings') ?? '{}').countdownSec).toBe(9)
})

test('A settings field left blank keeps the value from before the edit', () => {
  seedTodayRecord({ squat: { target_reps: 20, actual_reps: 0, success: false } })
  const view = render(<App initialView="settings" />)
  const target = view.container.querySelector<HTMLInputElement>('#settings-target-squat')
  const countdown = view.container.querySelector<HTMLInputElement>('#settings-countdown-sec')
  if (!target || !countdown) throw new Error('settings inputs not found')

  // Backspacing 20 passes through 2, which must not survive once the field is blank.
  typeKeys(target, ['Backspace', 'Backspace'])
  expect(readStoredRecords()[0]?.squat.target_reps).toBe(20)
  fireEvent.blur(target)
  expect(target.value).toBe('20')

  typeKeys(countdown, ['Backspace'])
  expect(countdown.value).toBe('')
  fireEvent.blur(countdown)
  expect(countdown.value).toBe('5')
})

test('A settings target typed with a letter in it is not read as an exponent', () => {
  const view = render(<App initialView="settings" />)
  const input = view.container.querySelector<HTMLInputElement>('#settings-target-squat')
  if (!input) throw new Error('squat settings target input not found')

  typeKeys(input, ['Backspace', 'Backspace', '2', 'e', '3'])
  fireEvent.blur(input)

  expect(input.value).toBe('2')
  expect(readStoredRecords()[0]?.squat.target_reps).toBe(2)
})

test('An out-of-range countdown in settings returns to the saved value on blur', () => {
  const view = render(<App initialView="settings" />)
  const input = view.container.querySelector<HTMLInputElement>('#settings-countdown-sec')
  if (!input) throw new Error('countdown settings input not found')

  typeKeys(input, ['9'])
  expect(input.value).toBe('59')
  fireEvent.blur(input)
  expect(input.value).toBe('5')
})

test('Lowering a reps target in settings below the done count marks the exercise successful', async () => {
  seedTodayRecord({ squat: { target_reps: 20, actual_reps: 15, success: false } })
  const view = render(<App initialView="settings" />)
  const targetInput = view.container.querySelector('#settings-target-squat')
  if (!targetInput) throw new Error('squat settings target input not found')

  setNumberInputValue(targetInput, '10')
  await waitFor(() => {
    const stored = readStoredRecords()
    expect(stored[0]?.squat.target_reps).toBe(10)
    expect(stored[0]?.squat.success).toBe(true)
  })
})

test('Switching exercises discards an open direct entry instead of carrying it over', () => {
  const view = render(<App initialView="pushup" />)
  const input = openDoneRepsEntry(view, 'pushup')
  setNumberInputValue(input, '37')

  fireEvent.click(view.getByRole('button', { name: '덤벨 컬' }))

  expect(view.getByText('덤벨 컬 카운터')).toBeTruthy()
  expect(view.container.querySelector('#dumbbell-done-reps')).toBeNull()
  expect(view.container.querySelector('input')).toBeNull()
})

test('Tapping +1, +5 and −1 on the dumbbell screen updates the count and saves it', async () => {
  const view = render(<App initialView="dumbbell" />)

  fireEvent.click(view.getByRole('button', { name: '1회 추가' }))
  fireEvent.click(view.getByRole('button', { name: '5회 추가' }))
  fireEvent.click(view.getByRole('button', { name: '1회 추가' }))
  fireEvent.click(view.getByRole('button', { name: '1회 빼기' }))

  expect(view.getByRole('button', { name: /^완료 횟수 6회/ })).toBeTruthy()
  await waitFor(() => {
    const stored = readStoredRecords()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.dumbbell?.actual_reps).toBe(6)
  })
})

test('Unstarted timed exercises stay unsuccessful when another exercise is saved after a reload', async () => {
  const view = render(<App initialView="squat" />)
  enterDoneReps(view, 'squat', '12')
  await waitFor(() => expect(readStoredRecords()[0]?.squat.actual_reps).toBe(12))
  view.unmount()

  const reopened = render(<App initialView="squat" />)
  enterDoneReps(reopened, 'squat', '13')
  await waitFor(() => expect(readStoredRecords()[0]?.squat.actual_reps).toBe(13))

  const [saved] = readStoredRecords()
  expect(saved?.plank).toMatchObject({ actual_sec: 0, success: false, cancelled: false })
  expect(saved?.deadhang).toMatchObject({ actual_sec: 0, success: false, cancelled: false })
})

test('Stored timed results open as they ended and are judged against a target changed later', async () => {
  const plank = { target_sec: 90, actual_sec: 60, success: false, inactive_time_ratio: 0.25, cancelled: false }
  const deadhang = { target_sec: 30, actual_sec: 20, success: false, inactive_time_ratio: 0, cancelled: true }
  seedTodayRecord({ plank, deadhang })
  const view = render(<App initialView="plank" />)
  expect(view.getByText('결과: 60초')).toBeTruthy()
  fireEvent.click(getChip(view, '데드행'))
  expect(view.getByText('취소됨: 20초')).toBeTruthy()

  fireEvent.click(getChip(view, '스쿼트'))
  enterDoneReps(view, 'squat', '12')
  await waitFor(() => expect(readStoredRecords()[0]?.squat.actual_reps).toBe(12))
  expect(readStoredRecords()[0]).toMatchObject({ plank, deadhang })

  // The plank run reached its goal, so it counts again; the dead hang was cancelled, so it does not.
  fireEvent.click(getTab(view, '설정'))
  setNumberInputValue(view.container.querySelector('#settings-target-plank') as Element, '60')
  setNumberInputValue(view.container.querySelector('#settings-target-deadhang') as Element, '20')
  await waitFor(() => expect(readStoredRecords()[0]).toMatchObject({
    plank: { ...plank, target_sec: 60, success: true },
    deadhang: { ...deadhang, target_sec: 20 },
  }))
})

test('Squat complete shows the same recommendation before and after reload', async () => {
  const view = render(<App initialView="squat" />)

  expect(view.container.querySelector('.recommendation-note')).toBeNull()
  fireEvent.click(view.getByRole('button', { name: '스쿼트 완료' }))

  await waitFor(() => {
    expect(view.container.querySelector('.recommendation-note')).toBeTruthy()
  })
  const recommendation = view.container.querySelector('.recommendation-note')?.textContent
  expect(recommendation).toBeTruthy()
  const [saved] = readStoredRecords()
  expect(saved?.fatigue).toBeGreaterThan(0)
  expect(saved?.F_S).toBeGreaterThan(0)
  view.unmount()

  const restored = render(<App initialView="squat" />)
  expect(restored.container.querySelector('.recommendation-note')?.textContent).toBe(recommendation)
  expect(readStoredRecords()).toEqual([saved])
})

test('Pushup complete shows recommendation', async () => {
  const view = render(<App initialView="pushup" />)

  expect(view.container.querySelector('.recommendation-note')).toBeNull()
  fireEvent.click(view.getByRole('button', { name: '푸시업 완료' }))

  await waitFor(() => {
    expect(view.container.querySelector('.recommendation-note')).toBeTruthy()
  })
})

test('Plank complete and cancel both save/update today record', async () => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
  const cancelView = render(<App initialView="plank" />)
  fireEvent.click(cancelView.getByRole('button', { name: '시작' }))
  await longPress(cancelView.getByRole('button', { name: '취소' }))

  await waitFor(() => {
    const stored = readStoredRecords()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.date).toBe(getTodayDateKey())
    expect(stored[0]?.plank.success).toBe(false)
  })

  cleanup()
  happyWindow.localStorage.clear()

  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
  seedTodayRecord({
    plank: { target_sec: 0, actual_sec: 0, success: false },
    squat: { target_reps: 20, actual_reps: 12, success: false },
    pushup: { target_reps: 15, actual_reps: 10, success: false },
    deadhang: { target_sec: 30, actual_sec: 0, success: false },
  })

  const completeView = render(<App initialView="plank" />)
  fireEvent.click(completeView.getByRole('button', { name: '시작' }))

  await waitFor(() => {
    const stored = readStoredRecords()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.date).toBe(getTodayDateKey())
    expect(stored[0]?.plank.success).toBe(true)
  })
})

test('Deadhang start is disabled when plank is running', () => {
  const view = render(<App initialView="deadhang" initialPlankState="RUNNING" />)
  const startButton = view.getByRole('button', { name: '시작' })

  expect(startButton.hasAttribute('disabled')).toBe(true)
})

test('Plank start is disabled while deadhang is running', () => {
  const view = render(<App initialView="deadhang" />)
  const deadhangStartButton = view.getByRole('button', { name: '시작' })
  fireEvent.click(deadhangStartButton)

  fireEvent.click(getChip(view, '플랭크'))

  const plankStartButton = view.getByRole('button', { name: '시작' })
  expect(plankStartButton.hasAttribute('disabled')).toBe(true)
})

test('Complete click shows save feedback lifecycle for squat', async () => {
  const view = render(<App initialView="squat" />)
  const completeButton = view.getByRole('button', { name: '스쿼트 완료' })

  expect(view.queryByText('저장 중...')).toBeNull()
  expect(view.queryByText('방금 저장됨')).toBeNull()

  fireEvent.click(completeButton)

  expect(view.getByText('저장 중...')).toBeTruthy()
  await waitFor(() => {
    expect(view.getByText('방금 저장됨')).toBeTruthy()
  })
})

test.each([
  ['스쿼트', 'squat', '푸시업'],
  ['푸시업', 'pushup', '덤벨 컬'],
  ['덤벨 컬', 'dumbbell', '스쿼트'],
] as const)('Completing %s reports the save on its own screen only', async (label, id, otherLabel) => {
  const view = render(<App initialView={id} />)
  fireEvent.click(view.getByRole('button', { name: `${label} 완료` }))
  expect(view.getByText('저장 중...')).toBeTruthy()

  fireEvent.click(getChip(view, otherLabel))
  expect(view.queryByText('저장 중...')).toBeNull()

  fireEvent.click(getChip(view, label))
  await waitFor(() => expect(view.getByText('방금 저장됨')).toBeTruthy())
  expect(readStoredRecords()[0]?.[`${id}_completed`]).toBe(true)
})

const DISTINCT_RESULTS: Partial<DailyRecord> = {
  plank: { target_sec: 61, actual_sec: 71, success: true, cancelled: false },
  squat: { target_reps: 22, actual_reps: 32, success: true },
  pushup: { target_reps: 13, actual_reps: 23, success: true },
  deadhang: { target_sec: 34, actual_sec: 44, success: true, cancelled: false },
  dumbbell: { target_reps: 15, actual_reps: 25, success: true },
  squat_completed: true,
  pushup_completed: true,
  dumbbell_completed: true,
}

test('Every exercise shows its own values, recommendation, setting and title', () => {
  seedTodayRecord(DISTINCT_RESULTS)
  const plan = planForDate(readStoredRecords(), addDaysToDateKey(getTodayDateKey(), 1))
  const view = render(<App />)
  const exercises = [
    { label: '플랭크', id: 'plank', title: '플랭크 타이머', actual: '71초', target: '61초', shown: '결과: 71초', next: `${plan.exercises.plank.target}초 (+${plan.exercises.plank.target - 61}초)` },
    { label: '스쿼트', id: 'squat', title: '스쿼트 카운터', actual: '32회', target: '22회', shown: '32/ 22', next: `${plan.exercises.squat.target}회 (+${plan.exercises.squat.target - 22}회)` },
    { label: '푸시업', id: 'pushup', title: '푸시업 카운터', actual: '23회', target: '13회', shown: '23/ 13', next: `${plan.exercises.pushup.target}회 (+${plan.exercises.pushup.target - 13}회)` },
    { label: '데드행', id: 'deadhang', title: '데드행 타이머', actual: '44초', target: '34초', shown: '결과: 44초', next: `${plan.exercises.deadhang.target}초 (+${plan.exercises.deadhang.target - 34}초)` },
    { label: '덤벨 컬', id: 'dumbbell', title: '덤벨 컬 카운터', actual: '25회', target: '15회', shown: '25/ 15', next: `${plan.exercises.dumbbell.target}회 (+${plan.exercises.dumbbell.target - 15}회)` },
  ] as const

  for (const { label, title, actual, target, shown, next } of exercises) {
    fireEvent.click(getTab(view, '오늘 운동'))
    fireEvent.click(view.getByRole('button', { name: `${label} 열기, ${actual} / ${target}, 완료, 내일 추천: ${next}` }))
    const stage = view.container.querySelector('.view-stage')
    expect(stage?.querySelector('h2')?.textContent).toBe(title)
    expect(stage?.textContent).toContain(shown)
    expect(stage?.querySelector('.recommendation-note__target')?.textContent).toBe(`내일 추천: ${next}`)
    expect(stage?.querySelector('.recommendation-note__reason')?.textContent).toBe('초심자 단계 — 안전한 점진적 증량')
  }

  fireEvent.click(getTab(view, '설정'))
  for (const { id, target } of exercises) {
    const input = view.container.querySelector<HTMLInputElement>(`#settings-target-${id}`)
    expect(`${input?.value}${input?.nextElementSibling?.textContent}`).toBe(target)
  }
})

test('Input change save path does not show complete save feedback', async () => {
  const view = render(<App initialView="squat" />)
  enterDoneReps(view, 'squat', '8')

  await waitFor(() => {
    const stored = readStoredRecords()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.squat.actual_reps).toBe(8)
  })
  expect(view.queryByText('저장 중...')).toBeNull()
  expect(view.queryByText('방금 저장됨')).toBeNull()
})

test('A failed count edit overrides completion feedback', async () => {
  const view = render(<App initialView="squat" />)
  fireEvent.click(view.getByRole('button', { name: '스쿼트 완료' }))
  withFailingStorage(() => fireEvent.click(view.getByRole('button', { name: '1회 추가' })))

  expect(readStoredRecords()[0]?.squat.actual_reps).toBe(20)
  expect(view.getByRole('alert').textContent).toBe(SAVE_FAILED)
  // The earlier completion would announce success after 120 ms.
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 180)))
  expect(view.getByRole('alert').textContent).toBe(SAVE_FAILED)
  fireEvent.click(view.getByRole('button', { name: '1회 추가' }))
  expect(readStoredRecords()[0]?.squat.actual_reps).toBe(22)
  expect(view.queryByRole('alert')).toBeNull()
  expect(view.queryByText('방금 저장됨')).toBeNull()
})

test('Failed count edits keep their own errors until a retry succeeds', () => {
  const view = render(<App initialView="squat" />)
  withFailingStorage(() => {
    enterDoneReps(view, 'squat', '8')
    fireEvent.click(getChip(view, '푸시업'))
    expect(view.queryByRole('alert')).toBeNull()
    fireEvent.click(view.getByRole('button', { name: '5회 추가' }))
    expect(view.getByRole('alert').textContent).toBe(SAVE_FAILED)
    fireEvent.click(getChip(view, '스쿼트'))
    expect(view.getByRole('alert').textContent).toBe(SAVE_FAILED)
  })

  fireEvent.click(view.getByRole('button', { name: '1회 추가' }))
  expect(readStoredRecords()[0]?.squat.actual_reps).toBe(9)
  expect(readStoredRecords()[0]?.pushup.actual_reps).toBe(5)
  expect(view.queryByRole('alert')).toBeNull()
  fireEvent.click(getChip(view, '푸시업'))
  expect(view.queryByRole('alert')).toBeNull()
})

test('A failed completion can be retried without changing the count', async () => {
  const view = render(<App initialView="squat" />)
  const completeButton = view.getByRole('button', { name: '스쿼트 완료' })
  const originalSetItem = happyWindow.localStorage.setItem
  Object.defineProperty(happyWindow.localStorage, 'setItem', {
    configurable: true,
    value: () => {
      throw new Error('storage failed')
    },
  })

  try {
    fireEvent.click(completeButton)

    await waitFor(() => {
      expect(view.getByText('저장하지 못했습니다. 다시 시도하세요.')).toBeTruthy()
    })
  } finally {
    Object.defineProperty(happyWindow.localStorage, 'setItem', {
      configurable: true,
      value: originalSetItem,
    })
  }

  expect(readStoredRecords()).toHaveLength(0)
  fireEvent.click(completeButton)
  await waitFor(() => expect(view.getByText('방금 저장됨')).toBeTruthy())
  expect(readStoredRecords()[0]?.squat_completed).toBe(true)
})

describe('App open in two tabs', () => {
  const openTab = (view: 'plank' | 'squat' | 'pushup' | 'settings') => {
    const { container } = render(<App initialView={view} />)
    return { container, ...within(container) }
  }

  const setSquatTarget = (tab: ReturnType<typeof openTab>, value: string) =>
    setNumberInputValue(tab.container.querySelector('#settings-target-squat') as Element, value)

  const storedSettings = () => JSON.parse(happyWindow.localStorage.getItem('app-settings') ?? '{}')

  test('Saving a countdown or toggle preserves settings changed in another tab', () => {
    const first = openTab('settings')
    const second = openTab('settings')

    fireEvent.click(first.getByRole('checkbox', { name: '플랭크 활성화' }))
    setNumberInputValue(second.container.querySelector('#settings-countdown-sec') as Element, '8')
    expect(storedSettings().exercises.plank.enabled).toBe(false)

    fireEvent.click(first.getByRole('checkbox', { name: '스쿼트 활성화' }))
    expect(storedSettings()).toMatchObject({
      countdownSec: 8,
      exercises: { plank: { enabled: false }, squat: { enabled: false } },
    })
  })

  test('A settings retry keeps both the pending change and another tab’s toggle', () => {
    const first = openTab('settings')
    const second = openTab('settings')

    withBlockedStorage(() => {
      setNumberInputValue(first.container.querySelector('#settings-countdown-sec') as Element, '3')
    })
    expect(first.getByRole('alert').textContent).toBe(SAVE_FAILED)
    fireEvent.click(second.getByRole('checkbox', { name: '스쿼트 활성화' }))
    fireEvent.click(first.getByRole('checkbox', { name: '푸시업 활성화' }))
    expect(first.queryByRole('alert')).toBeNull()
    expect(storedSettings()).toMatchObject({
      countdownSec: 3,
      exercises: { squat: { enabled: false }, pushup: { enabled: false } },
    })
  })

  test.each(['this', 'another'])('Paused edits are saved as soon as recovery finishes in %s tab', (tab) => {
    const first = openTab('squat')
    const savedAt = '2026-09-01T00:00:00.000Z'
    localStorage.setItem('pre-restore-backup', JSON.stringify({
      saved_at: savedAt, 'daily-records': null, 'app-settings': null,
    }))
    localStorage.setItem('pending-restore', savedAt)
    fireEvent.click(first.getByRole('button', { name: '스쿼트 완료' }))
    fireEvent.click(first.getByRole('button', { name: '설정' }))
    setNumberInputValue(first.container.querySelector('#settings-countdown-sec') as Element, '3')
    expect(readStoredRecords()).toEqual([])
    expect(storedSettings()).toEqual({})

    if (tab === 'this') {
      fireEvent.click(first.getByText('복원 전 상태로 되돌리기'))
    } else {
      localStorage.removeItem('pending-restore')
      fireEvent(window, Object.assign(new Event('storage'), { key: 'pending-restore', newValue: null }))
    }

    expect(readStoredRecords()[0]?.squat_completed).toBe(true)
    expect(storedSettings().countdownSec).toBe(3)
    expect(first.queryByRole('alert')).toBeNull()
  })

  test('A successful restore in another tab does not retry unrelated failed saves', () => {
    const first = openTab('squat')
    withFailingStorage(() => {
      fireEvent.click(first.getByRole('button', { name: '스쿼트 완료' }))
      fireEvent.click(first.getByRole('button', { name: '설정' }))
      setNumberInputValue(first.container.querySelector('#settings-countdown-sec') as Element, '3')
    })
    seedTodayRecord({ squat: { target_reps: 20, actual_reps: 7, success: false } })
    localStorage.setItem('app-settings', '{"countdownSec":8}')
    fireEvent(window, Object.assign(new Event('storage'), { key: 'pending-restore', newValue: null }))
    expect(readStoredRecords()[0]?.squat.actual_reps).toBe(7)
    expect(storedSettings().countdownSec).toBe(8)
  })

  test('A tab reads restored records only after the restore marker clears', () => {
    const first = openTab('squat')
    localStorage.setItem('pending-restore', '2026-09-01T00:00:00.000Z')
    seedTodayRecord({ squat: { target_reps: 20, actual_reps: 7, success: false } })
    announceSave()
    expect(first.getByRole('button', { name: /^완료 횟수 0회/ })).toBeTruthy()
    localStorage.removeItem('pending-restore')
    fireEvent(window, Object.assign(new Event('storage'), { key: 'pending-restore', newValue: null }))
    expect(first.getByRole('button', { name: /^완료 횟수 7회/ })).toBeTruthy()
  })

  test('Saving one exercise keeps the results another tab stored for the others', () => {
    const first = openTab('squat')
    const second = openTab('pushup')

    fireEvent.click(first.getByRole('button', { name: '스쿼트 완료' }))
    fireEvent.click(second.getByRole('button', { name: '5회 추가' }))

    const [record] = readStoredRecords()
    expect(record?.squat).toEqual({ target_reps: 20, actual_reps: 20, success: true })
    expect(record?.squat_completed).toBe(true)
    expect(record?.pushup.actual_reps).toBe(5)
  })

  test('After a save the tab goes on from the results another tab stored', () => {
    const first = openTab('squat')
    const second = openTab('pushup')

    fireEvent.click(first.getByRole('button', { name: '5회 추가' }))
    fireEvent.click(second.getByRole('button', { name: '1회 추가' }))
    fireEvent.click(second.getByRole('button', { name: '스쿼트' }))
    fireEvent.click(second.getByRole('button', { name: '1회 추가' }))

    expect(readStoredRecords()[0]?.squat.actual_reps).toBe(6)
  })

  function updateCountDuringEntry(typed?: string) {
    const first = openTab('squat')
    const second = openTab('squat')
    fireEvent.click(first.getByRole('button', { name: /^완료 횟수/ }))
    const input = first.getByRole('textbox') as HTMLInputElement
    if (typed !== undefined) setNumberInputValue(input, typed)
    fireEvent.click(second.getByRole('button', { name: '5회 추가' }))
    announceSave()
    return { first, input }
  }

  test("An untouched direct entry follows another tab's count on blur", () => {
    const { input } = updateCountDuringEntry()
    expect(input.value).toBe('5')
    fireEvent.blur(input)
    expect(readStoredRecords()[0].squat.actual_reps).toBe(5)
  })

  test('Adjusting an untouched direct entry uses the updated count', () => {
    const { first } = updateCountDuringEntry()
    fireEvent.click(first.getByRole('button', { name: '1회 추가' }))
    expect(readStoredRecords()[0].squat.actual_reps).toBe(6)
  })

  test("A typed direct entry survives another tab's count update", () => {
    const { input } = updateCountDuringEntry('12')
    expect(input.value).toBe('12')
    fireEvent.blur(input)
    expect(readStoredRecords()[0].squat.actual_reps).toBe(12)
  })

  test('Changing a target keeps the result another tab stored for that exercise', () => {
    const first = openTab('squat')
    const second = openTab('settings')

    fireEvent.click(first.getByRole('button', { name: '스쿼트 완료' }))
    announceSave()
    setSquatTarget(second, '24')

    expect(readStoredRecords()[0]?.squat).toEqual({ target_reps: 24, actual_reps: 20, success: false })
  })

  test('A value this tab saved before is stored again after another tab changed it', () => {
    const first = openTab('settings')
    const second = openTab('settings')

    setSquatTarget(first, '24')
    announceSave()
    setSquatTarget(second, '25')
    announceSave()
    setSquatTarget(first, '24')

    expect(readStoredRecords()[0]?.squat.target_reps).toBe(24)
  })

  test('A result that could not be stored is kept when another tab saves', () => {
    const first = openTab('squat')
    const second = openTab('pushup')

    withFailingStorage(() => fireEvent.click(first.getByRole('button', { name: '스쿼트 완료' })))
    fireEvent.click(second.getByRole('button', { name: '5회 추가' }))
    announceSave()
    fireEvent.click(first.getByRole('button', { name: '플랭크' }))
    fireEvent.click(first.getByRole('button', { name: '덤벨 컬' }))
    fireEvent.click(first.getByRole('button', { name: '1회 추가' }))

    const [record] = readStoredRecords()
    expect(record?.squat_completed).toBe(true)
    expect(record?.pushup.actual_reps).toBe(5)
    expect(record?.dumbbell?.actual_reps).toBe(1)
  })

  test('A result is reported and kept when the browser blocks storage after the app opened', () => {
    const tab = openTab('squat')
    withBlockedStorage(() => fireEvent.click(tab.getByRole('button', { name: '스쿼트 완료' })))
    expect(tab.getByText(SAVE_FAILED)).toBeTruthy()

    fireEvent.click(tab.getByRole('button', { name: '푸시업' }))
    fireEvent.click(tab.getByRole('button', { name: '1회 추가' }))
    expect(readStoredRecords()[0]?.squat_completed).toBe(true)
  })

  test('A target change keeps how much of a hold another tab stored was spent in the background', () => {
    const hold = { target_sec: 60, actual_sec: 60, success: true, cancelled: false }
    seedTodayRecord({ plank: { ...hold, inactive_time_ratio: 0.1 }, deadhang: { target_sec: 30, actual_sec: 0, success: false } })
    const tab = openTab('settings')
    seedTodayRecord({ plank: { ...hold, inactive_time_ratio: 0.8 }, deadhang: { target_sec: 30, actual_sec: 0, success: false } })
    announceSave()

    setNumberInputValue(tab.container.querySelector('#settings-target-plank') as Element, '50')

    expect(readStoredRecords()[0]?.plank.target_sec).toBe(50)
    expect(readStoredRecords()[0]?.plank.inactive_time_ratio).toBeCloseTo(0.8)
    expect(readStoredRecords()[0]?.flag_suspicious).toBe(true)
  })

  test('A running timer goes on when another tab saves', () => {
    happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
    const first = openTab('plank')
    const second = openTab('pushup')

    fireEvent.click(first.getByRole('button', { name: '시작' }))
    fireEvent.click(second.getByRole('button', { name: '5회 추가' }))
    announceSave()

    expect(first.getByRole('button', { name: '일시정지' })).toBeTruthy()
  })
})

test('A failed completion message goes away once a later save stores that day', () => {
  const view = render(<App initialView="squat" />)
  const openChip = (name: string) => fireEvent.click(view.getByRole('button', { name }))
  withFailingStorage(() => {
    fireEvent.click(view.getByRole('button', { name: '스쿼트 완료' }))
    openChip('푸시업')
    fireEvent.click(view.getByRole('button', { name: '1회 추가' }))
    openChip('스쿼트')
    expect(view.getByText(SAVE_FAILED)).toBeTruthy()
  })

  openChip('푸시업')
  fireEvent.click(view.getByRole('button', { name: '1회 추가' }))
  openChip('스쿼트')

  expect(readStoredRecords()[0]?.squat_completed).toBe(true)
  expect(view.queryByText(SAVE_FAILED)).toBeNull()
})

test('In-progress squat draft with reps does not show recommendation on reload', () => {
  seedTodayRecord({
    squat: { target_reps: 20, actual_reps: 12, success: false },
    squat_completed: false,
  })

  const view = render(<App initialView="squat" />)

  expect(view.container.querySelector('.recommendation-note')).toBeNull()
})

test('Completed squat record shows recommendation on reload', () => {
  seedTodayRecord({
    squat: { target_reps: 20, actual_reps: 21, success: true },
    squat_completed: true,
  })

  const view = render(<App initialView="squat" />)

  expect(view.container.querySelector('.recommendation-note')).toBeTruthy()
})

test('In-progress pushup draft with reps does not show recommendation on reload', () => {
  seedTodayRecord({
    pushup: { target_reps: 15, actual_reps: 10, success: false },
    pushup_completed: false,
  })

  const view = render(<App initialView="pushup" />)

  expect(view.container.querySelector('.recommendation-note')).toBeNull()
})

test('Partial today record without plank log keeps plank view in IDLE', () => {
  seedTodayRecord({
    plank: { target_sec: 60, actual_sec: 0, success: false },
    squat: { target_reps: 20, actual_reps: 12, success: false },
    pushup: { target_reps: 15, actual_reps: 0, success: false },
    deadhang: { target_sec: 30, actual_sec: 0, success: false },
  })

  const view = render(<App initialView="plank" />)

  expect(view.getByText('시작')).toBeTruthy()
  expect(view.queryByText('취소')).toBeNull()
})

test('Summary export navigates to shortcuts URL when today record exists', () => {
  seedTodayRecord()
  const view = render(<App initialView="today" />)
  const button = view.getByRole('button', { name: 'Apple 건강에 기록' })

  fireEvent.click(button)

  expect(happyWindow.location.href.startsWith('shortcuts://x-callback-url/run-shortcut?')).toBe(true)
  const parsed = new URL(happyWindow.location.href)
  expect(parsed.searchParams.get('name')).toBe('DailyPlankSquatToHealth')
  expect(parsed.searchParams.get('input')).toBe('text')
  expect(parsed.searchParams.get('text')).toBeTruthy()
})

test('Summary export shows hint when opening Shortcuts throws', () => {
  seedTodayRecord({ flag_suspicious: true })
  const originalLocation = happyWindow.location

  Object.defineProperty(happyWindow, 'location', {
    configurable: true,
    value: {
      get href() {
        return originalLocation.href
      },
      set href(_value: string) {
        throw new Error('blocked')
      },
    },
  })

  try {
    const view = render(<App initialView="today" />)
    const button = view.getByRole('button', { name: 'Apple 건강에 기록' })

    fireEvent.click(button)

    expect(view.getByText('단축어를 열 수 없습니다. 이 기기에서 Apple 단축어를 사용할 수 있는지 확인하세요.')).toBeTruthy()
  } finally {
    Object.defineProperty(happyWindow, 'location', {
      configurable: true,
      value: originalLocation,
    })
  }
})

test('Cancelled plank is not marked completed on the today card but shows its recommendation', async () => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
  const view = render(<App initialView="plank" />)
  fireEvent.click(view.getByRole('button', { name: '시작' }))
  await longPress(view.getByRole('button', { name: '취소' }))
  await waitFor(() => {
    expect(readStoredRecords()).toHaveLength(1)
  })

  fireEvent.click(view.getByRole('button', { name: '오늘 운동 목록으로 돌아가기' }))
  const plankCard = view.getByRole('button', { name: /^플랭크 열기/ })

  expect(plankCard.className).not.toContain('exercise-card--completed')
  expect(plankCard.getAttribute('aria-label')).toContain('내일 추천')
  expect(view.getByText('0 / 5 완료')).toBeTruthy()
})

test('Squat reaching target shows completed mark on the today card', () => {
  seedTodayRecord({
    squat: { target_reps: 20, actual_reps: 21, success: true },
    squat_completed: true,
  })
  const view = render(<App initialView="today" />)
  const squatCard = view.getByRole('button', { name: /^스쿼트 열기/ })

  expect(squatCard.className).toContain('exercise-card--completed')
})

test('Switching paused timers during a cancel hold leaves both paused', async () => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
  const view = render(<App initialView="plank" />)
  for (const label of ['플랭크', '데드행']) {
    fireEvent.click(getChip(view, label))
    fireEvent.click(view.getByRole('button', { name: '시작' }))
    fireEvent.click(view.getByRole('button', { name: '일시정지' }))
  }

  // A keyboard activation of the focused chip can switch exercises during a touch hold.
  const plank = getChip(view, '플랭크')
  plank.focus()
  fireEvent.pointerDown(view.getByRole('button', { name: '취소' }), { pointerId: 7, button: 0, pointerType: 'touch' })
  fireEvent.click(plank)
  expect(view.getByRole('heading', { name: '플랭크 타이머' })).toBeTruthy()
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 700)))

  expect(readStoredRecords()).toHaveLength(0)
  expect(view.getByRole('button', { name: '재개' })).toBeTruthy()
  fireEvent.click(getChip(view, '데드행'))
  expect(view.getByRole('button', { name: '재개' })).toBeTruthy()
})

test('Short tap on plank cancel while running keeps the session running', async () => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
  const view = render(<App initialView="plank" />)
  fireEvent.click(view.getByRole('button', { name: '시작' }))

  const cancel = view.getByRole('button', { name: '취소' })
  fireEvent.pointerDown(cancel, { pointerId: 7, button: 0, pointerType: 'touch' })
  fireEvent.pointerUp(cancel, { pointerId: 7, button: 0, pointerType: 'touch' })
  fireEvent.click(cancel)
  // Plain wait: the running timer keeps scheduling frames, so act() would never settle.
  await new Promise<void>((resolve) => setTimeout(resolve, 700))

  expect(view.getByRole('button', { name: '일시정지' })).toBeTruthy()
  expect(view.container.querySelector('.plank-timer--running')).toBeTruthy()
})

test('Dragging across the cancel button does not swipe to another exercise', () => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
  const view = render(<App initialView="plank" />)
  fireEvent.click(view.getByRole('button', { name: '시작' }))

  const main = view.container.querySelector('main') as HTMLElement
  fireEvent.pointerDown(view.getByRole('button', { name: '취소' }), { clientX: 300, clientY: 220, pointerId: 1, pointerType: 'touch' })
  fireEvent.pointerUp(main, { clientX: 40, clientY: 220, pointerId: 1, pointerType: 'touch' })

  expect(view.getByRole('heading', { name: '플랭크 타이머' })).toBeTruthy()
})

test('다음 운동 after a completed plank opens the next not-completed exercise', async () => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
  seedTodayRecord({
    plank: { target_sec: 0, actual_sec: 0, success: false },
    squat: { target_reps: 20, actual_reps: 21, success: true },
    pushup: { target_reps: 15, actual_reps: 10, success: false },
  })
  const view = render(<App initialView="plank" />)
  fireEvent.click(view.getByRole('button', { name: '시작' }))

  fireEvent.click(await view.findByRole('button', { name: '다음 운동' }))

  expect(view.getByRole('heading', { name: '푸시업 카운터' })).toBeTruthy()
})

test('Moving directly to another timer with 다음 운동 focuses its start button', () => {
  seedTodayRecord({ deadhang: { target_sec: 30, actual_sec: 0, success: false } })
  const view = render(<App initialView="plank" />)
  const next = view.getByRole('button', { name: '다음 운동' })
  next.focus()
  fireEvent.click(next)

  expect(view.getByRole('heading', { name: '데드행 타이머' })).toBeTruthy()
  expect(document.activeElement === view.getByRole('button', { name: '시작' })).toBe(true)
})

test('다음 운동 after a cancelled plank returns to 오늘 운동 when every other exercise is done', async () => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
  seedTodayRecord({ plank: { target_sec: 60, actual_sec: 0, success: false } })
  const view = render(<App initialView="plank" />)
  fireEvent.click(view.getByRole('button', { name: '시작' }))
  await longPress(view.getByRole('button', { name: '취소' }))

  fireEvent.click(await view.findByRole('button', { name: '다음 운동' }))

  expect(view.getByRole('button', { name: /^플랭크 열기/ })).toBeTruthy()
  expect(view.queryByRole('heading', { name: '플랭크 타이머' })).toBeNull()
})

test.each(['plank', 'deadhang'] as const)('Cancelling a first %s countdown leaves it startable with nothing saved', (exercise) => {
  const view = render(<App initialView={exercise} />)
  fireEvent.click(view.getByRole('button', { name: '시작' }))
  fireEvent.click(view.getByRole('button', { name: '취소' }))
  expect(readStoredRecords()).toEqual([])

  fireEvent.click(view.getByRole('button', { name: '시작' }))
  expect(view.container.querySelector('.plank-timer--countdown')).toBeTruthy()
})

test('Stored suspicious warning survives cancelling a first timed countdown', () => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 10 }))
  seedTodayRecord({
    plank: { target_sec: 60, actual_sec: 0, success: false },
    inactive_time_ratio: 0.7,
    flag_suspicious: true,
  })
  const stored = happyWindow.localStorage.getItem('daily-records')
  const view = render(<App initialView="today" />)
  expect(view.container.querySelector('.summary-warning')).toBeTruthy()
  fireEvent.click(view.getByRole('button', { name: /^플랭크 열기/ }))
  fireEvent.click(view.getByRole('button', { name: '시작' }))
  fireEvent.click(view.getByRole('button', { name: '취소' }))
  fireEvent.click(getTab(view, '오늘 운동'))
  expect(view.container.querySelector('.summary-warning')).toBeTruthy()
  expect(happyWindow.localStorage.getItem('daily-records')).toBe(stored)
})

test('Saving during a plank rerun and cancelling it retain the earlier ratios and warning', async () => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
  seedTodayRecord({
    plank: { target_sec: 60, actual_sec: 60, success: true, inactive_time_ratio: 0.7 },
    deadhang: { target_sec: 30, actual_sec: 30, success: true, inactive_time_ratio: 0.2 },
    inactive_time_ratio: 0.7,
    flag_suspicious: true,
  })
  const view = render(<App initialView="plank" initialPlankState="IDLE" />)
  fireEvent.click(view.getByRole('button', { name: '시작' }))
  fireEvent.click(getChip(view, '스쿼트'))
  enterDoneReps(view, 'squat', '12')
  const checkRecord = () => {
    const [record] = readStoredRecords()
    expect(record?.squat.actual_reps).toBe(12)
    expect(record?.plank).toEqual({
      target_sec: 60, actual_sec: 60, success: true, inactive_time_ratio: 0.7, cancelled: false,
    })
    expect(record?.deadhang.inactive_time_ratio).toBeCloseTo(0.2)
    expect(record?.inactive_time_ratio).toBeCloseTo(0.7)
    expect(record?.flag_suspicious).toBe(true)
  }
  await waitFor(checkRecord)
  fireEvent.click(getChip(view, '플랭크'))
  await longPress(view.getByRole('button', { name: '취소' }))
  checkRecord()
  fireEvent.click(getTab(view, '오늘 운동'))
  expect(view.container.querySelector('.summary-warning')).toBeTruthy()
})

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
  fireEvent(document, new Event('visibilitychange'))
}

test.each([
  ['plank', 'deadhang'],
  ['deadhang', 'plank'],
] as const)('Hiding the page during a running %s saves the inactive ratio for that exercise only', async (running, idle) => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
  const realNow = performance.now.bind(performance)
  let skippedMs = 0
  const nowSpy = spyOn(performance, 'now').mockImplementation(() => realNow() + skippedMs)

  try {
    const view = render(<App initialView={running} />)
    fireEvent.click(view.getByRole('button', { name: '시작' }))
    setDocumentHidden(true)
    skippedMs += 12_000
    setDocumentHidden(false)
    skippedMs += 4_000
    await longPress(view.getByRole('button', { name: '취소' }))
    await waitFor(() => expect(readStoredRecords()).toHaveLength(1))

    const [record] = readStoredRecords()
    expect(record?.[running].cancelled).toBe(true)
    expect(record?.[running].inactive_time_ratio).toBeGreaterThan(0.6)
    expect(record?.[running].inactive_time_ratio).toBeLessThan(0.76)
    expect(record?.[idle].inactive_time_ratio).toBe(0)
    expect(record?.flag_suspicious).toBe(true)
  } finally {
    nowSpy.mockRestore()
    Reflect.deleteProperty(document, 'hidden')
  }
})

test.each([
  ['plank', 'completed', { actual_sec: 63, success: true, cancelled: false }],
  ['plank', 'cancelled', { actual_sec: 25, success: false, cancelled: true }],
  ['deadhang', 'completed', { actual_sec: 63, success: true, cancelled: false }],
  ['deadhang', 'cancelled', { actual_sec: 25, success: false, cancelled: true }],
] as const)('Returning to the page keeps a restored %s %s result on screen', (exercise, state, run) => {
  seedTodayRecord({ [exercise]: { target_sec: 60, ...run } })
  const view = render(<App initialView={exercise} />)
  const timer = view.container.querySelector('.plank-timer')
  const restoredText = timer?.textContent
  expect(timer?.classList.contains(`plank-timer--${state}`)).toBe(true)

  try {
    setDocumentHidden(true)
    setDocumentHidden(false)

    expect(timer?.classList.contains(`plank-timer--${state}`)).toBe(true)
    expect(timer?.textContent).toBe(restoredText)
  } finally {
    Reflect.deleteProperty(document, 'hidden')
  }
})

test.each([
  ['플랭크', '데드행', 'plank'],
  ['데드행', '플랭크', 'deadhang'],
] as const)('Paused %s cannot resume while %s is running, and can once it is cancelled', async (pausedLabel, otherLabel, pausedView) => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
  const view = render(<App initialView={pausedView} />)
  fireEvent.click(view.getByRole('button', { name: '시작' }))
  fireEvent.click(view.getByRole('button', { name: '일시정지' }))
  fireEvent.click(getChip(view, otherLabel))
  fireEvent.click(view.getByRole('button', { name: '시작' }))

  fireEvent.click(getChip(view, pausedLabel))
  expect(view.getByRole('button', { name: '재개' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(view.getByRole('button', { name: '재개' }))
  expect(view.container.querySelector('.plank-timer--paused')).toBeTruthy()

  fireEvent.click(getChip(view, otherLabel))
  await longPress(view.getByRole('button', { name: '취소' }))
  fireEvent.click(getChip(view, pausedLabel))
  fireEvent.click(view.getByRole('button', { name: '재개' }))
  expect(view.container.querySelector('.plank-timer--running')).toBeTruthy()
})

test.each([
  ['플랭크', '데드행', 'plank'],
  ['데드행', '플랭크', 'deadhang'],
] as const)('Paused %s cannot resume while %s is counting down, and can once it is cancelled', async (pausedLabel, otherLabel, pausedView) => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 1 }))
  const view = render(<App initialView={pausedView} />)
  fireEvent.click(view.getByRole('button', { name: '시작' }))
  fireEvent.click(await view.findByRole('button', { name: '일시정지' }, { timeout: 3000 }))
  fireEvent.click(getChip(view, otherLabel))
  fireEvent.click(view.getByRole('button', { name: '시작' }))
  expect(view.container.querySelector('.plank-timer--countdown')).toBeTruthy()

  fireEvent.click(getChip(view, pausedLabel))
  expect(view.getByRole('button', { name: '재개' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(view.getByRole('button', { name: '재개' }))
  expect(view.container.querySelector('.plank-timer--paused')).toBeTruthy()

  fireEvent.click(getChip(view, otherLabel))
  fireEvent.click(view.getByRole('button', { name: '취소' }))
  fireEvent.click(getChip(view, pausedLabel))
  fireEvent.click(view.getByRole('button', { name: '재개' }))
  expect(view.container.querySelector('.plank-timer--running')).toBeTruthy()
})

test.each(['plank', 'deadhang'] as const)('Editing a running %s target does not finish the timer on the first digit', (id) => {
  let frame: FrameRequestCallback
  const raf = spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
    frame = callback
    return 1
  })
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
  const view = render(<App initialView={id} />)
  fireEvent.click(view.getByRole('button', { name: '시작' }))
  fireEvent.click(getTab(view, '설정'))
  const field = view.container.querySelector(`#settings-target-${id}`) as HTMLInputElement
  const original = field.value
  const realNow = performance.now.bind(performance)
  const now = spyOn(performance, 'now').mockImplementation(() => realNow() + 5000)
  try {
    setNumberInputValue(field, '1')
    act(() => frame(performance.now()))
    setNumberInputValue(field, '120')
    fireEvent.blur(field)
    expect(readStoredRecords()[0][id]).toMatchObject({ target_sec: 120, actual_sec: 0 })

    for (const text of ['', '1.5']) {
      setNumberInputValue(field, original)
      setNumberInputValue(field, text)
      fireEvent.blur(field)
      expect(field.value).toBe('120')
    }

    field.focus()
    setNumberInputValue(field, '125')
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(readStoredRecords()[0][id].target_sec).toBe(125)
    field.focus()
    setNumberInputValue(field, '130')
    expect(document.activeElement).toBe(field)
    fireEvent.click(getTab(view, '오늘 운동'))
    expect(readStoredRecords()[0][id].target_sec).toBe(130)
    fireEvent.click(view.getByRole('button', { name: id === 'plank' ? /^플랭크 열기/ : /^데드행 열기/ }))
    expect(view.getByRole('button', { name: '일시정지' })).toBeTruthy()
  } finally {
    raf.mockRestore()
    now.mockRestore()
  }
})

test.each([
  ['플랭크', '스쿼트', 'plank'],
  ['데드행', '스쿼트', 'deadhang'],
] as const)('%s cannot be turned off in settings while running or paused, and can once it is cancelled', async (label, otherLabel, initialView) => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
  const view = render(<App initialView={initialView} />)
  const getToggle = (name: string) => view.getByRole('checkbox', { name: `${name} 활성화` }) as HTMLInputElement
  const reopenExercise = () => {
    fireEvent.click(getTab(view, '오늘 운동'))
    fireEvent.click(view.getByRole('button', { name: new RegExp(`^${label} 열기`) }))
  }
  const expectLocked = () => {
    fireEvent.click(getTab(view, '설정'))
    fireEvent.click(getToggle(label))
    expect(getToggle(label).checked).toBe(true)
    expect(getToggle(label).disabled).toBe(true)
    expect(getToggle(label).getAttribute('aria-describedby')).toBe(view.getByText('진행 중인 운동은 끝낸 뒤에 끌 수 있습니다.').id)
  }

  fireEvent.click(view.getByRole('button', { name: '시작' }))
  expectLocked()
  fireEvent.click(getToggle(otherLabel))
  expect(getToggle(otherLabel).checked).toBe(false)

  reopenExercise()
  fireEvent.click(view.getByRole('button', { name: '일시정지' }))
  expectLocked()

  reopenExercise()
  await longPress(view.getByRole('button', { name: '취소' }))
  fireEvent.click(getTab(view, '설정'))
  expect(view.queryByText('진행 중인 운동은 끝낸 뒤에 끌 수 있습니다.')).toBeNull()
  fireEvent.click(getToggle(label))
  expect(getToggle(label).checked).toBe(false)
})

test.each([
  ['플랭크', 'plank'],
  ['데드행', 'deadhang'],
] as const)('%s cannot be turned off in settings while counting down, and can once the countdown is cancelled', (label, initialView) => {
  happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 5 }))
  const view = render(<App initialView={initialView} />)
  const getToggle = () => view.getByRole('checkbox', { name: `${label} 활성화` }) as HTMLInputElement

  fireEvent.click(view.getByRole('button', { name: '시작' }))
  fireEvent.click(getTab(view, '설정'))
  fireEvent.click(getToggle())
  expect(getToggle().checked).toBe(true)

  fireEvent.click(getTab(view, '오늘 운동'))
  fireEvent.click(view.getByRole('button', { name: new RegExp(`^${label} 열기`) }))
  fireEvent.click(view.getByRole('button', { name: '취소' }))
  fireEvent.click(getTab(view, '설정'))
  fireEvent.click(getToggle())
  expect(getToggle().checked).toBe(false)
})

describe('App left open past midnight', () => {
  const FIRST_DAY = '2026-01-05'
  const NEXT_DAY = '2026-01-06'
  let skippedMs = 0
  let nowSpy: ReturnType<typeof spyOn>

  beforeEach(() => {
    happyWindow.localStorage.setItem('app-settings', JSON.stringify({ countdownSec: 0 }))
    skippedMs = 0
    const realNow = performance.now.bind(performance)
    nowSpy = spyOn(performance, 'now').mockImplementation(() => realNow() + skippedMs)
    setClock(FIRST_DAY, '23:58')
  })

  afterEach(() => {
    cleanup()
    nowSpy.mockRestore()
    setSystemTime()
  })

  function setClock(date: string, time: string) {
    setSystemTime(new Date(`${date}T${time}:00`))
  }

  /** A real tap: the press reaches the app before the click does. */
  function tap(element: Element) {
    fireEvent.pointerDown(element, { pointerId: 3, button: 0, pointerType: 'touch' })
    fireEvent.pointerUp(element, { pointerId: 3, button: 0, pointerType: 'touch' })
    fireEvent.click(element)
  }

  function returnToApp() {
    fireEvent(document, new Event('visibilitychange'))
  }

  function storedRecord(date: string): DailyRecord {
    const matches = readStoredRecords().filter((record) => record.date === date)
    expect(matches).toHaveLength(1)
    return matches[0] as DailyRecord
  }

  function setTarget(view: ReturnType<typeof render>, id: string, value: string) {
    const input = view.container.querySelector(`#settings-target-${id}`) as HTMLInputElement
    fireEvent.pointerDown(input)
    fireEvent.input(input, { target: { value } })
    fireEvent.blur(input)
  }

  const openChip = (view: ReturnType<typeof render>, name: string) =>
    tap(view.container.querySelector('.detail-header__chips')?.querySelectorAll('button')[
      ['플랭크', '스쿼트', '푸시업', '데드행', '덤벨 컬'].indexOf(name)
    ] as Element)

  const countLabel = (count: number) => new RegExp(`^완료 횟수 ${count}회`)

  test('A target changed the next morning is saved to the new day and yesterday stays as it was', () => {
    const view = render(<App initialView="settings" />)
    setTarget(view, 'squat', '24')
    const firstDay = storedRecord(FIRST_DAY)

    setClock(NEXT_DAY, '08:00')
    returnToApp()
    setTarget(view, 'squat', '31')

    expect(storedRecord(FIRST_DAY)).toEqual(firstDay)
    expect(storedRecord(NEXT_DAY).squat.target_reps).toBe(31)
  })

  test('A finished day gives way to an empty new day with its own planned targets', () => {
    setClock(FIRST_DAY, '20:00')
    const view = render(<App initialView="squat" />)
    tap(view.getByRole('button', { name: '스쿼트 완료' }))
    const firstDay = storedRecord(FIRST_DAY)
    expect(firstDay.squat_completed).toBe(true)

    setClock(NEXT_DAY, '08:00')
    returnToApp()

    const planned = planForDate([firstDay], NEXT_DAY).exercises.squat.target
    expect(view.getByRole('button', { name: `완료 횟수 0회, 목표 ${planned}회. 눌러서 직접 입력` })).toBeTruthy()
    expect(readStoredRecords()).toEqual([firstDay])

    tap(view.getByRole('button', { name: '1회 추가' }))
    expect(storedRecord(FIRST_DAY)).toEqual(firstDay)
    expect(storedRecord(NEXT_DAY).squat).toEqual({ target_reps: planned, actual_reps: 1, success: false })
  })

  test('Every finished exercise starts the new day empty, with its own planned target', () => {
    setClock(FIRST_DAY, '20:00')
    seedTodayRecord(DISTINCT_RESULTS)
    const view = render(<App />)

    setClock(NEXT_DAY, '08:00')
    returnToApp()

    const plan = planForDate(readStoredRecords(), NEXT_DAY)
    expect(Array.from(view.container.querySelectorAll('.exercise-card'), (card) => card.getAttribute('aria-label'))).toEqual([
      `플랭크 열기, 0초 / ${plan.exercises.plank.target}초`,
      `스쿼트 열기, 0회 / ${plan.exercises.squat.target}회`,
      `푸시업 열기, 0회 / ${plan.exercises.pushup.target}회`,
      `데드행 열기, 0초 / ${plan.exercises.deadhang.target}초`,
      `덤벨 컬 열기, 0회 / ${plan.exercises.dumbbell.target}회`,
    ])
  })

  test('The first tap after midnight counts for the new day even when nothing announced the date change', () => {
    setClock(FIRST_DAY, '20:00')
    const view = render(<App initialView="squat" />)
    tap(view.getByRole('button', { name: '5회 추가' }))

    setClock(NEXT_DAY, '08:00')
    tap(view.getByRole('button', { name: '1회 추가' }))

    expect(storedRecord(FIRST_DAY).squat.actual_reps).toBe(5)
    expect(storedRecord(NEXT_DAY).squat.actual_reps).toBe(1)
  })

  describe('goal alert', () => {
    const originalVibrate = navigator.vibrate
    let alerts = 0

    beforeEach(() => {
      alerts = 0
      Object.defineProperty(navigator, 'vibrate', { configurable: true, value: () => { alerts += 1; return true } })
    })

    afterEach(() => {
      Object.defineProperty(navigator, 'vibrate', { configurable: true, value: originalVibrate })
    })

    test('a goal still sounds on a device without vibration', () => {
      const originalAudio = Object.getOwnPropertyDescriptor(window, 'AudioContext')
      let tones = 0
      class TestAudio {
        currentTime = 0
        createOscillator() {
          return {
            frequency: { value: 0 },
            connect() {},
            start() { tones++ },
            stop() {},
          }
        }
        createGain() { return { gain: { value: 0 }, connect() {} } }
      }
      Object.defineProperty(navigator, 'vibrate', { configurable: true, value: undefined })
      Object.defineProperty(window, 'AudioContext', { configurable: true, value: TestAudio })
      try {
        const view = render(<App initialView="squat" />)
        tap(view.getByRole('button', { name: '스쿼트 완료' }))
        expect(tones).toBe(1)
      } finally {
        if (originalAudio) Object.defineProperty(window, 'AudioContext', originalAudio)
        else Reflect.deleteProperty(window, 'AudioContext')
      }
    })

    describe('when goal audio is unavailable', () => {
      const originalAudio = Object.getOwnPropertyDescriptor(window, 'AudioContext')

      beforeEach(() => {
        Object.defineProperty(window, 'AudioContext', {
          configurable: true,
          value: class {
            constructor() {
              throw new DOMException('Audio context limit reached', 'NotSupportedError')
            }
          },
        })
      })

      afterEach(() => {
        if (originalAudio) Object.defineProperty(window, 'AudioContext', originalAudio)
        else Reflect.deleteProperty(window, 'AudioContext')
      })

      test('squat completion stores the set', () => {
        const view = render(<App initialView="squat" />)
        tap(view.getByRole('button', { name: '스쿼트 완료' }))

        expect(storedRecord(FIRST_DAY)).toMatchObject({
          squat: { actual_reps: 20, success: true },
          squat_completed: true,
        })
      })

      test('plank finishes and stores the run', async () => {
        // Capture the first completed commit before a passive effect can save the run.
        let recordsAtFinish: DailyRecord[] | undefined
        const captureFinish = () => {
          if (document.querySelector('.timer-next')) recordsAtFinish ??= readStoredRecords()
        }
        const view = render(
          <Profiler id="plank" onRender={captureFinish}>
            <App initialView="plank" />
          </Profiler>,
        )
        tap(view.getByRole('button', { name: '시작' }))
        skippedMs += 60_000

        await waitFor(() => expect(view.getByRole('button', { name: /다음 운동/ })).toBeTruthy())
        const record = storedRecord(FIRST_DAY)
        expect(record.plank.success).toBe(true)
        expect(recordsAtFinish).toEqual([record])
      })
    })

    test('Editing a reps target preserves the alert for the actual goal', () => {
      const view = render(<App initialView="squat" />)
      tap(view.getByRole('button', { name: '5회 추가' }))
      tap(getTab(view, '설정'))
      const input = view.container.querySelector('#settings-target-squat') as HTMLInputElement
      typeKeys(input, ['Backspace', 'Backspace', '3', '0'])
      fireEvent.blur(input)
      expect(alerts).toBe(0)

      tap(getTab(view, '오늘 운동'))
      tap(view.getByRole('button', { name: /^스쿼트 열기/ }))
      enterDoneReps(view, 'squat', '30')
      expect(alerts).toBe(1)
    })

    test.each(['blur', 'Enter', 'tab switch without blur'])('Finishing a lowered reps target alerts once on %s', (finish) => {
      const view = render(<App initialView="pushup" />)
      tap(view.getByRole('button', { name: '5회 추가' }))
      tap(getTab(view, '설정'))
      const input = view.container.querySelector('#settings-target-pushup') as HTMLInputElement
      input.focus()
      setNumberInputValue(input, '5')
      expect(storedRecord(FIRST_DAY).pushup).toMatchObject({ target_reps: 5, success: true })
      expect(alerts).toBe(0)

      if (finish === 'Enter') fireEvent.keyDown(input, { key: 'Enter' })
      else if (finish === 'blur') fireEvent.blur(input)
      else tap(getTab(view, '오늘 운동'))
      expect(alerts).toBe(1)
      if (finish !== 'tab switch without blur') tap(getTab(view, '오늘 운동'))
      tap(view.getByRole('button', { name: /^푸시업 열기/ }))
      tap(view.getByRole('button', { name: '1회 추가' }))
      expect(alerts).toBe(1)
    })

    test('Every exercise alerts once when its own goal is reached', async () => {
      const view = render(<App initialView="squat" />)
      for (const [label, prefix, target] of [['스쿼트', 'squat', 20], ['푸시업', 'pushup', 15], ['덤벨 컬', 'dumbbell', 10]] as const) {
        openChip(view, label)
        alerts = 0
        enterDoneReps(view, prefix, String(target - 1))
        expect(alerts).toBe(0)
        tap(view.getByRole('button', { name: '1회 추가' }))
        expect(alerts).toBe(1)
        tap(view.getByRole('button', { name: '1회 추가' }))
        expect(alerts).toBe(1)
      }

      for (const [label, targetSec] of [['플랭크', 60], ['데드행', 30]] as const) {
        openChip(view, label)
        alerts = 0
        tap(view.getByRole('button', { name: '시작' }))
        skippedMs += targetSec * 1000
        await waitFor(() => expect(view.getByRole('button', { name: /다음 운동/ })).toBeTruthy())
        expect(alerts).toBe(1)
      }
    })

    test('Same-day count sync keeps an already reached goal silent', () => {
      const view = render(<App initialView="squat" />)
      tap(view.getByRole('button', { name: '스쿼트 완료' }))
      expect(alerts).toBe(1)

      const record = storedRecord(FIRST_DAY)
      record.squat.actual_reps = 21
      happyWindow.localStorage.setItem('daily-records', JSON.stringify([record]))
      announceSave()
      tap(view.getByRole('button', { name: '1회 추가' }))

      expect(storedRecord(FIRST_DAY).squat.actual_reps).toBe(22)
      expect(alerts).toBe(1)
    })

    test('A new day alerts again for a goal already reached the day before', () => {
      const view = render(<App initialView="squat" />)
      enterDoneReps(view, 'squat', '30')
      tap(view.getByRole('button', { name: '스쿼트 완료' }))
      expect(alerts).toBe(1)

      setClock(NEXT_DAY, '08:00')
      returnToApp()
      enterDoneReps(view, 'squat', '30')
      expect(alerts).toBe(2)
    })
  })

  test('A reps set in progress at midnight is saved to the day it started, the next set to the new day', () => {
    const view = render(<App initialView="squat" />)
    tap(view.getByRole('button', { name: '5회 추가' }))

    setClock(NEXT_DAY, '00:01')
    returnToApp()
    tap(view.getByRole('button', { name: '5회 추가' }))
    expect(view.getByRole('button', { name: countLabel(10) })).toBeTruthy()
    tap(view.getByRole('button', { name: '스쿼트 완료' }))

    expect(readStoredRecords()).toHaveLength(1)
    expect(storedRecord(FIRST_DAY).squat.actual_reps).toBe(10)
    expect(storedRecord(FIRST_DAY).squat_completed).toBe(true)
    expect(view.getByText('자정 전에 시작한 운동이라 1월 5일 기록에 저장했습니다.')).toBeTruthy()
    expect(view.getByRole('button', { name: countLabel(0) })).toBeTruthy()

    tap(view.getByRole('button', { name: '1회 추가' }))
    expect(storedRecord(FIRST_DAY).squat.actual_reps).toBe(10)
    expect(storedRecord(NEXT_DAY).squat.actual_reps).toBe(1)
  })

  test('A count left open overnight is dropped instead of being added to the new day', () => {
    setClock(FIRST_DAY, '20:00')
    const view = render(<App initialView="squat" />)
    tap(view.getByRole('button', { name: countLabel(0) }))
    const input = view.container.querySelector('#squat-done-reps') as HTMLInputElement
    fireEvent.input(input, { target: { value: '15' } })

    setClock(NEXT_DAY, '08:00')
    returnToApp()

    expect(view.container.querySelector('#squat-done-reps')).toBeNull()
    expect(view.getByRole('button', { name: countLabel(0) })).toBeTruthy()
    expect(readStoredRecords()).toEqual([])
  })

  test.each([
    ['plank', '플랭크', '데드행'],
    ['deadhang', '데드행', '플랭크'],
  ] as const)('A failed timer save for %s stays visible until the next save succeeds', async (id, label, other) => {
    const view = render(<App initialView={id} />)
    tap(view.getByRole('button', { name: '시작' }))
    const originalSetItem = happyWindow.localStorage.setItem
    Object.defineProperty(happyWindow.localStorage, 'setItem', { configurable: true, value: () => { throw new Error('storage failed') } })
    try {
      skippedMs += 65_000
      await view.findByText(/^결과:/)
      expect(readStoredRecords()).toHaveLength(0)
      expect((await view.findByRole('alert')).textContent).toContain('저장하지 못했습니다')
      openChip(view, other)
      expect(view.queryByRole('alert')).toBeNull()
      openChip(view, label)
      expect(view.getByRole('alert')).toBeTruthy()
    } finally {
      Object.defineProperty(happyWindow.localStorage, 'setItem', { configurable: true, value: originalSetItem })
    }

    openChip(view, '스쿼트')
    tap(view.getByRole('button', { name: '1회 추가' }))
    openChip(view, label)
    expect(storedRecord(FIRST_DAY)[id].success).toBe(true)
    expect(view.queryByRole('alert')).toBeNull()
  })

  test('A hold running at midnight is saved to the day it started while squats done after midnight go to the new day', async () => {
    const view = render(<App initialView="plank" />)
    tap(view.getByRole('button', { name: '시작' }))

    setClock(NEXT_DAY, '00:00')
    returnToApp()
    expect(view.getByRole('button', { name: '일시정지' })).toBeTruthy()
    openChip(view, '스쿼트')
    tap(view.getByRole('button', { name: '5회 추가' }))
    expect(storedRecord(NEXT_DAY).plank.actual_sec).toBe(0)

    skippedMs += 90_000
    await waitFor(() => expect(readStoredRecords()).toHaveLength(2))

    const firstDay = storedRecord(FIRST_DAY)
    expect(firstDay.plank.success).toBe(true)
    expect(firstDay.plank.actual_sec).toBeGreaterThanOrEqual(60)
    expect(firstDay.squat.actual_reps).toBe(0)
    expect(storedRecord(NEXT_DAY).squat.actual_reps).toBe(5)
    expect(storedRecord(NEXT_DAY).plank).toMatchObject({ actual_sec: 0, success: false })

    openChip(view, '플랭크')
    expect(view.getByRole('button', { name: '시작' })).toBeTruthy()
    expect(view.getByText('자정 전에 시작한 운동이라 1월 5일 기록에 저장했습니다.')).toBeTruthy()
  })

  test('A hold paused overnight keeps its day, and a target set the next day is the new day’s', async () => {
    const view = render(<App initialView="plank" />)
    tap(view.getByRole('button', { name: '시작' }))
    skippedMs += 20_000
    tap(view.getByRole('button', { name: '일시정지' }))

    setClock(NEXT_DAY, '08:00')
    returnToApp()
    tap(view.getByRole('button', { name: '설정' }))
    setTarget(view, 'plank', '75')
    expect(storedRecord(NEXT_DAY).plank).toMatchObject({ target_sec: 75, actual_sec: 0 })

    tap(view.getByRole('button', { name: '오늘 운동' }))
    tap(view.getByRole('button', { name: /^플랭크 열기/ }))
    await longPress(view.getByRole('button', { name: '취소' }))

    expect(storedRecord(FIRST_DAY).plank).toMatchObject({ target_sec: 60, actual_sec: 20, success: false, cancelled: true })
    expect(storedRecord(NEXT_DAY).plank).toMatchObject({ target_sec: 75, actual_sec: 0 })
    tap(view.getByRole('button', { name: '설정' }))
    expect((view.container.querySelector('#settings-target-plank') as HTMLInputElement).value).toBe('75')
  })

  test('A result that could not be stored before midnight is stored to its own day by the next save', () => {
    const view = render(<App initialView="squat" />)
    withFailingStorage(() => tap(view.getByRole('button', { name: '스쿼트 완료' })))
    expect(readStoredRecords()).toEqual([])

    setClock(NEXT_DAY, '08:00')
    returnToApp()
    tap(view.getByRole('button', { name: '1회 추가' }))

    expect(storedRecord(FIRST_DAY).squat_completed).toBe(true)
    expect(storedRecord(NEXT_DAY).squat.actual_reps).toBe(1)
  })

  test('A set finished after midnight while storage is blocked is stored to its own day by the next save', () => {
    const view = render(<App initialView="squat" />)
    tap(view.getByRole('button', { name: '5회 추가' }))
    setClock(NEXT_DAY, '00:01')
    withBlockedStorage(() => tap(view.getByRole('button', { name: '스쿼트 완료' })))
    expect(storedRecord(FIRST_DAY).squat_completed).toBe(false)

    tap(view.getByRole('button', { name: '1회 추가' }))

    expect(storedRecord(FIRST_DAY).squat.actual_reps).toBe(5)
    expect(storedRecord(FIRST_DAY).squat_completed).toBe(true)
    expect(storedRecord(NEXT_DAY).squat.actual_reps).toBe(1)
  })

  test('A record another window already saved for the new day is shown, not overwritten', () => {
    const view = render(<App initialView="squat" />)
    tap(view.getByRole('button', { name: '스쿼트 완료' }))
    const firstDay = storedRecord(FIRST_DAY)
    const otherWindow = { ...firstDay, date: NEXT_DAY, squat: { target_reps: 22, actual_reps: 7, success: false }, squat_completed: false }
    happyWindow.localStorage.setItem('daily-records', JSON.stringify([firstDay, otherWindow]))

    setClock(NEXT_DAY, '08:00')
    returnToApp()
    tap(view.getByRole('button', { name: '1회 추가' }))

    expect(storedRecord(FIRST_DAY)).toEqual(firstDay)
    expect(storedRecord(NEXT_DAY).squat.actual_reps).toBe(8)
  })

  test.each([
    ['its target changed', { squat: { target_reps: 24, actual_reps: 5, success: false } }, FIRST_DAY, 6],
    ['it completed', { squat: { target_reps: 20, actual_reps: 20, success: true }, squat_completed: true }, NEXT_DAY, 1],
  ])('A set in progress at midnight goes on by whether another tab said %s', (_name, change, day, count) => {
    const view = render(<App initialView="squat" />)
    tap(view.getByRole('button', { name: '5회 추가' }))
    happyWindow.localStorage.setItem('daily-records', JSON.stringify([{ ...storedRecord(FIRST_DAY), ...change }]))
    fireEvent(window, Object.assign(new Event('storage'), { key: 'daily-records' }))

    setClock(NEXT_DAY, '00:01')
    returnToApp()
    tap(view.getByRole('button', { name: '1회 추가' }))

    expect(storedRecord(day).squat.actual_reps).toBe(count)
  })

  test('Finishing an overnight hold keeps what another window saved for today', async () => {
    const view = render(<App initialView="plank" />)
    tap(view.getByRole('button', { name: '시작' }))
    skippedMs += 20_000
    tap(view.getByRole('button', { name: '일시정지' }))
    setClock(NEXT_DAY, '08:00')
    returnToApp()
    openChip(view, '스쿼트')
    tap(view.getByRole('button', { name: '5회 추가' }))
    const today = storedRecord(NEXT_DAY)
    const otherWindow = { ...today, squat: { ...today.squat, actual_reps: 10 } }
    happyWindow.localStorage.setItem('daily-records', JSON.stringify([otherWindow]))

    openChip(view, '플랭크')
    await longPress(view.getByRole('button', { name: '취소' }))

    expect(storedRecord(FIRST_DAY).plank.actual_sec).toBe(20)
    expect(storedRecord(NEXT_DAY).squat.actual_reps).toBe(10)
    expect(storedRecord(NEXT_DAY).fatigue).not.toBe(today.fatigue)
  })

  test.each([
    ['closed with Escape', (input: HTMLInputElement) => fireEvent.keyDown(input, { key: 'Escape' })],
    ['confirmed unchanged', (input: HTMLInputElement) => fireEvent.submit(input.form as HTMLFormElement)],
  ])('A direct entry opened before midnight and %s does not hold the next set back', (_name, close) => {
    const view = render(<App initialView="squat" />)
    close(openDoneRepsEntry(view, 'squat'))

    setClock(NEXT_DAY, '00:01')
    tap(view.getByRole('button', { name: '1회 추가' }))

    expect(readStoredRecords().map((record) => record.date)).toEqual([NEXT_DAY])
  })

  test('A direct entry left behind by switching exercises does not hold the next set back', () => {
    const view = render(<App initialView="squat" />)
    openDoneRepsEntry(view, 'squat')
    openChip(view, '푸시업')

    setClock(NEXT_DAY, '00:01')
    openChip(view, '스쿼트')
    tap(view.getByRole('button', { name: '1회 추가' }))

    expect(readStoredRecords().map((record) => record.date)).toEqual([NEXT_DAY])
  })

  test('The note about an unsaved overnight hold changes once a later save stores it', async () => {
    const view = render(<App initialView="plank" />)
    tap(view.getByRole('button', { name: '시작' }))
    skippedMs += 20_000
    tap(view.getByRole('button', { name: '일시정지' }))
    setClock(NEXT_DAY, '08:00')
    returnToApp()
    const cancel = view.getByRole('button', { name: '취소' })
    const originalSetItem = happyWindow.localStorage.setItem
    Object.defineProperty(happyWindow.localStorage, 'setItem', { configurable: true, value: () => { throw new Error('storage failed') } })
    try {
      await longPress(cancel)
    } finally {
      Object.defineProperty(happyWindow.localStorage, 'setItem', { configurable: true, value: originalSetItem })
    }
    expect(view.getByText(/저장하지 못했습니다/)).toBeTruthy()

    openChip(view, '스쿼트')
    tap(view.getByRole('button', { name: '1회 추가' }))
    openChip(view, '플랭크')

    expect(storedRecord(FIRST_DAY).plank.actual_sec).toBe(20)
    expect(view.queryByText(/저장하지 못했습니다/)).toBeNull()
    expect(view.getByText('자정 전에 시작한 운동이라 1월 5일 기록에 저장했습니다.')).toBeTruthy()
  })
})

test('settings fields identify the exercise and unit when navigating by textbox', () => {
  const view = render(<App initialView="settings" />)
  for (const [name, id] of [
    ['플랭크 목표 (초)', 'target-plank'],
    ['스쿼트 목표 (회)', 'target-squat'],
    ['푸시업 목표 (회)', 'target-pushup'],
    ['데드행 목표 (초)', 'target-deadhang'],
    ['덤벨 컬 목표 (회)', 'target-dumbbell'],
    ['카운트다운 (초)', 'countdown-sec'],
  ]) {
    expect(view.getByRole('textbox', { name }).id).toBe(`settings-${id}`)
  }
})

test('opening and leaving a workout keeps focus on the selected exercise', () => {
  const view = render(<App />)
  const card = view.getByRole('button', { name: /^푸시업 열기/ })
  card.focus()
  fireEvent.click(card)
  expect(document.activeElement).toBe(getChip(view, '푸시업'))

  const back = view.getByRole('button', { name: '오늘 운동 목록으로 돌아가기' })
  back.focus()
  fireEvent.click(back)
  expect(document.activeElement).toBe(view.getByRole('button', { name: /^푸시업 열기/ }))
})

test('switching tabs takes keyboard users to the new screen heading', () => {
  const view = render(<App />)
  for (const [name, title] of [['기록', '운동 통계'], ['설정', '설정'], ['오늘 운동', '오늘 운동']]) {
    fireEvent.click(view.getByRole('button', { name }))
    expect(document.activeElement).toBe(view.getByRole('heading', { name: title }))
  }
})

test('today progress has its own accessible name and reflects the enabled exercises', () => {
  const view = render(<App />)
  const progress = view.getByRole('progressbar', { name: '오늘 진행률' })
  expect(progress.getAttribute('max')).toBe('5')
  expect(progress.getAttribute('value')).toBe('0')
})

test('opening and switching workouts starts at the top of the scrollable panel', () => {
  const view = render(<App />)
  const stage = () => view.container.querySelector('.view-stage') as HTMLElement
  stage().scrollTop = 150
  fireEvent.click(view.getByRole('button', { name: /^데드행 열기/ }))
  expect(stage().scrollTop).toBe(0)
  stage().scrollTop = 80
  fireEvent.click(getChip(view, '플랭크'))
  expect(stage().scrollTop).toBe(0)
})

test('pinch zoom reserves sideways drags for panning until the viewport returns to normal', () => {
  const viewport = Object.assign(new happyWindow.EventTarget(), { scale: 1 })
  const original = Object.getOwnPropertyDescriptor(window, 'visualViewport')
  Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true })
  try {
    const view = render(<App initialView="squat" />)
    const main = view.getByRole('main')
    function zoom(scale: number) {
      viewport.scale = scale
      act(() => { viewport.dispatchEvent(new happyWindow.Event('resize')) })
    }
    zoom(2)
    expect(main.classList.contains('main-content--swipe')).toBe(false)
    swipe(main, 260, 120)
    expect(view.getByText('스쿼트 카운터')).toBeTruthy()

    zoom(1)
    expect(main.classList.contains('main-content--swipe')).toBe(true)
    swipe(main, 260, 120)
    expect(view.getByText('푸시업 카운터')).toBeTruthy()
  } finally {
    if (original) Object.defineProperty(window, 'visualViewport', original)
    else Reflect.deleteProperty(window, 'visualViewport')
  }
})
