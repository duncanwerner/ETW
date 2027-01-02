import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseSettings, type Settings } from '../src/settings.ts'

const defaults: Settings = {
  showContours: true,
  showClouds: true,
  skyFlash: true,
  showZones: false,
  brush: { tool: null, radius: 20, strength: 0.25, eraseDensity: 1, removePath: false, pathDensity: 0.8 },
  scatter: { type: 'common tree', spacing: 8, density: 1, variation: 0.25 },
  unit: { type: 'tower', team: 'blue' },
  beacon: { type: 'goal', team: 'blue' },
  zone: { team: 'blue' },
  overlay: { visible: false, maxSlope: 30, maxDepth: 1 },
  time: { hour: 12, dayMinutes: 10 },
  lockSun: false,
}
const camera = { x: 1, z: 2, distance: 3, yaw: 4, pitch: 5 }

test('settings survive a round trip', () => {
  const settings: Settings = { showContours: false, showClouds: false, skyFlash: false, showZones: true, brush: { tool: 'flatten', radius: 9, strength: 1, eraseDensity: 0.3, removePath: false, pathDensity: 0.8 }, scatter: { type: 'medium rock', spacing: 3, density: 0.5, variation: 0 }, unit: { type: 'tank', team: 'purple' }, beacon: { type: 'waypoint', team: 'red' }, zone: { team: 'green' }, overlay: { visible: true, maxSlope: 12, maxDepth: 0 }, time: { hour: 3.5, dayMinutes: 5 }, lockSun: true, camera }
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

test('settings saved before densities existed are kept', () => {
  const json = JSON.stringify({
    brush: { tool: 'erase', radius: 9, strength: 1 },
    scatter: { type: 'dead tree', spacing: 3, variation: 0 },
  })
  const { brush, scatter } = parseSettings(json, defaults)
  assert.deepEqual(brush, { tool: 'erase', radius: 9, strength: 1, eraseDensity: 1, removePath: false, pathDensity: 0.8 })
  assert.deepEqual(scatter, { type: 'dead tree', spacing: 3, density: 1, variation: 0 })
})
