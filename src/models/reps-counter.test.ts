import { expect, test } from 'bun:test'
import { isRepsTargetMet, sanitizeDoneReps } from './reps-counter'

test('sanitizeDoneReps floors decimals and clamps invalid/negative values to 0', () => {
  expect(sanitizeDoneReps(12.8)).toBe(12)
  expect(sanitizeDoneReps(-1)).toBe(0)
  expect(sanitizeDoneReps(Number.NaN)).toBe(0)
  expect(sanitizeDoneReps(Number.POSITIVE_INFINITY)).toBe(0)
})

test('isRepsTargetMet succeeds once reps reach or exceed the target', () => {
  expect(isRepsTargetMet(10, 10)).toBe(true)
  expect(isRepsTargetMet(10, 20)).toBe(false)
  expect(isRepsTargetMet(20, 15)).toBe(true)
})
