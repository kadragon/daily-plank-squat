import { expect, test } from 'bun:test'
import type { DailyRecord } from '../types'
import { buildDailyRecord, type DaySlots } from './build-daily-record'
import { createDayLedger, rollToDay, saveOpenDays } from './day-ledger'

const IDLE = { plank: false, squat: false, pushup: false, deadhang: false, dumbbell: false }

const HELD: DaySlots = {
  plank: { target_sec: 60, actual_sec: 60, success: true, cancelled: false, inactive_time_ratio: 0 },
  squat: { target: 20, count: 0, success: false, completed: false },
  pushup: { target: 15, count: 0, success: false, completed: false },
  deadhang: { target_sec: 30, actual_sec: 0, success: false, cancelled: false, inactive_time_ratio: 0 },
  dumbbell: { target: 10, count: 0, success: false, completed: false },
}

const withSquats = (count: number): DaySlots => ({ ...HELD, plank: { ...HELD.plank, actual_sec: 0, success: false }, squat: { target: 20, count, success: count >= 20, completed: true } })

/** Stored records, shared by every window, with saves that can be made to fail per date. */
function createStore(initial: DailyRecord[] = []) {
  const byDate = new Map(initial.map((record) => [record.date, record]))
  const failing = new Set<string>()
  return {
    failing,
    load: () => [...byDate.values()].toSorted((a, b) => a.date.localeCompare(b.date)),
    save: (record: DailyRecord) => {
      if (failing.has(record.date)) return false
      byDate.set(record.date, record)
      return true
    },
    get: (date: string) => byDate.get(date),
  }
}

/** A plank started on the 5th is still open on `today`; every other exercise has moved on. */
function openHoldOn(today: string) {
  const opened = createDayLedger([], '2026-01-05')
  const roll = rollToDay(opened, HELD, { ...IDLE, plank: true }, today, () => [])
  if (!roll) throw new Error('the day did not change')
  return roll.ledger
}

function recordAfter(records: DailyRecord[], date: string, slots: DaySlots): DailyRecord {
  return buildDailyRecord({ today: date, records, ...slots }).record
}

test('today’s fatigue counts the days another window saved while an older hold was open', () => {
  const ledger = openHoldOn('2026-01-07')
  const sixth = recordAfter([], '2026-01-06', withSquats(40))
  const seventh = recordAfter([sixth], '2026-01-07', withSquats(10))
  const store = createStore([sixth, seventh])

  saveOpenDays(ledger, HELD, ['plank'], store.save, store.load)

  const fifth = store.get('2026-01-05') as DailyRecord
  const expected = recordAfter([fifth, recordAfter([fifth], '2026-01-06', withSquats(40))], '2026-01-07', withSquats(10))
  expect(fifth.plank.actual_sec).toBe(60)
  expect(store.get('2026-01-06')).toEqual(sixth)
  expect(store.get('2026-01-07')).toEqual(expected)
})

test('a fatigue refresh that could not be stored is retried, also after the day has changed', () => {
  const ledger = openHoldOn('2026-01-06')
  const sixth = recordAfter([], '2026-01-06', withSquats(10))
  const store = createStore([sixth])
  store.failing.add('2026-01-06')
  const failed = saveOpenDays(ledger, HELD, ['plank'], store.save, store.load)
  expect(store.get('2026-01-06')).toEqual(sixth)

  store.failing.clear()
  const next = rollToDay(failed, HELD, IDLE, '2026-01-07', store.load)
  if (!next) throw new Error('the day did not change')
  saveOpenDays(next.ledger, withSquats(5), ['squat'], store.save, store.load)

  const fifth = store.get('2026-01-05') as DailyRecord
  expect(store.get('2026-01-06')).toEqual(recordAfter([fifth], '2026-01-06', withSquats(10)))
  expect(store.get('2026-01-07')?.squat.actual_reps).toBe(5)
})

test('an overnight hold keeps the other results another window saved for the day it started', () => {
  const ledger = openHoldOn('2026-01-06')
  const store = createStore([recordAfter([], '2026-01-05', withSquats(20))])

  saveOpenDays(ledger, HELD, ['plank'], store.save, store.load)

  const fifth = store.get('2026-01-05') as DailyRecord
  expect(fifth.plank.actual_sec).toBe(60)
  expect(fifth.squat.actual_reps).toBe(20)
  expect(fifth.squat_completed).toBe(true)
})

test('a save before the storage event uses the history another tab just restored', () => {
  const today = '2026-01-06'
  const ledger = createDayLedger([], today)
  const yesterday = recordAfter([], '2026-01-05', withSquats(40))
  const store = createStore([yesterday])

  const saved = saveOpenDays(ledger, withSquats(5), ['squat'], store.save, store.load)

  expect(store.get(today)).toEqual(recordAfter([yesterday], today, withSquats(5)))
  expect(saved.records).toEqual(store.load())
})

test('a successful save still counts the overnight workout waiting for a retry', () => {
  const yesterday = '2026-01-05'
  const today = '2026-01-06'
  const store = createStore([recordAfter([], today, withSquats(5))])
  store.failing.add(yesterday)
  const failed = saveOpenDays(openHoldOn(today), HELD, ['plank'], store.save, store.load)
  const roll = rollToDay(failed, HELD, IDLE, today, store.load)
  if (!roll) throw new Error('the finished plank did not move to today')

  const saved = saveOpenDays(roll.ledger, withSquats(10), ['squat'], store.save, store.load)

  const plank = recordAfter([], yesterday, HELD)
  const expected = recordAfter([plank], today, withSquats(10))
  expect(saved.unsaved[yesterday]).toEqual(['plank'])
  expect(store.get(yesterday)).toBeUndefined()
  expect(saved.records).toEqual([plank, expected])
  expect(store.get(today)).toEqual(expected)
})
