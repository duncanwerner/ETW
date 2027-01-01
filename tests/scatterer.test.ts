import assert from 'node:assert/strict'
import { test } from 'node:test'
import { History } from '../src/editor/history.ts'
import { Scatterer } from '../src/editor/scatterer.ts'
import { EntityStore } from '../src/world/entities.ts'
import { GroundGrid } from '../src/world/ground-grid.ts'
import { Heightmap } from '../src/world/heightmap.ts'
import { PathMap } from '../src/world/paths.ts'
import { UnitStore } from '../src/world/units.ts'

function setup(height: (x: number, z: number) => number = () => 10) {
  const heightmap = new Heightmap(3, 3, (cx, cz) => cx < 2 || cz < 2)
  heightmap.fill(height)
  const entities = new EntityStore(heightmap)
  const history = new History()
  let seed = 1
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const ground = new GroundGrid(heightmap)
  const paths = new PathMap(heightmap)
  const units = new UnitStore(heightmap)
  const scatterer = new Scatterer({ heightmap, ground, entities, paths, units }, history, random)
  return { entities, history, paths, units, scatterer }
}

const settings = { type: 'common tree', spacing: 6, density: 1, variation: 0.25 }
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
  scatterer.erase(15, 1, center, { x: 100, z: 90 })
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

test('density thins out a stroke, however long the brush is held', () => {
  const stroke = (density: number, frames: number) => {
    const { entities, scatterer } = setup()
    for (let i = 0; i < frames; i++) {
      scatterer.scatter({ ...settings, spacing: 3, density }, 60, center, center, 1 / 60)
    }
    scatterer.endStroke()
    return entities.count
  }
  const share = stroke(0.3, 600) / stroke(1, 600)
  assert.ok(share > 0.22 && share < 0.38, `placed ${share}`)
  assert.ok(stroke(0.3, 2400) < stroke(1, 600) * 0.4)
})

test('another type can fill the gaps of a sparse stroke', () => {
  const { entities, scatterer } = setup()
  for (const type of ['common tree', 'dead tree']) {
    for (let i = 0; i < 300; i++) {
      scatterer.scatter({ ...settings, type, density: 0.3 }, 40, center, center, 1 / 60)
    }
    scatterer.endStroke()
  }
  const countOf = (index: number) =>
    entities.typeIndex.slice(0, entities.count).filter((type) => type === index).length
  assert.ok(countOf(0) > 10 && countOf(1) > 10, `${countOf(0)} and ${countOf(1)}`)
})

test('erasing at a lower density thins out once per stroke', () => {
  const { entities, history, scatterer } = setup()
  for (let i = 0; i < 600; i++) {
    scatterer.scatter({ ...settings, spacing: 3 }, 60, center, center, 1 / 60)
  }
  scatterer.endStroke()
  const full = entities.count
  for (let i = 0; i < 100; i++) scatterer.erase(70, 0.25, center, center)
  scatterer.endStroke()
  const left = entities.count / full
  assert.ok(left > 0.67 && left < 0.83, `left ${left}`)
  // The next stroke decides again for what is left.
  scatterer.erase(70, 0.25, center, center)
  scatterer.endStroke()
  assert.ok(entities.count / full < left - 0.1)
  history.undo()
  history.undo()
  assert.equal(entities.count, full)
})

test('grass keeps its spacing, and trees can still be placed in it', () => {
  const { entities, scatterer } = setup()
  for (let i = 0; i < 5; i++) fill(scatterer, 'tall grass')
  const { x, z } = entities.fields
  const grass = entities.count
  assert.ok(grass > 60, `only ${grass}`)
  for (let a = 0; a < grass; a++) {
    for (let b = 0; b < a; b++) assert.ok(Math.hypot(x[a] - x[b], z[a] - z[b]) > 5.999)
  }
  fill(scatterer)
  assert.ok(entities.count - grass > 60, `only ${entities.count - grass} trees`)
})

test('nothing is scattered onto paths', () => {
  const { entities, paths, scatterer } = setup()
  paths.paint({ x: 50, z: 90 }, { x: 130, z: 90 }, 6, 1)
  for (const type of ['common tree', 'tall grass']) fill(scatterer, type)
  assert.ok(entities.count > 60, `only ${entities.count}`)
  const { x, z } = entities.fields
  for (let i = 0; i < entities.count; i++) assert.ok(!paths.isPath(x[i], z[i]))
})

test('nothing is scattered onto towers', () => {
  const { entities, units, scatterer } = setup()
  for (let x = 60; x <= 120; x += 6) {
    for (let z = 60; z <= 120; z += 6) units.add({ type: 'tower', team: 'red', x, z })
  }
  for (const type of ['common tree', 'tall grass']) fill(scatterer, type)
  assert.ok(entities.count > 20, `only ${entities.count}`)
  for (let cell = 0; cell < entities.occupants.length; cell++) {
    assert.ok(!(entities.isBlocked(cell) && units.isBlocked(cell)))
  }
})
