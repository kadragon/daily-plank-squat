import { expect, test } from 'bun:test'
import { createGoalAlerts } from './goal-alerts'

function recordAlerts() {
  const played: string[] = []
  return { played, alerts: createGoalAlerts((goal) => played.push(goal)) }
}

test('A goal sounds when it is reached, not before', () => {
  const { played, alerts } = recordAlerts()

  alerts.onProgress('plank', 59, 60)
  expect(played).toEqual([])

  alerts.onProgress('plank', 60, 60)
  expect(played).toEqual(['plank'])
})

test('A reached goal does not sound again', () => {
  const { played, alerts } = recordAlerts()

  alerts.onProgress('pushup', 15, 15)
  alerts.onProgress('pushup', 16, 15)

  expect(played).toEqual(['pushup'])
})

test('Each exercise has its own goal', () => {
  const { played, alerts } = recordAlerts()

  alerts.onProgress('squat', 20, 20)
  alerts.onProgress('deadhang', 30, 30)

  expect(played).toEqual(['squat', 'deadhang'])
})

test('A reset lets only that goal sound again', () => {
  const { played, alerts } = recordAlerts()
  alerts.onProgress('squat', 20, 20)
  alerts.onProgress('plank', 60, 60)

  alerts.reset('squat')
  alerts.onProgress('squat', 20, 20)
  alerts.onProgress('plank', 60, 60)

  expect(played).toEqual(['squat', 'plank', 'squat'])
})
