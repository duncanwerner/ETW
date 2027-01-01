import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseSettings, type Settings } from '../src/settings.ts'

const defaults: Settings = {
  showContours: true,
  brush: { tool: null, radius: 20, strength: 0.25 },
  scatter: { type: 'common tree', spacing: 8, variation: 0.25 },
  overlay: { visible: false, maxSlope: 30, maxDepth: 1 },
  time: { hour: 12, running: false, dayMinutes: 10 },
}
const camera = { x: 1, z: 2, distance: 3, yaw: 4, pitch: 5 }

test('settings survive a round trip', () => {
  const settings: Settings = { showContours: false, brush: { tool: 'flatten', radius: 9, strength: 1 }, scatter: { type: 'medium rock', spacing: 3, variation: 0 }, overlay: { visible: true, maxSlope: 12, maxDepth: 0 }, time: { hour: 3.5, running: true, dayMinutes: 5 }, camera }
  assert.deepEqual(parseSettings(JSON.stringify(settings), defaults), settings)
})

test('missing or corrupt settings fall back to defaults', () => {
  for (const json of [null, '', '{oops', 'null', '42', '{}']) {
    assert.deepEqual({ camera: undefined, ...parseSettings(json, defaults) }, { ...defaults, camera: undefined })
  }
})

test('a malformed field does not discard the others', () => {
  const json = JSON.stringify({ showContours: false, brush: { tool: 'x' }, camera: { ...camera, yaw: null } })
  assert.deepEqual(parseSettings(json, defaults), { ...defaults, showContours: false, camera: undefined })
})
