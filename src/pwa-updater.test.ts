import { expect, test } from 'bun:test'
import { createPwaUpdater } from './pwa-updater'

test('registration update runs immediately and on interval', () => {
  const updateCalls: string[] = []
  const registration = {
    update: () => {
      updateCalls.push('update')
      return Promise.resolve()
    },
  } as unknown as ServiceWorkerRegistration

  const scheduledCallbacks: (() => void)[] = []
  const clearedIds: number[] = []

  let onRegisteredSW: ((swUrl: string, reg: ServiceWorkerRegistration | undefined) => void) | undefined

  const cleanup = createPwaUpdater(
    (options) => {
      onRegisteredSW = options?.onRegisteredSW
      return async () => {
        // no-op for this test
      }
    },
    {
      updateIntervalMs: 1234,
      scheduleInterval: ((callback: () => void, delay: number) => {
        expect(delay).toBe(1234)
        scheduledCallbacks.push(callback)
        return 99
      }) as unknown as typeof setInterval,
      clearScheduledInterval: (id) => {
        clearedIds.push(Number(id))
      },
    },
  )

  onRegisteredSW?.('/sw.js', registration)

  expect(updateCalls).toEqual(['update'])

  expect(scheduledCallbacks).toHaveLength(1)
  scheduledCallbacks[0]()
  expect(updateCalls).toEqual(['update', 'update'])

  cleanup()
  expect(clearedIds).toEqual([99])
})

test('registration update runs when app returns to foreground', () => {
  const updateCalls: string[] = []
  const registration = {
    update: () => {
      updateCalls.push('update')
      return Promise.resolve()
    },
  } as unknown as ServiceWorkerRegistration

  let onRegisteredSW: ((swUrl: string, reg: ServiceWorkerRegistration | undefined) => void) | undefined
  const addedHandlers: EventListenerOrEventListenerObject[] = []
  const removedHandlers: EventListenerOrEventListenerObject[] = []

  const fakeDocument = {
    visibilityState: 'hidden' as DocumentVisibilityState,
    addEventListener: (
      type: string,
      callback: EventListenerOrEventListenerObject,
    ) => {
      if (type === 'visibilitychange') {
        addedHandlers.push(callback)
      }
    },
    removeEventListener: (
      type: string,
      callback: EventListenerOrEventListenerObject,
    ) => {
      if (type === 'visibilitychange') {
        removedHandlers.push(callback)
      }
    },
  }

  const cleanup = createPwaUpdater(
    (options) => {
      onRegisteredSW = options?.onRegisteredSW
      return async () => {
        // no-op for this test
      }
    },
    {
      visibilityDocument: fakeDocument,
    },
  )

  onRegisteredSW?.('/sw.js', registration)
  expect(updateCalls).toEqual(['update'])

  expect(addedHandlers).toHaveLength(1)
  const onVisibilityChange = addedHandlers[0] as () => void
  onVisibilityChange()
  expect(updateCalls).toEqual(['update'])

  fakeDocument.visibilityState = 'visible'
  onVisibilityChange()
  expect(updateCalls).toEqual(['update', 'update'])

  cleanup()
  expect(removedHandlers).toHaveLength(1)
  expect(removedHandlers[0]).toBe(addedHandlers[0])
})
