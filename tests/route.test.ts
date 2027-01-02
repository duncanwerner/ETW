import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GROUND_LASTS, LocalMap } from '../src/game/local-map.ts'
import { findRoute, pointAhead, timeFor, unitsNear, type Point, type Surroundings } from '../src/game/route.ts'
import { MIN_HEIGHT, HEIGHT_STEP } from '../src/world/heightmap.ts'
import { unitType } from '../src/world/unit-types.ts'

/** What a unit in the middle of a world of 1 km knows, which is nothing at first. */
function setup(typeName = 'tank') {
  const from = { x: 501, z: 501 }
  const map = new LocalMap(from.x, from.z)
  const type = unitType(typeName)
  const surroundings: Surroundings = { type, map, now: 0, width: 1000, depth: 1000, others: [], visitsTo: () => 0 }
  const see = (x: number, z: number, isObstacle: boolean, height = 10) => {
    const level = Math.round((height - MIN_HEIGHT) / HEIGHT_STEP)
    map.seeGround(x, z, { obstacles: [isObstacle ? 1 : 0], slopes: [0], lowest: [level], highest: [level] }, 0, 0)
  }
  /** A north-south wall, 30 m ahead to the east. */
  const wall = (z0: number, z1: number) => {
    for (let z = z0; z <= z1; z += 2) see(531, z, true)
  }
  const plan = (target: Point, within = 4) => findRoute(from, { ...target, within }, surroundings).route
  /** Where a route crosses a line from north to south. */
  const crossing = (points: readonly Point[], x: number) => {
    let at: Point = from
    for (const point of points) {
      if (at.x <= x && point.x >= x) return at.z + ((point.z - at.z) * (x - at.x)) / (point.x - at.x)
      at = point
    }
    return undefined
  }
  return { from, map, surroundings, see, wall, plan, crossing }
}

const AHEAD = { x: 561, z: 501 }

test('without knowing anything, the route is straight', () => {
  const { from, surroundings, plan } = setup()
  const { points, isPartial } = plan(AHEAD)
  assert.equal(isPartial, false)
  assert.ok(points.every(({ z }) => Math.abs(z - 501) <= 2))
  const time = timeFor(from, points, { ...AHEAD, within: 4 }, surroundings)
  assert.ok(time < (56 / 6) * 1.05, `${time}`)
})

test('routes go around what is known, by the nearer end', () => {
  const { from, surroundings, wall, plan, crossing } = setup()
  wall(491, 551)
  const { points, isPartial } = plan(AHEAD)
  assert.equal(isPartial, false)
  const z = crossing(points, 531)!
  assert.ok(z < 490 - 2.5 + 0.01 && z > 480, `${z}`)
  assert.ok(timeFor(from, points, { ...AHEAD, within: 4 }, surroundings) < Infinity, 'nothing is in the way')
  assert.equal(timeFor(from, [AHEAD], { ...AHEAD, within: 4 }, surroundings), Infinity)
})

test('gaps are only for units that fit', () => {
  const through = (type: string) => {
    const { wall, plan, crossing } = setup(type)
    wall(451, 499)
    wall(503, 551) // Leaves 2 m.
    return Math.abs(crossing(plan(AHEAD).points, 531)! - 501) < 1
  }
  assert.equal(through('infantry'), true)
  assert.equal(through('tank'), false)
})

test('what was seen long ago no longer counts', () => {
  const { surroundings, wall, plan, crossing } = setup()
  wall(461, 541)
  assert.ok(Math.abs(crossing(plan(AHEAD).points, 531)! - 501) > 30)
  surroundings.now = GROUND_LASTS
  assert.ok(Math.abs(crossing(plan(AHEAD).points, 531)! - 501) < 2)
})

test('paths are worth a detour, but not any detour', () => {
  for (const [away, isWorthIt] of [[8, true], [40, false]] as const) {
    const { map, see, plan, crossing } = setup()
    for (let x = 501; x <= 597; x += 2) {
      for (const z of [501 + away, 503 + away]) {
        see(x, z, false)
        map.seePath(x, z, true, 0)
      }
    }
    const z = crossing(plan({ x: 595, z: 501 }).points, 550)!
    assert.equal(z > 501 + away - 2, isWorthIt, `${z}`)
  }
})

test('hills are avoided if going around is quicker', () => {
  const { see, plan, crossing } = setup()
  for (let x = 521; x <= 541; x += 2) {
    for (let z = 491; z <= 511; z += 2) see(x, z, false, 10 + Math.max(0, 5 - Math.abs(x - 531) / 2))
  }
  assert.ok(Math.abs(crossing(plan(AHEAD).points, 531)! - 501) > 8)
})

test('a target off the map is approached by the better side', () => {
  const { map, wall, plan } = setup()
  wall(471, 599)
  const { points, isPartial } = plan({ x: 900, z: 501 })
  assert.equal(isPartial, false)
  assert.ok(points.some(({ x, z }) => x > 520 && x < 540 && z < 470))
  const end = points.at(-1)!
  assert.ok(end.x > map.corner.x + 196, 'it ends at the edge')
})

test('without a way through, the route leads as near as possible', () => {
  const { see, plan } = setup()
  for (let i = 481; i <= 521; i += 2) {
    for (const [x, z] of [[481, i], [521, i], [i, 481], [i, 521]]) see(x, z, true)
  }
  const { points, isPartial } = plan(AHEAD)
  assert.equal(isPartial, true)
  const end = points.at(-1)!
  assert.ok(end.x > 515 && end.x < 520, `${end.x}`)
  assert.ok(Math.abs(end.z - 501) <= 2)
})

test('others nearby are driven around, unless nothing else is left', () => {
  const { from, map, surroundings, see, wall, plan, crossing } = setup()
  map.seeUnit(7, { position: { x: 531, z: 501 }, type: 'tank' }, 0)
  map.seeUnit(8, { position: { x: 521, z: 501 }, type: 'aircraft' }, 0)
  const near = unitsNear(from, surroundings.type, map, 0, 40)
  assert.deepEqual(near, [{ x: 531, z: 501, room: 5 }])
  assert.deepEqual(unitsNear(from, surroundings.type, map, 10, 40), [], 'it will have moved on')
  surroundings.others = near
  assert.ok(Math.abs(crossing(plan(AHEAD).points, 531)! - 501) >= 5)
  // A room around the unit, with the other in the only door.
  wall(481, 495)
  wall(507, 521)
  for (let x = 481; x <= 531; x += 2) {
    see(x, 481, true)
    see(x, 521, true)
  }
  for (let z = 481; z <= 521; z += 2) see(481, z, true)
  assert.ok(Math.abs(crossing(plan(AHEAD).points, 531)! - 501) < 3)
})

test('a unit that touches a corner first moves away from it', () => {
  const { surroundings, see } = setup('infantry')
  see(499, 503, true) // From 498 to 500, and 502 to 504.
  const from = { x: 500.05, z: 501.502 }
  const [first] = findRoute(from, { x: 520, z: 512, within: 2 }, surroundings).route.points
  const length = Math.hypot(first.x - from.x, first.z - from.z)
  const at = { x: from.x + ((first.x - from.x) / length) * 0.1, z: from.z + ((first.z - from.z) / length) * 0.1 }
  assert.ok(Math.hypot(at.x - 500, at.z - 502) >= 0.5, JSON.stringify(first))
})

test('marked places are avoided', () => {
  const { map, plan, crossing } = setup()
  map.markers.push({ x: 531, z: 501, radius: 10 })
  assert.ok(Math.abs(crossing(plan(AHEAD).points, 531)! - 501) >= 12.5)
})

test('off the map, routes prefer places where the unit has not been', () => {
  const { surroundings, wall, plan } = setup()
  wall(401, 599)
  const far = { x: 900, z: 490 }
  assert.ok(plan(far).points.at(-1)!.z < 501, 'the north end is nearer')
  surroundings.visitsTo = (_, z) => (z < 501 ? 1 : 0)
  assert.ok(plan(far).points.at(-1)!.z > 501)
})

test('units keep their whole size away from ground that they cannot cross, if there is room', () => {
  for (const [half, least] of [[8, 3], [3, 1]] as const) {
    const { map, see, plan } = setup()
    // A ridge with a path along its edge, and nothing but steep ground around it.
    for (let x = 401; x <= 599; x += 2) {
      for (let z = 401; z <= 599; z += 2) {
        const isRidge = x > 490 && Math.abs(z - 501) < half
        map.seeGround(x, z, { obstacles: [0], slopes: [isRidge ? 0 : 200], lowest: [30000], highest: [30000] }, 0, 0)
        if (isRidge && z > 501 + half - 3) map.seePath(x, z, true, 0)
      }
    }
    see(501, 501, false)
    const { points, isPartial } = plan({ x: 595, z: 501 })
    assert.equal(isPartial, false)
    for (const { z } of points) assert.ok(half - Math.abs(z - 501) >= least, `${z} on a ridge of ${2 * half} m`)
  }
})

test('along a slanted edge, the route is straight instead of in steps', () => {
  const { from, see, plan } = setup('hovercraft')
  // Obstacles on one side of a line from northwest to southeast, which isn't along the cells.
  for (let x = 481; x <= 561; x += 2) {
    const edge = 505 + (x - 501) * 0.6
    for (let z = 401; z <= 599; z += 2) if (z > edge + 4) see(x, z, true)
  }
  const { points } = plan({ x: 561, z: 536 })
  let turned = 0
  let before: number | undefined
  let at: Point = from
  for (const point of points) {
    const direction = Math.atan2(point.z - at.z, point.x - at.x)
    if (before !== undefined) turned += Math.abs(direction - before)
    before = direction
    at = point
  }
  assert.ok(turned < Math.PI / 3, `${turned}`)
})

test('units that move are not planned around', () => {
  const { from, map, surroundings } = setup()
  map.seeUnit(7, { position: { x: 531, z: 501 }, velocity: { x: -2, z: 0 }, type: 'tank' }, 0)
  map.seeUnit(8, { position: { x: 521, z: 501 }, velocity: { x: 0, z: 0 }, type: 'tank' }, 0)
  assert.deepEqual(unitsNear(from, surroundings.type, map, 0, 40), [{ x: 521, z: 501, room: 5 }])
})

test('units aim ahead along the line, but not past a sharp corner', () => {
  const from = { x: 0, z: 0 }
  const close = (a: Point, x: number, z: number) => assert.ok(Math.hypot(a.x - x, a.z - z) < 1e-6, JSON.stringify(a))
  close(pointAhead({ x: 4, z: 0 }, from, [{ x: 10, z: 0 }], 2), 6, 0)
  close(pointAhead({ x: 9, z: 0 }, from, [{ x: 10, z: 0 }], 3), 12, 0)
  close(pointAhead({ x: 9, z: 0 }, from, [{ x: 10, z: 0 }, { x: -5, z: 0 }], 3), 12, 0)
  close(pointAhead({ x: 4, z: 3 }, from, [{ x: 10, z: 0 }], 0.5), 7.5, 0)
})
