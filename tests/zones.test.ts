import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Adjuster } from '../src/editor/adjuster.ts'
import { History } from '../src/editor/history.ts'
import { ZoneDrawer } from '../src/editor/zone-drawer.ts'
import { GroundGrid } from '../src/world/ground-grid.ts'
import { Heightmap } from '../src/world/heightmap.ts'
import { emptyMap } from '../src/world/maps.ts'
import { cornersOf, isInZone, zoneArea, zoneFrom } from '../src/world/zones.ts'

/** Open to the south. */
const HOOK = [
  { x: 10, z: 10 }, { x: 50, z: 10 }, { x: 50, z: 50 }, { x: 40, z: 50 }, { x: 40, z: 20 }, { x: 10, z: 20 },
]
const square = (x: number, z: number, side: number) =>
  [{ x, z }, { x: x + side, z }, { x: x + side, z: z + side }, { x, z: z + side }]

function setup() {
  const heightmap = new Heightmap(1, 1, () => true)
  const map = { ...emptyMap(heightmap), ground: new GroundGrid(heightmap) }
  const history = new History()
  return { zones: map.zones, history, drawer: new ZoneDrawer(map, history), adjuster: new Adjuster(map, history) }
}

test('zones can have any shape', () => {
  for (const corners of [HOOK, HOOK.toReversed()]) {
    const zone = zoneFrom('red', corners)
    assert.deepEqual(cornersOf(zone), corners)
    assert.equal(zoneArea(zone), 700)
    const inside = [[20, 15], [45, 45], [45, 12]].map(([x, z]) => isInZone(zone, { x, z }))
    assert.deepEqual(inside, [true, true, true])
    const outside = [[20, 30], [5, 15], [45, 55], [60, 20]].map(([x, z]) => isInZone(zone, { x, z }))
    assert.deepEqual(outside, [false, false, false, false])
  }
})

test('the smallest of overlapping zones is found first', () => {
  const { zones } = setup()
  const small = zones.add(zoneFrom('blue', square(20, 20, 10)))
  const large = zones.add(zoneFrom('red', square(10, 10, 40)))
  assert.equal(zones.findAt({ x: 25, z: 25 }), small)
  assert.equal(zones.findAt({ x: 12, z: 12 }), large)
  assert.equal(zones.findAt({ x: 5, z: 5 }), undefined)
})

test('a zone is drawn corner by corner and undone as one', () => {
  const { zones, history, drawer } = setup()
  drawer.add({ x: 10, z: 10 })
  drawer.add({ x: 30, z: 10 })
  drawer.finish({ team: 'red' })
  assert.equal(zones.count, 0, 'two corners are not enough')
  drawer.add({ x: 60, z: 60 })
  drawer.removeLast()
  drawer.add({ x: 30, z: 40 })
  drawer.finish({ team: 'red' })
  const drawn = zones.toSaved()
  assert.deepEqual(drawn.map(cornersOf), [[{ x: 10, z: 10 }, { x: 30, z: 10 }, { x: 30, z: 40 }]])
  assert.deepEqual(drawer.corners, [])
  history.undo()
  assert.equal(zones.count, 0)
  assert.equal(history.canUndo, false)
  history.redo()
  assert.deepEqual(zones.toSaved(), drawn)
})

test('zones keep their shape when they move, and can change teams', () => {
  const { zones, history, adjuster } = setup()
  const id = zones.add(zoneFrom('red', square(10, 10, 10)))
  const before = zones.toSaved()
  assert.equal(adjuster.move({ kind: 'zone', id }, { x: 35, z: 25 }), undefined)
  adjuster.change({ kind: 'zone', id }, { team: 'blue' })
  assert.equal(adjuster.move({ kind: 'zone', id }, { x: -5, z: 25 }), 'off the map')
  adjuster.finish()
  assert.deepEqual(cornersOf(zones.get(id)!), square(30, 20, 10))
  assert.equal(zones.get(id)!.team, 'blue')
  history.undo()
  assert.deepEqual(zones.toSaved(), before)
  adjuster.remove({ kind: 'zone', id })
  assert.equal(zones.count, 0)
  history.undo()
  assert.deepEqual(zones.toSaved(), before)
})

test('corners can be moved on their own, but not off the map', () => {
  const { zones, history, adjuster } = setup()
  const id = zones.add(zoneFrom('red', square(10, 10, 10)))
  const corner = { kind: 'zone', id, corner: 2 } as const
  adjuster.move(corner, { x: 30, z: 30 })
  adjuster.move(corner, { x: 50, z: 40 })
  assert.equal(adjuster.move(corner, { x: 70, z: 40 }), 'off the map')
  adjuster.finish()
  const moved = [{ x: 10, z: 10 }, { x: 20, z: 10 }, { x: 50, z: 40 }, { x: 10, z: 20 }]
  assert.deepEqual(cornersOf(zones.get(id)!), moved)
  history.undo()
  assert.deepEqual(cornersOf(zones.get(id)!), square(10, 10, 10))
  assert.equal(history.canUndo, false)
})

test('corners can be removed until a zone has too few, and is gone', () => {
  const { zones, history, adjuster } = setup()
  const id = zones.add(zoneFrom('red', square(10, 10, 10)))
  const corner = { kind: 'zone', id, corner: 1 } as const
  assert.equal(adjuster.remove(corner), true)
  const triangle = [{ x: 10, z: 10 }, { x: 20, z: 20 }, { x: 10, z: 20 }]
  assert.deepEqual(cornersOf(zones.get(id)!), triangle)
  adjuster.remove(corner)
  assert.equal(zones.count, 0)
  history.undo()
  assert.deepEqual(cornersOf(zones.get(id)!), triangle)
  history.undo()
  assert.deepEqual(cornersOf(zones.get(id)!), square(10, 10, 10))
})
