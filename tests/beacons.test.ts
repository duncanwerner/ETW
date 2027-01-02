import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Adjuster } from '../src/editor/adjuster.ts'
import { BeaconPlacer } from '../src/editor/beacon-placer.ts'
import { History } from '../src/editor/history.ts'
import { beaconsKnownTo, BeaconStore } from '../src/world/beacons.ts'
import { GroundGrid } from '../src/world/ground-grid.ts'
import { Heightmap } from '../src/world/heightmap.ts'
import { decodeMapFile, encodeMapFile } from '../src/world/map-file.ts'
import { copyMap } from '../src/world/map-store.ts'
import { emptyMap } from '../src/world/maps.ts'

function setup() {
  const heightmap = new Heightmap(1, 1, () => true)
  const map = { ...emptyMap(heightmap), ground: new GroundGrid(heightmap) }
  const history = new History()
  return { ...map, map, history, placer: new BeaconPlacer(map, history), adjuster: new Adjuster(map, history) }
}

test('units know the beacons of their team at any distance, and no others', () => {
  const beacons = new BeaconStore()
  const goal = beacons.add({ type: 'goal', team: 'red', x: 100, z: 1100 })
  const gather = beacons.add({ type: 'gather point', team: 'red', x: 70, z: 100 })
  beacons.add({ type: 'goal', team: 'blue', x: 110, z: 100 })
  const known = beaconsKnownTo(beacons, { team: 'red', x: 100, z: 100 })
  assert.deepEqual(known.map(({ id, type, distance }) => [id, type, distance]), [
    [gather, 'gather point', 30], [goal, 'goal', 1000],
  ])
  assert.ok(Math.abs(known[0].heading - 1.5 * Math.PI) < 1e-9, 'west')
  assert.ok(Math.abs(known[1].heading - Math.PI) < 1e-9, 'south')
  assert.deepEqual(beaconsKnownTo(beacons, { team: 'green', x: 100, z: 100 }), [])
})

test('beacons added during a game are known at once, and not on the map it started from', () => {
  const { map, beacons } = setup()
  const game = copyMap(map)
  game.beacons.add({ type: 'waypoint', team: 'red', x: 5, z: 5 })
  assert.equal(beaconsKnownTo(game.beacons, { team: 'red', x: 5, z: 15 }).length, 1)
  assert.equal(beacons.count, 0)
})

test('placing a beacon follows the pointer and is undone as one', () => {
  const { beacons, history, placer } = setup()
  placer.place({ type: 'goal', team: 'red' }, { x: 10, z: 10 })
  placer.moveTo({ x: 15, z: 10 })
  placer.moveTo({ x: 20, z: 10 })
  placer.finish()
  const placed = [{ type: 'goal', team: 'red', x: 20, z: 10 }]
  assert.deepEqual(beacons.toSaved(), placed)
  history.undo()
  assert.equal(beacons.count, 0)
  assert.equal(history.canUndo, false)
  history.redo()
  assert.deepEqual(beacons.toSaved(), placed)
})

test('beacons can be moved over anything, but not off the map, and change teams', () => {
  const { beacons, units, history, adjuster } = setup()
  units.add({ type: 'tower', team: 'blue', x: 30, z: 30 })
  const id = beacons.add({ type: 'goal', team: 'red', x: 10, z: 10 })
  const which = { kind: 'beacon', id } as const
  assert.equal(adjuster.move(which, { x: 30, z: 30 }), undefined)
  assert.equal(adjuster.move(which, { x: 99, z: 30 }), 'off the map')
  adjuster.finish()
  assert.equal(beacons.get(id)?.x, 30)
  adjuster.change(which, { team: 'green' })
  adjuster.finish()
  assert.equal(adjuster.remove(which), true)
  history.undo()
  assert.equal(beacons.get(id)?.team, 'green')
  history.undo()
  history.undo()
  assert.deepEqual(beacons.get(id), { type: 'goal', team: 'red', x: 10, z: 10 })
})

test('beacons are exported, and damaged ones rejected', async () => {
  const { map, beacons } = setup()
  beacons.add({ type: 'spawn point', team: 'red', x: 10, z: 10 })
  assert.deepEqual((await decodeMapFile(await encodeMapFile(map))).beacons.toSaved(), beacons.toSaved())
  beacons.add({ type: 'goal', team: 'red', x: NaN, z: 10 })
  await assert.rejects(decodeMapFile(await encodeMapFile(map)), /unsupported/)
})
