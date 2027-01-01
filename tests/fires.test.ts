import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Fires, igniteAlong, INTEGRITY_LEFT, SPREAD_DISTANCE } from '../src/game/fires.ts'
import { burnStage } from '../src/world/burning.ts'
import { EntityStore, STATUS } from '../src/world/entities.ts'
import { ScorchMap } from '../src/world/scorch.ts'

function createForest() {
  const entities = new EntityStore({ width: 64, depth: 64 })
  const tree = entities.add({ type: 'common tree', x: 10, z: 10 })
  const rock = entities.add({ type: 'medium rock', x: 14, z: 10 })
  const far = entities.add({ type: 'dead tree', x: 50, z: 50 })
  const stage = (id: number) => burnStage(entities, [0, 1, 2].find((slot) => entities.idAt(slot) === id)!)
  return { entities, tree, rock, far, stage }
}

function startFires(entities: EntityStore, random: () => number, scorch = new ScorchMap({ width: 64, depth: 64 })) {
  return new Fires({ entities, scorch }, random)
}

/** Burns without regard for earlier calls. Nothing spreads unless it is likely. */
const updateFires = (entities: EntityStore, seconds: number) => startFires(entities, () => 0.999).update(seconds)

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

test('each fire gets a new random speed', () => {
  const { entities, tree } = createForest()
  igniteAlong(entities, 3, at(10, 10), at(10, 10), () => 0)
  const slow = entities.get(tree)!.burnPace
  entities.set(tree, 'status', 0)
  igniteAlong(entities, 3, at(10, 10), at(10, 10), () => 1)
  assert.ok(entities.get(tree)!.burnPace > slow * 2)
})

/** Burns one tree with another at a distance, many times. Returns how often the other catches fire. */
function shareSpread(distance: number, step: number, type = 'common tree'): number {
  let seed = 7
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const runs = 1500
  let spread = 0
  for (let i = 0; i < runs; i++) {
    const entities = new EntityStore({ width: 64, depth: 64 })
    entities.add({ type: 'common tree', x: 10, z: 10 })
    const other = entities.add({ type, x: 10 + distance, z: 10 })
    igniteAlong(entities, 1, at(10, 10), at(10, 10), random)
    const fires = startFires(entities, random)
    for (let time = 0; time < 40; time += step) fires.update(step)
    if (entities.get(other)!.burnTime > 0) spread++
  }
  return spread / runs
}

test('fire spreads to what is near, less often with distance, and never far', () => {
  const near = shareSpread(SPREAD_DISTANCE / 2, 0.1)
  const middle = shareSpread(SPREAD_DISTANCE * 1.5, 0.1)
  assert.ok(near > 0.6, `${near}`)
  assert.ok(middle > 0.1 && middle < near - 0.2, `${middle}`)
  assert.equal(shareSpread(SPREAD_DISTANCE * 3.1, 0.1), 0)
  assert.equal(shareSpread(2, 0.1, 'medium rock'), 0)
})

test('the frame rate does not change how likely fire is to spread', () => {
  const shares = [1 / 60, 1 / 10, 0.5].map((step) => shareSpread(SPREAD_DISTANCE, step))
  assert.ok(Math.max(...shares) - Math.min(...shares) < 0.06, `${shares}`)
})

test('burning wears down integrity, on top of other damage', () => {
  const { entities, tree, far } = createForest()
  const fires = startFires(entities, () => 0.999)
  const isClose = (id: number, expected: number) => {
    const { integrity } = entities.get(id)!
    assert.ok(Math.abs(integrity - expected) < 0.001, `${integrity}`)
  }
  entities.set(far, 'integrity', 0.5)
  igniteAlong(entities, 3, at(10, 10), at(10, 10))
  igniteAlong(entities, 3, at(50, 50), at(50, 50))
  for (let i = 0; i < 300; i++) fires.update(1 / 60)
  const partly = entities.get(tree)!.integrity
  assert.ok(partly < 0.95 && partly > 0.3, `${partly}`)

  // Put out early, it keeps what is left.
  entities.set(tree, 'status', 0)
  fires.update(5)
  isClose(tree, partly)
  igniteAlong(entities, 3, at(10, 10), at(10, 10))
  for (let i = 0; i < 3000; i++) fires.update(1 / 60)
  isClose(tree, INTEGRITY_LEFT)
  isClose(far, INTEGRITY_LEFT * 0.5)
})

test('the ground under a burning tree gets darker, and stays that way', () => {
  const { entities } = createForest()
  const scorch = new ScorchMap({ width: 64, depth: 64 })
  const fires = startFires(entities, () => 0.999, scorch)
  igniteAlong(entities, 3, at(10, 10), at(10, 10))
  fires.update(3)
  const early = scorch.at(10, 10)
  assert.ok(early > 0)
  fires.update(60)
  assert.ok(scorch.at(10, 10) > early * 1.5)
  assert.equal(scorch.at(20, 10), 0)
  scorch.takeChanges()
  fires.update(60)
  assert.deepEqual(scorch.takeChanges(), [])
})

test('grass burns away completely, sooner than a tree burns out', () => {
  const { entities, tree, stage } = createForest()
  const grass = [0, 1, 2].map((i) => entities.add({ type: 'tall grass', x: 30 + i, z: 10 }))
  igniteAlong(entities, 3, at(10, 10), at(31, 10), () => 0.5)
  updateFires(entities, 1)
  assert.ok(grass.every((id) => entities.has(id)))
  for (let i = 0; i < 12; i++) updateFires(entities, 1)
  assert.ok(grass.every((id) => !entities.has(id)))
  assert.equal(stage(tree), 'partly burned')
  assert.equal(entities.count, 3)
})
