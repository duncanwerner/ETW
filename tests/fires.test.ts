import assert from 'node:assert/strict'
import { test } from 'node:test'
import { igniteAlong, updateFires } from '../src/game/fires.ts'
import { burnStage } from '../src/world/burning.ts'
import { EntityStore, STATUS } from '../src/world/entities.ts'

function createForest() {
  const entities = new EntityStore({ width: 64, depth: 64 })
  const tree = entities.add({ type: 'common tree', x: 10, z: 10 })
  const rock = entities.add({ type: 'medium rock', x: 14, z: 10 })
  const far = entities.add({ type: 'dead tree', x: 50, z: 50 })
  const stage = (id: number) => burnStage(entities, [0, 1, 2].find((slot) => entities.idAt(slot) === id)!)
  return { entities, tree, rock, far, stage }
}

const at = (x: number, z: number) => ({ x, z })

test('only combustible things near the line catch fire', () => {
  const { entities, tree, rock, far, stage } = createForest()
  igniteAlong(entities, 3, at(8, 0), at(8, 30))
  assert.deepEqual([tree, rock, far].map(stage), ['partly burned', 'intact', 'intact'])
  igniteAlong(entities, 3, at(14, 10), at(14, 10))
  assert.equal(stage(rock), 'intact')
  // The line ends before the tree, though it points at it.
  igniteAlong(entities, 3, at(20, 20), at(40, 40))
  assert.equal(stage(far), 'intact')
})

test('a fire advances with time, then leaves the tree unable to burn', () => {
  const { entities, tree, far, stage } = createForest()
  igniteAlong(entities, 3, at(10, 10), at(10, 10))
  updateFires(entities, 1)
  const { burnTime } = entities.get(tree)!
  assert.ok(burnTime > 0.5 && burnTime < 1.6)
  updateFires(entities, 0)
  assert.equal(entities.get(tree)!.burnTime, burnTime)

  updateFires(entities, 1000)
  assert.equal(stage(tree), 'burned out')
  const burned = entities.get(tree)!
  assert.equal(burned.status, 0)
  assert.equal(burned.combustible, 0)
  igniteAlong(entities, 3, at(10, 10), at(10, 10))
  updateFires(entities, 1)
  assert.deepEqual(entities.get(tree), burned)
  assert.equal(stage(far), 'intact')
})

test('a tree put out early can burn again from where it stopped', () => {
  const { entities, tree, stage } = createForest()
  igniteAlong(entities, 3, at(10, 10), at(10, 10))
  updateFires(entities, 2)
  entities.set(tree, 'status', 0)
  const { burnTime } = entities.get(tree)!
  updateFires(entities, 2)
  assert.equal(entities.get(tree)!.burnTime, burnTime)
  assert.equal(stage(tree), 'partly burned')
  igniteAlong(entities, 3, at(10, 10), at(10, 10))
  updateFires(entities, 1)
  assert.ok(entities.get(tree)!.burnTime > burnTime)
})

test('burning leaves other status flags alone', () => {
  const { entities, tree } = createForest()
  const other = STATUS.burning << 1
  entities.set(tree, 'status', other)
  igniteAlong(entities, 3, at(10, 10), at(10, 10))
  assert.equal(entities.get(tree)!.status, other | STATUS.burning)
  updateFires(entities, 1000)
  assert.equal(entities.get(tree)!.status, other)
})

test('only catching fire and burning out need the map redrawn', () => {
  const { entities } = createForest()
  entities.takeChanges()
  igniteAlong(entities, 3, at(10, 10), at(10, 10))
  assert.ok(entities.takeChanges())
  const { revision } = entities
  updateFires(entities, 1)
  assert.equal(entities.takeChanges(), undefined)
  assert.ok(entities.revision > revision)
  updateFires(entities, 1000)
  assert.ok(entities.takeChanges())
})
