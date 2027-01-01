import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Daylight } from '../src/render/daylight.ts'

function at(hour: number) {
  const daylight = new Daylight()
  daylight.setHour(hour)
  const { direct, ambient, direction } = daylight
  return { direct: direct.intensity, ambient: ambient.intensity, color: direct.color, position: direction }
}

test('the sun rises in the east, is highest at noon and sets in the west', () => {
  assert.ok(at(8).position.x > 0.5)
  assert.ok(at(16).position.x < -0.5)
  for (const hour of [7, 10, 14, 17]) assert.ok(at(hour).position.y < at(12).position.y)
})

test('light always comes from above, and night is darker but not black', () => {
  for (let hour = 0; hour <= 24; hour += 0.1) assert.ok(at(hour).position.y > -1e-6)
  assert.ok(at(0).direct < at(12).direct / 3 && at(0).direct > 0)
  assert.ok(at(0).ambient < at(12).ambient && at(0).ambient > 0)
  assert.ok(at(0).color.b > at(0).color.r)
})

test('brightness changes smoothly, including at the horizon and midnight', () => {
  const step = 1 / 60
  for (let hour = 0; hour < 24; hour += step) {
    const now = at(hour)
    const next = at((hour + step) % 24)
    assert.ok(Math.abs(now.direct - next.direct) < 0.1)
    assert.ok(Math.abs(now.ambient - next.ambient) < 0.05)
    // The light may only jump across the sky while it is off.
    if (now.position.distanceTo(next.position) > 0.1) assert.ok(now.direct < 0.01 && next.direct < 0.01)
  }
})
