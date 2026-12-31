import { expect, test } from 'bun:test'
import { createPwaUpdater, type RegisterSWOptionsLike } from './pwa-updater'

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

test('late registration and refresh callbacks cannot restart a disposed updater', () => {
  let callbacks: RegisterSWOptionsLike = {}
  const calls: string[] = []
  const cleanup = createPwaUpdater((options) => {
    callbacks = options ?? {}
    return async () => { calls.push('reload') }
  }, {
    scheduleInterval: (() => { calls.push('timer'); return 1 }) as unknown as typeof setInterval,
    confirmRefresh: () => { calls.push('prompt'); return true },
  })
  cleanup()
  callbacks.onRegisteredSW?.('/sw.js', {
    update: async () => { calls.push('check') },
  } as unknown as ServiceWorkerRegistration)
  callbacks.onNeedRefresh?.()
  expect(calls).toEqual([])
})

test('failed update checks leave polling active and refresh still requires confirmation', async () => {
  let callbacks: RegisterSWOptionsLike = {}
  let tick = () => {}
  let checks = 0
  let accepted = false
  const reloads: (boolean | undefined)[] = []
  const cleanup = createPwaUpdater((options) => {
    callbacks = options ?? {}
    return async (reload) => {
      reloads.push(reload)
      throw new Error('reload failed')
    }
  }, {
    scheduleInterval: ((callback: () => void) => { tick = callback; return 1 }) as unknown as typeof setInterval,
    clearScheduledInterval: () => {},
    confirmRefresh: () => accepted,
  })
  callbacks.onRegisteredSW?.('/sw.js', {
    update: async () => {
      if (++checks === 1) throw new Error('offline')
    },
  } as unknown as ServiceWorkerRegistration)
  await Promise.resolve()
  tick()
  callbacks.onNeedRefresh?.()
  expect(reloads).toEqual([])
  accepted = true
  callbacks.onNeedRefresh?.()
  await Promise.resolve()
  cleanup()
  tick()
  expect(checks).toBe(2)
  expect(reloads).toEqual([true])
})
