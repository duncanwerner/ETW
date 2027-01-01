import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Adjuster } from '../src/editor/adjuster.ts'
import { History } from '../src/editor/history.ts'
import { GroundGrid } from '../src/world/ground-grid.ts'
import { Heightmap } from '../src/world/heightmap.ts'
import { emptyMap } from '../src/world/maps.ts'

function setup() {
  const heightmap = new Heightmap(1, 1, () => true)
  heightmap.fill((_, z) => (z > 50 ? -8 : 10))
  const map = { ...emptyMap(heightmap), ground: new GroundGrid(heightmap) }
  const history = new History()
  const tower = map.units.add({ type: 'tower', team: 'red', x: 10, z: 10 })
  const tree = map.entities.add({ type: 'common tree', x: 21, z: 11 })
  return {
    ...map, history, tower, tree,
    adjuster: new Adjuster(map, history),
    isBlocked: (x: number, z: number) => map.units.isBlocked(map.ground.cellAt(x, z)),
  }
}

const unit = (id: number) => ({ kind: 'unit', id }) as const
const entity = (id: number) => ({ kind: 'entity', id }) as const

test('a dragged tower follows the grid, frees its cells, and is undone as one', () => {
  const { units, history, tower, adjuster, isBlocked } = setup()
  for (let x = 10; x <= 30.4; x += 0.4) adjuster.move(unit(tower), { x, z: 30 })
  assert.equal(adjuster.isActive, true)
  adjuster.finish()
  assert.equal(adjuster.isActive, false)
  assert.deepEqual([units.get(tower)?.x, units.get(tower)?.z], [30, 30])
  assert.deepEqual([isBlocked(10, 10), isBlocked(30, 30)], [false, true])
  history.undo()
  assert.deepEqual([units.get(tower)?.x, units.get(tower)?.z], [10, 10])
  assert.deepEqual([isBlocked(10, 10), isBlocked(30, 30)], [true, false])
  assert.equal(history.canUndo, false)
  history.redo()
  assert.equal(units.get(tower)?.x, 30)
})

test('things stay where they last fit when there is no room', () => {
  const { entities, units, tower, tree, adjuster } = setup()
  assert.equal(adjuster.move(unit(tower), { x: 16, z: 10 }), undefined)
  assert.equal(adjuster.move(unit(tower), { x: 20, z: 10 }), 'occupied')
  assert.equal(adjuster.move(unit(tower), { x: 16, z: 58 }), 'too deep')
  assert.equal(units.get(tower)?.x, 16)
  // By one cell, which it overlaps itself.
  assert.equal(adjuster.move(unit(tower), { x: 14, z: 10 }), undefined)
  assert.equal(adjuster.move(entity(tree), { x: 14, z: 10 }), 'occupied')
  assert.equal(adjuster.move(entity(tree), { x: 70, z: 10 }), 'off the map')
  assert.equal(adjuster.change(entity(tree), { scale: 9 }), 'occupied')
  assert.equal(entities.get(tree)?.x, 21)
  assert.equal(entities.get(tree)?.scale, 1)
})

test('refused or empty changes leave nothing to undo', () => {
  const { history, tower, adjuster } = setup()
  adjuster.move(unit(tower), { x: 20, z: 10 })
  adjuster.move(unit(tower), { x: 10.3, z: 10 })
  adjuster.change(unit(tower), { team: 'red' })
  adjuster.change(unit(999), { team: 'blue' })
  adjuster.finish()
  assert.equal(history.canUndo, false)
})

test('values can be changed and undone, for each thing separately', () => {
  const { entities, units, history, tower, tree, adjuster } = setup()
  for (const integrity of [0.9, 0.7, 0.5]) adjuster.change(unit(tower), { integrity })
  adjuster.change(entity(tree), { combustible: 0, scale: 1.5 })
  adjuster.finish()
  assert.equal(units.get(tower)?.integrity, 0.5)
  assert.equal(entities.get(tree)?.scale, 1.5)
  history.undo()
  assert.deepEqual([entities.get(tree)?.scale, entities.get(tree)?.combustible], [1, 1])
  assert.equal(units.get(tower)?.integrity, 0.5)
  history.undo()
  assert.equal(units.get(tower)?.integrity, 1)
})

test('removing can be undone, along with changes before it', () => {
  const { entities, units, history, tower, tree, adjuster, isBlocked } = setup()
  adjuster.change(unit(tower), { heading: 1 })
  assert.equal(adjuster.remove(unit(tower)), true)
  assert.equal(adjuster.remove(unit(tower)), false)
  assert.equal(adjuster.remove(entity(tree)), true)
  assert.deepEqual([units.count, entities.count, isBlocked(10, 10)], [0, 0, false])
  history.undo()
  assert.ok(entities.has(tree))
  history.undo()
  assert.equal(units.get(tower)?.heading, 1)
  assert.equal(isBlocked(10, 10), true)
  history.undo()
  assert.equal(units.get(tower)?.heading, 0)
})
