import { afterEach, beforeEach, expect, test } from 'bun:test'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { Window } from 'happy-dom'
import App from '../app'
import BackupRestore from './backup-restore'
import { loadAllRecords, saveRecord } from '../storage/daily-record'
import { loadSettings, saveSettings } from '../storage/settings'
import type { DailyRecord } from '../types'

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

// Other test files swap the global localStorage; start each test from an empty store.
beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
})

function sampleRecord(date: string, plankSec: number): DailyRecord {
  return {
    date,
    plank: { target_sec: 60, actual_sec: plankSec, success: true },
    squat: { target_reps: 20, actual_reps: 20, success: true },
    pushup: { target_reps: 15, actual_reps: 15, success: true },
    deadhang: { target_sec: 30, actual_sec: 30, success: true },
    dumbbell: null,
    fatigue: 0.4,
    F_P: 0.3,
    F_S: 0.2,
    F_U: 0.1,
    F_D: 0.05,
    F_DB: 0.05,
    F_total_raw: 0.5,
    inactive_time_ratio: 0,
    flag_suspicious: false,
    squat_completed: false,
    pushup_completed: false,
    dumbbell_completed: false,
  }
}

// Export from the component itself so the restore path exercises a real file.
function exportBackupText(): string {
  let exported = ''
  const view = render(<BackupRestore onRestored={() => {}} downloadFile={(_, contents) => { exported = contents }} />)
  fireEvent.click(view.getByText('백업 내보내기'))
  view.unmount()
  return exported
}

function chooseFile(input: HTMLElement, text: string) {
  const file = new happyWindow.File([text], 'backup.json', { type: 'application/json' })
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  fireEvent.change(input)
}

test.each(['export', 'preview'])('Blocked storage during %s shows an error and leaves the data alone', async (action) => {
  saveRecord(sampleRecord('2026-09-01', 60))
  const text = exportBackupText()
  let downloaded = false
  const view = render(<BackupRestore onRestored={() => {}} downloadFile={() => { downloaded = true }} />)
  const { getItem } = localStorage
  Object.defineProperty(localStorage, 'getItem', {
    configurable: true,
    value() { throw new DOMException('Access denied', 'SecurityError') },
  })
  try {
    if (action === 'export') fireEvent.click(view.getByText('백업 내보내기'))
    else chooseFile(view.getByLabelText('파일에서 복원'), text)
    await waitFor(() => expect(view.getByRole('status').textContent).toBe('브라우저 저장소를 읽지 못했습니다.'))
    expect(downloaded).toBe(false)
    expect(view.queryByText('복원 적용')).toBeNull()
  } finally {
    Object.defineProperty(localStorage, 'getItem', { configurable: true, value: getItem })
  }
  expect(loadAllRecords()[0]?.plank.actual_sec).toBe(60)
})

test('export downloads a JSON file name with the export date', () => {
  saveRecord(sampleRecord('2026-09-01', 60))
  let fileName = ''
  const view = render(<BackupRestore onRestored={() => {}} downloadFile={(name) => { fileName = name }} />)

  fireEvent.click(view.getByText('백업 내보내기'))

  expect(fileName).toMatch(/^daily-plank-squat-backup-\d{4}-\d{2}-\d{2}\.json$/)
  expect(view.getByRole('status').textContent).toContain('기록 1개를 내보냈습니다')
})

test('restore previews conflicts and applies the chosen record on confirm', async () => {
  saveRecord(sampleRecord('2026-09-01', 90))
  saveRecord(sampleRecord('2026-09-02', 45))
  const text = exportBackupText()
  saveRecord(sampleRecord('2026-09-01', 10))

  let restored = 0
  const view = render(<BackupRestore onRestored={() => { restored += 1 }} />)
  chooseFile(view.getByLabelText('파일에서 복원'), text)

  const preview = await waitFor(() => view.getByRole('region', { name: '복원 미리보기' }))
  expect(preview.textContent).toContain('새 기록 0일, 동일 1일, 충돌 1일')
  expect(preview.textContent).toContain('2026-09-01')

  fireEvent.click(view.getByLabelText(/백업 기록 사용/))
  fireEvent.click(view.getByText('복원 적용'))

  expect(restored).toBe(1)
  expect(loadAllRecords().map((r) => r.plank.actual_sec)).toEqual([90, 45])
})

test.each(['settings', 'workout'])('a stale %s choice requires a fresh preview before retrying', async (changed) => {
  const date = '2026-09-01'
  saveRecord(sampleRecord(date, 90))
  const text = exportBackupText()
  saveRecord(sampleRecord(date, 65))
  saveSettings({ ...loadSettings(), countdownSec: 3 })

  let restored = 0
  const view = render(<BackupRestore onRestored={() => { restored++ }} />)
  const input = view.getByLabelText('파일에서 복원')
  chooseFile(input, text)
  fireEvent.click(await view.findByLabelText(/백업 기록 사용/))
  if (changed === 'settings') saveSettings({ ...loadSettings(), countdownSec: 8 })
  else saveRecord(sampleRecord(date, 75))
  fireEvent.click(view.getByText('복원 적용'))

  expect(restored).toBe(0)
  expect(document.activeElement).toBe(input)
  expect(loadSettings().countdownSec).toBe(changed === 'settings' ? 8 : 3)
  expect(loadAllRecords()[0].plank.actual_sec).toBe(changed === 'workout' ? 75 : 65)
  expect(view.getByRole('status').textContent).toContain('백업 파일을 다시 선택')
  expect(view.queryByText('복원 적용')).toBeNull()

  chooseFile(input, text)
  fireEvent.click(await view.findByLabelText(/백업 기록 사용/))
  fireEvent.click(view.getByText('복원 적용'))
  expect(restored).toBe(1)
  expect(loadAllRecords()[0].plank.actual_sec).toBe(90)
  expect(loadSettings().countdownSec).toBe(5)
})

test.each(['new', 'identical'])('a newly conflicting %s date stops the whole restore', async (kind) => {
  const date = '2026-09-01'
  saveRecord(sampleRecord(date, 90))
  saveRecord(sampleRecord('2026-09-02', 60))
  const text = exportBackupText()
  localStorage.clear()
  if (kind === 'identical') saveRecord(sampleRecord(date, 90))

  let restored = false
  const view = render(<BackupRestore onRestored={() => { restored = true }} />)
  chooseFile(view.getByLabelText('파일에서 복원'), text)
  const apply = await view.findByText('복원 적용')
  saveRecord(sampleRecord(date, 75))
  fireEvent.click(apply)

  expect(restored).toBe(false)
  expect(loadAllRecords()).toEqual([sampleRecord(date, 75)])
  expect(view.getByRole('status').textContent).toContain('백업 파일을 다시 선택')
})

test('restore keeps settings changed after a preview without a settings choice', async () => {
  const text = exportBackupText()
  let restored = false
  const view = render(<BackupRestore onRestored={() => { restored = true }} />)
  chooseFile(view.getByLabelText('파일에서 복원'), text)
  const apply = await waitFor(() => view.getByText('복원 적용'))
  expect(view.queryByLabelText('설정도 복원')).toBeNull()

  saveSettings({ ...loadSettings(), countdownSec: 8 })
  fireEvent.click(apply)

  expect(restored).toBe(true)
  expect(loadSettings().countdownSec).toBe(8)
})

test.each([true, false])('restore honors the visible settings choice (checked=%p)', async (checked) => {
  const original = loadSettings()
  const text = exportBackupText()
  saveSettings({ ...original, countdownSec: 8 })
  const view = render(<BackupRestore onRestored={() => {}} />)
  chooseFile(view.getByLabelText('파일에서 복원'), text)
  const checkbox = await waitFor(() => view.getByLabelText('설정도 복원'))
  expect((checkbox as HTMLInputElement).checked).toBe(true)
  if (!checked) fireEvent.click(checkbox)
  fireEvent.click(view.getByText('복원 적용'))

  expect(loadSettings().countdownSec).toBe(checked ? original.countdownSec : 8)
})

test('a failed restore write reports the error and can be retried', async () => {
  saveRecord(sampleRecord('2026-09-01', 60))
  const text = exportBackupText()
  localStorage.clear()
  let restored = false
  const view = render(<BackupRestore onRestored={() => { restored = true }} />)
  chooseFile(view.getByLabelText('파일에서 복원'), text)
  const apply = await view.findByText('복원 적용')
  const { setItem } = localStorage
  try {
    Object.defineProperty(localStorage, 'setItem', {
      configurable: true,
      value() { throw new DOMException('Storage full', 'QuotaExceededError') },
    })
    fireEvent.click(apply)
    expect(restored).toBe(false)
    expect(view.getByRole('status').textContent).toContain('복원하지 못했습니다')
    expect(loadAllRecords()).toEqual([])
  } finally {
    Object.defineProperty(localStorage, 'setItem', { configurable: true, value: setItem })
  }
  fireEvent.click(view.getByText('복원 적용'))
  expect(restored).toBe(true)
  expect(loadAllRecords()[0].plank.actual_sec).toBe(60)
})

test('cancel leaves storage untouched', async () => {
  saveRecord(sampleRecord('2026-09-01', 90))
  const text = exportBackupText()
  saveRecord(sampleRecord('2026-09-01', 10))
  const before = localStorage.getItem('daily-records')

  const view = render(<BackupRestore onRestored={() => {}} />)
  chooseFile(view.getByLabelText('파일에서 복원'), text)
  await waitFor(() => view.getByRole('region', { name: '복원 미리보기' }))
  fireEvent.click(view.getByLabelText(/백업 기록 사용/))
  view.getByText('취소').focus()
  fireEvent.click(view.getByText('취소'))
  expect(document.activeElement).toBe(view.getByLabelText('파일에서 복원'))

  expect(view.queryByRole('region', { name: '복원 미리보기' })).toBeNull()
  expect(localStorage.getItem('daily-records')).toBe(before)
  expect(localStorage.getItem('pre-restore-backup')).toBeNull()
})

test('invalid file shows an error and changes nothing', async () => {
  saveRecord(sampleRecord('2026-09-01', 90))
  const before = localStorage.getItem('daily-records')

  const view = render(<BackupRestore onRestored={() => {}} />)
  chooseFile(view.getByLabelText('파일에서 복원'), '{"app":"daily-plank-squat","schema_version":1,"records":"oops"}')

  await waitFor(() => expect(view.getByRole('status').textContent).toContain('잘못된 백업 파일입니다'))
  expect(view.queryByRole('region', { name: '복원 미리보기' })).toBeNull()
  expect(localStorage.getItem('daily-records')).toBe(before)
})

function chooseFakeFile(input: HTMLElement, text: () => Promise<string>) {
  Object.defineProperty(input, 'files', { value: [{ text }], configurable: true })
  fireEvent.change(input)
}

test('stale read is ignored and the preview is withdrawn while reading', async () => {
  saveRecord(sampleRecord('2026-09-01', 90))
  const firstText = exportBackupText()
  saveRecord(sampleRecord('2026-09-02', 45))
  const secondText = exportBackupText()
  localStorage.clear()

  let resolveFirst: (text: string) => void = () => {}
  let resolveSecond: (text: string) => void = () => {}
  const view = render(<BackupRestore onRestored={() => {}} />)
  const input = view.getByLabelText('파일에서 복원')

  chooseFile(input, firstText)
  const firstPreview = await waitFor(() => view.getByRole('region', { name: '복원 미리보기' }))
  expect(firstPreview.textContent).toContain('새 기록 1일')

  chooseFakeFile(input, () => new Promise((resolve) => { resolveFirst = resolve }))
  chooseFakeFile(input, () => new Promise((resolve) => { resolveSecond = resolve }))
  // The earlier preview is withdrawn while reading, so it cannot be applied meanwhile.
  expect(view.queryByRole('region', { name: '복원 미리보기' })).toBeNull()
  expect(view.getByRole('status').textContent).toBe('파일을 읽는 중…')

  resolveSecond(secondText)
  await waitFor(() => expect(view.getByRole('region', { name: '복원 미리보기' }).textContent).toContain('새 기록 2일'))
  resolveFirst(firstText)
  await new Promise((resolve) => setTimeout(resolve, 0))

  expect(view.getByRole('region', { name: '복원 미리보기' }).textContent).toContain('새 기록 2일')
  expect(view.queryByRole('status')).toBeNull()
})

test('unreadable file shows an error', async () => {
  const view = render(<BackupRestore onRestored={() => {}} />)
  chooseFakeFile(view.getByLabelText('파일에서 복원'), () => Promise.reject(new Error('NotReadableError')))

  await waitFor(() => expect(view.getByRole('status').textContent).toContain('파일을 읽지 못했습니다 — 변경된 내용이 없습니다.'))
  expect(view.queryByRole('region', { name: '복원 미리보기' })).toBeNull()
})

test('conflict labels show the fields that differ', async () => {
  saveRecord({ ...sampleRecord('2026-09-01', 60), deadhang: { target_sec: 30, actual_sec: 40, success: true }, squat_completed: true })
  const text = exportBackupText()
  saveRecord(sampleRecord('2026-09-01', 60))

  const view = render(<BackupRestore onRestored={() => {}} />)
  chooseFile(view.getByLabelText('파일에서 복원'), text)
  await waitFor(() => view.getByRole('region', { name: '복원 미리보기' }))

  expect(view.getByLabelText(/현재 기록 유지/).parentElement?.textContent).toBe('현재 기록 유지 — 데드행 30초 · 스쿼트 완료: 아니오')
  expect(view.getByLabelText(/백업 기록 사용/).parentElement?.textContent).toBe('백업 기록 사용 — 데드행 40초 · 스쿼트 완료: 예')
})

test('conflict labels fall back to the main summary when only derived fields differ', async () => {
  saveRecord({ ...sampleRecord('2026-09-01', 60), fatigue: 0.9 })
  const text = exportBackupText()
  saveRecord(sampleRecord('2026-09-01', 60))

  const view = render(<BackupRestore onRestored={() => {}} />)
  chooseFile(view.getByLabelText('파일에서 복원'), text)
  await waitFor(() => view.getByRole('region', { name: '복원 미리보기' }))

  expect(view.getByLabelText(/백업 기록 사용/).parentElement?.textContent).toBe('백업 기록 사용 — 플랭크 60초 · 스쿼트 20회 · 푸시업 15회')
})

test('conflict labels show non-summary fields such as success flags', async () => {
  saveRecord({ ...sampleRecord('2026-09-01', 60), plank: { target_sec: 60, actual_sec: 60, success: false } })
  const text = exportBackupText()
  saveRecord(sampleRecord('2026-09-01', 60))

  const view = render(<BackupRestore onRestored={() => {}} />)
  chooseFile(view.getByLabelText('파일에서 복원'), text)
  await waitFor(() => view.getByRole('region', { name: '복원 미리보기' }))

  expect(view.getByLabelText(/현재 기록 유지/).parentElement?.textContent).toBe('현재 기록 유지 — 플랭크 성공: 예')
  expect(view.getByLabelText(/백업 기록 사용/).parentElement?.textContent).toBe('백업 기록 사용 — 플랭크 성공: 아니오')
})

test('a stored entry with a missing target or no readable exercises is named on export and offered as a conflict', async () => {
  saveRecord(sampleRecord('2026-09-01', 60))
  saveRecord(sampleRecord('2026-09-02', 60))
  const text = exportBackupText()
  localStorage.setItem('daily-records', JSON.stringify([
    { ...sampleRecord('2026-09-01', 60), plank: { actual_sec: 45, success: true } },
    { date: '2026-09-02', note: 'no exercises' },
    null,
  ]))

  const view = render(<BackupRestore onRestored={() => {}} downloadFile={() => {}} />)
  fireEvent.click(view.getByText('백업 내보내기'))
  expect(view.getByRole('status').textContent).toBe('기록 0개를 내보냈습니다. 잘못된 기록은 건너뛰었습니다: 날짜 미확인, 2026-09-01, 2026-09-02.')

  chooseFile(view.getByLabelText('파일에서 복원'), text)
  await waitFor(() => view.getByRole('region', { name: '복원 미리보기' }))
  const labels = (name: RegExp) => view.getAllByLabelText(name).map((input) => input.parentElement?.textContent)
  expect(labels(/현재 기록 유지/)).toEqual([
    '현재 기록 유지 — 플랭크 45초 · 플랭크 목표 미확인',
    '현재 기록 유지 — 읽을 수 없는 기록',
  ])
  expect(labels(/백업 기록 사용/)).toEqual([
    '백업 기록 사용 — 플랭크 60초 · 플랭크 목표 60초',
    '백업 기록 사용 — 플랭크 60초 · 스쿼트 20회 · 푸시업 15회',
  ])
})

for (const [exercise, label] of [['plank', '플랭크'], ['deadhang', '데드행']] as const) {
  const run = { target_sec: 90, actual_sec: 60, success: false, inactive_time_ratio: 0, cancelled: false }
  for (const [difference, stored, incoming, storedText, incomingText] of [
    ['cancellation', {}, { cancelled: true }, '중도 취소: 아니오', '중도 취소: 예'],
    ['inactive time', {}, { inactive_time_ratio: 0.25 }, '화면 이탈 시간 0%', '화면 이탈 시간 25%'],
    ['slightly different inactive time', { inactive_time_ratio: 0.2511 }, { inactive_time_ratio: 0.2514 }, '화면 이탈 시간 25.11%', '화면 이탈 시간 25.14%'],
  ] as const) {
    test(`conflict labels tell apart ${exercise} runs that differ only in ${difference}`, async () => {
      saveRecord({ ...sampleRecord('2026-09-01', 60), [exercise]: { ...run, ...incoming } })
      const text = exportBackupText()
      saveRecord({ ...sampleRecord('2026-09-01', 60), [exercise]: { ...run, ...stored } })

      const view = render(<BackupRestore onRestored={() => {}} />)
      chooseFile(view.getByLabelText('파일에서 복원'), text)
      await waitFor(() => view.getByRole('region', { name: '복원 미리보기' }))

      expect(view.getByLabelText(/현재 기록 유지/).parentElement?.textContent).toBe(`현재 기록 유지 — ${label} ${storedText}`)
      expect(view.getByLabelText(/백업 기록 사용/).parentElement?.textContent).toBe(`백업 기록 사용 — ${label} ${incomingText}`)
    })
  }
}

test('restore shows the editable workout even when a damaged copy precedes it', async () => {
  const date = '2026-09-01'
  saveRecord(sampleRecord(date, 90))
  const text = exportBackupText()
  localStorage.setItem('daily-records', JSON.stringify([{ date }, sampleRecord(date, 75)]))

  const view = render(<BackupRestore onRestored={() => {}} />)
  chooseFile(view.getByLabelText('파일에서 복원'), text)
  const keep = await view.findByLabelText(/현재 기록 유지/)
  expect(keep.parentElement?.textContent).toContain('플랭크 75초')
  expect(view.getByRole('region', { name: '복원 미리보기' }).textContent).toContain('2개')
})

test('both restore choices name a differing hang behind a damaged duplicate', async () => {
  const date = '2026-09-01'
  const record = sampleRecord(date, 60)
  record.deadhang.actual_sec = 40
  saveRecord(record)
  const text = exportBackupText()
  record.deadhang.actual_sec = 20
  localStorage.setItem('daily-records', JSON.stringify([{ date }, record]))

  const view = render(<BackupRestore onRestored={() => {}} />)
  chooseFile(view.getByLabelText('파일에서 복원'), text)
  const backup = await view.findByLabelText(/백업 기록 사용/)
  expect(backup.parentElement?.textContent).toContain('데드행 40초')
  expect(view.getByLabelText(/현재 기록 유지/).parentElement?.textContent).toContain('데드행 20초')
})

test('a failed rollback offers recovery immediately and after reopening the app', async () => {
  saveRecord(sampleRecord('2026-09-01', 60))
  const text = exportBackupText()
  localStorage.clear()
  saveRecord(sampleRecord('2026-08-31', 80))
  saveSettings({ ...loadSettings(), countdownSec: 8 })
  const view = render(<BackupRestore onRestored={() => { throw new Error('unexpected restore') }} />)
  chooseFile(view.getByLabelText('파일에서 복원'), text)
  const apply = await view.findByText('복원 적용')
  const { setItem } = localStorage
  let failed = false
  try {
    Object.defineProperty(localStorage, 'setItem', {
      configurable: true,
      value(key: string, value: string) {
        if (key === 'app-settings') failed = true
        if (failed) throw new Error('storage full')
        setItem.call(localStorage, key, value)
      },
    })
    fireEvent.click(apply)
    expect(view.getByRole('alert').textContent).toContain('저장을 일시 중지')
    expect(view.queryByText('복원 적용')).toBeNull()
    fireEvent.click(view.getByText('복원 전 상태로 되돌리기'))
    expect(view.getByRole('alert').textContent).toContain('되돌리지 못했습니다')
    view.unmount()
  } finally {
    Object.defineProperty(localStorage, 'setItem', { configurable: true, value: setItem })
  }
  const reopened = render(<App />)
  expect(reopened.queryByRole('navigation')).toBeNull()
  fireEvent.click(reopened.getByText('복원 전 상태로 되돌리기'))
  expect(reopened.getByRole('navigation')).toBeTruthy()
  expect(loadAllRecords()).toEqual([sampleRecord('2026-08-31', 80)])
  expect(loadSettings().countdownSec).toBe(8)
})
