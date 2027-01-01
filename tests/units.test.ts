import assert from 'node:assert/strict'
import { test } from 'node:test'
import { History } from '../src/editor/history.ts'
import { UnitPlacer } from '../src/editor/unit-placer.ts'
import { GroundGrid } from '../src/world/ground-grid.ts'
import { Heightmap } from '../src/world/heightmap.ts'
import { emptyMap } from '../src/world/maps.ts'
import { placementPoint, placementProblem } from '../src/world/unit-placement.ts'
import { isMobile, mediumAt, UNIT_TYPES, unitHeight, unitType } from '../src/world/unit-types.ts'
import { UnitStore } from '../src/world/units.ts'

function setup(height: (x: number, z: number) => number = () => 10) {
  const heightmap = new Heightmap(2, 2, (cx, cz) => cx < 1 || cz < 1)
  heightmap.fill(height)
  const map = { ...emptyMap(heightmap), ground: new GroundGrid(heightmap) }
  return { ...map, problem: (type: string, x: number, z: number) => placementProblem(map, type, { x, z }) }
}

const team = 'red'

test('types only have speeds where they operate', () => {
  for (const { name, operatesOn, maxSpeed } of UNIT_TYPES) {
    for (const medium of ['land', 'water', 'air'] as const) {
      assert.ok(maxSpeed[medium] === 0 || operatesOn[medium], `${name} on ${medium}`)
    }
  }
  assert.equal(isMobile(unitType('tower')), false)
  assert.equal(isMobile(unitType('boat')), true)
})

test('towers occupy cells until removed, and units that move do not', () => {
  const units = new UnitStore({ width: 64, depth: 64 })
  const blocked = () => Array.from({ length: 32 * 32 }, (_, cell) => cell).filter((cell) => units.isBlocked(cell))
  units.add({ type: 'tank', team, x: 20, z: 20 })
  assert.equal(units.takeChanges(), undefined)
  const tower = units.add({ type: 'tower', team, x: 10, z: 10 })
  // Two cells in each direction around the corner that it is centered on.
  assert.deepEqual(blocked(), [4 * 32 + 4, 4 * 32 + 5, 5 * 32 + 4, 5 * 32 + 5])
  assert.ok(units.takeChanges())
  assert.equal(units.isBlockedWithin(13, 10, 1.5), true)
  assert.equal(units.isBlockedWithin(14, 10, 1.5), false)
  units.remove(tower)
  assert.deepEqual(blocked(), [])
  assert.ok(units.takeChanges())
})

test('units keep to ground that suits their type', () => {
  // From 10m above the sea, down a shore at z = 40, to 20m deep.
  const { problem } = setup((_, z) => Math.min(Math.max((40 - z) * 0.2, -20), 1) * (z < 40 ? 10 : 1))
  const at = (z: number) => Object.fromEntries(['tower', 'tank', 'boat', 'hovercraft', 'aircraft'].map((type) => [type, problem(type, 30, z)]))
  assert.deepEqual(at(10), { tower: undefined, tank: undefined, boat: 'too shallow', hovercraft: undefined, aircraft: undefined })
  assert.deepEqual(at(37), { tower: 'too steep', tank: 'too steep', boat: 'too shallow', hovercraft: 'too steep', aircraft: undefined })
  assert.deepEqual(at(43), { tower: 'too deep', tank: undefined, boat: 'too shallow', hovercraft: undefined, aircraft: undefined })
  assert.deepEqual(at(61), { tower: 'too deep', tank: 'too deep', boat: undefined, hovercraft: undefined, aircraft: undefined })
})

test('units are not placed on top of things, or off the map', () => {
  const { entities, units, problem } = setup()
  entities.add({ type: 'medium rock', x: 21, z: 21 })
  entities.add({ type: 'tall grass', x: 41, z: 21 })
  units.add({ type: 'tower', team, x: 30, z: 40 })
  units.add({ type: 'tank', team, x: 50, z: 50 })
  assert.equal(problem('tank', 21, 21), 'occupied')
  assert.equal(problem('tower', 42, 22), undefined)
  assert.equal(problem('tank', 31, 41), 'occupied')
  assert.equal(problem('infantry', 51, 50), 'occupied')
  assert.equal(problem('aircraft', 50, 50), undefined)
  // Towers fit side by side.
  assert.equal(problem('tower', 34, 40), undefined)
  assert.equal(problem('tower', 32, 40), 'occupied')
  assert.equal(problem('tower', 0, 40), 'off the map')
  assert.equal(problem('tank', 100, 100), 'off the map')
  assert.equal(problem('tower', 64, 100), 'off the map')
})

test('only towers line up with the grid', () => {
  assert.deepEqual(placementPoint('tower', { x: 10.9, z: 13.2 }), { x: 10, z: 14 })
  assert.deepEqual(placementPoint('tank', { x: 10.9, z: 13.2 }), { x: 10.9, z: 13.2 })
})

test('heights follow from the type and the ground', () => {
  const { heightmap } = setup((x) => (x < 30 ? 5 : -4))
  const height = (type: string, x: number) => unitHeight(unitType(type), heightmap, x, 10)
  assert.deepEqual([height('tank', 10), height('boat', 50), height('aircraft', 10), height('aircraft', 50)], [5, 0, 30, 25])
  assert.deepEqual([10, 50].map((x) => mediumAt(unitType('hovercraft'), heightmap, x, 10)), ['land', 'water'])
})

test('placing and turning can be undone', () => {
  const map = setup()
  const { units } = map
  const history = new History()
  const placer = new UnitPlacer(map, history)
  const tower = { type: 'tower', team }
  assert.deepEqual(placer.place(tower, { x: 20.3, z: 20 }), { x: 20, z: 20 })
  placer.turn({ x: 30, z: 20 }) // East.
  placer.finish()
  assert.equal(placer.place(tower, { x: 21, z: 20 }), undefined)
  placer.finish()
  const [[id, unit]] = units.entries()
  assert.ok(Math.abs(unit.heading - Math.PI / 2) < 1e-9)
  const placed = units.toSaved()
  history.undo()
  assert.equal(units.count, 0)
  assert.equal(history.canUndo, false)
  history.redo()
  assert.deepEqual(units.toSaved(), placed)
  assert.ok(units.get(id))
})

test('a unit can be found again in a copy, and ids are not reused', () => {
  const size = { width: 64, depth: 64 }
  const store = new UnitStore(size)
  const first = store.add({ type: 'tank', team, x: 5, z: 5 })
  const second = store.add({ type: 'tank', team, x: 15, z: 5 })
  store.remove(first)
  assert.ok(store.add({ type: 'retired', team: 'other', x: 25, z: 5 }) > second)
  const copy = UnitStore.fromSaved(size, store.toSaved())
  assert.deepEqual(copy.get(copy.findMatch(store.get(second)!)!), store.get(second))
  assert.equal(copy.findMatch({ ...store.get(second)!, team: 'blue' }), undefined)
})
