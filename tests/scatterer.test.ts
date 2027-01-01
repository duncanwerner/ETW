import assert from 'node:assert/strict'
import { test } from 'node:test'
import { History } from '../src/editor/history.ts'
import { Scatterer } from '../src/editor/scatterer.ts'
import { EntityStore } from '../src/world/entities.ts'
import { GroundGrid } from '../src/world/ground-grid.ts'
import { Heightmap } from '../src/world/heightmap.ts'

function setup(height: (x: number, z: number) => number = () => 10) {
  const heightmap = new Heightmap(3, 3, (cx, cz) => cx < 2 || cz < 2)
  heightmap.fill(height)
  const entities = new EntityStore(heightmap)
  const history = new History()
  let seed = 1
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const ground = new GroundGrid(heightmap)
  return { entities, history, scatterer: new Scatterer({ heightmap, ground, entities }, history, random) }
}

const settings = { type: 'common tree', spacing: 6, variation: 0.25 }
const center = { x: 90, z: 90 }

function fill(scatterer: Scatterer, type = 'common tree', at = center) {
  for (let i = 0; i < 120; i++) scatterer.scatter({ ...settings, type }, 40, at, at, 1 / 60)
  scatterer.endStroke()
}

test('scattering fills the brush, keeping the spacing', () => {
  const { entities, scatterer } = setup()
  fill(scatterer)
  const { x, z, scale } = entities.fields
  assert.ok(entities.count > 60, `only ${entities.count}`)
  for (let a = 0; a < entities.count; a++) {
    assert.ok(Math.hypot(x[a] - 90, z[a] - 90) <= 40.001)
    assert.ok(scale[a] >= 0.75 && scale[a] <= 1.25)
    for (let b = 0; b < a; b++) assert.ok(Math.hypot(x[a] - x[b], z[a] - z[b]) > 5.999)
  }
})

test('trees avoid water, steep ground and missing chunks', () => {
  const wet = setup((x) => (x < 90 ? -5 : 10))
  fill(wet.scatterer)
  assert.ok(wet.entities.count > 20)
  assert.ok(wet.entities.fields.x.slice(0, wet.entities.count).every((x) => x >= 89))

  const steep = setup((x) => x)
  fill(steep.scatterer)
  assert.equal(steep.entities.count, 0)
  fill(steep.scatterer, 'medium rock')
  assert.ok(steep.entities.count > 0)

  const missing = setup()
  fill(missing.scatterer, 'common tree', { x: 170, z: 170 })
  const { x, z } = missing.entities.fields
  for (let i = 0; i < missing.entities.count; i++) assert.ok(x[i] < 128 || z[i] < 128)
})

test('trees stop at the tree line, but rocks do not', () => {
  const high = setup(() => 90)
  for (let i = 0; i < 5; i++) fill(high.scatterer)
  assert.equal(high.entities.count, 0)
  fill(high.scatterer, 'medium rock')
  assert.ok(high.entities.count > 0)
})

test('undo and redo work across scattering and erasing', () => {
  const { entities, history, scatterer } = setup()
  const contents = () => {
    const ids = entities.findWithin(90, 90, 1000).sort((a, b) => a - b)
    return ids.map((id) => [id, entities.get(id)])
  }
  fill(scatterer)
  const full = contents()
  scatterer.erase(15, center, { x: 100, z: 90 })
  scatterer.endStroke()
  const erased = contents()
  assert.ok(erased.length < full.length && erased.length > 0)

  history.undo()
  assert.deepEqual(contents(), full)
  history.undo()
  assert.equal(entities.count, 0)
  assert.ok(entities.occupants.every((id) => id === 0))
  history.redo()
  assert.deepEqual(contents(), full)
  history.redo()
  assert.deepEqual(contents(), erased)
})
