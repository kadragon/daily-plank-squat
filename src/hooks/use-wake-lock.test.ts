import { expect, test } from 'bun:test'
import { syncWakeLock } from './use-wake-lock'

test('Wake Lock requested on timer start', async () => {
  const requestedTypes: string[] = []
  const wakeLock = {
    async request(type: string) {
      requestedTypes.push(type)
      return {
        released: false,
        async release() {
          this.released = true
        },
      }
    },
  }

  const sentinel = await syncWakeLock('RUNNING', null, wakeLock)

  expect(requestedTypes).toEqual(['screen'])
  expect(sentinel).not.toBeNull()
})

test('Wake Lock requested on COUNTDOWN state', async () => {
  const requestedTypes: string[] = []
  const wakeLock = {
    async request(type: string) {
      requestedTypes.push(type)
      return {
        released: false,
        async release() {
          this.released = true
        },
      }
    },
  }

  const sentinel = await syncWakeLock('COUNTDOWN', null, wakeLock)

  expect(requestedTypes).toEqual(['screen'])
  expect(sentinel).not.toBeNull()
})

test('Wake Lock re-acquired when sentinel was auto-released by browser', async () => {
  let requestCount = 0
  const wakeLock = {
    async request(_type: string) {
      requestCount++
      return {
        released: false,
        async release() {
          this.released = true
        },
      }
    },
  }

  const releasedSentinel = { released: true, async release() {} }
  const sentinel = await syncWakeLock('RUNNING', releasedSentinel, wakeLock)

  expect(requestCount).toBe(1)
  expect(sentinel).not.toBeNull()
  expect(sentinel?.released).toBe(false)
})

test('Wake Lock released on complete/cancel', async () => {
  let releaseCalls = 0
  const createSentinel = () => ({
    released: false,
    async release() {
      releaseCalls++
      this.released = true
    },
  })

  const completedSentinel = createSentinel()
  const afterComplete = await syncWakeLock('COMPLETED', completedSentinel)
  expect(completedSentinel.released).toBe(true)
  expect(afterComplete).toBeNull()

  const cancelledSentinel = createSentinel()
  const afterCancel = await syncWakeLock('CANCELLED', cancelledSentinel)
  expect(cancelledSentinel.released).toBe(true)
  expect(afterCancel).toBeNull()
  expect(releaseCalls).toBe(2)
})
