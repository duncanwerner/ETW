import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LocalMaps } from '../src/game/local-map.ts'
import { Movement, STEP, turnBetween, type Collision } from '../src/game/movement.ts'
import { Sensing } from '../src/game/sensing.ts'
import { SightGrid } from '../src/game/sight-grid.ts'
import { seekGoal, type Strategy } from '../src/game/strategies.ts'
import { GroundGrid } from '../src/world/ground-grid.ts'
import { Heightmap } from '../src/world/heightmap.ts'
import { emptyMap } from '../src/world/maps.ts'
import { unitType } from '../src/world/unit-types.ts'

const NORTH = 0
const EAST = Math.PI / 2

function setup(height: (x: number, z: number) => number = () => 10, strategy: Strategy = seekGoal) {
  const heightmap = new Heightmap(4, 4, () => true)
  heightmap.fill(height)
  const map = { ...emptyMap(heightmap), ground: new GroundGrid(heightmap) }
  const grid = new SightGrid(map)
  const maps = new LocalMaps(map.units)
  const collisions: Collision[] = []
  const movement = new Movement({ grid, beacons: map.beacons, maps }, strategy, (one) => collisions.push(one))
  const { units, beacons, entities } = map
  const all = { x0: 0, z0: 0, x1: 127, z1: 127 }
  const sensing = new Sensing(grid, maps)
  let now = 0
  return {
    ...map, grid, maps, movement, collisions,
    add: (type: string, x: number, z: number, heading = EAST, team = 'red') => {
      const id = units.add({ type, team, x, z, heading })
      grid.update(all)
      return id
    },
    addEntity: (type: string, x: number, z: number) => {
      entities.add({ type, x, z })
      grid.update(all)
    },
    goal: (x: number, z: number, team = 'red') => beacons.add({ type: 'goal', team, x, z }),
    /** Lets time pass in frames, and looks at every one of them. */
    run: (seconds: number, { frame = 1 / 60, held = undefined as number | undefined, each = () => {}, senses = false } = {}) => {
      for (let i = Math.round(seconds / frame); i > 0; i--) {
        now += frame
        movement.update(frame, now, held)
        maps.update(now)
        if (senses) sensing.update(now)
        each()
      }
    },
    distance: (id: number, x: number, z: number) => Math.hypot(units.get(id)!.x - x, units.get(id)!.z - z),
  }
}

test('units drive to the goal of their team and stop near it', () => {
  for (const type of ['infantry', 'tank', 'hovercraft']) {
    const { units, movement, collisions, add, goal, run, distance } = setup()
    const id = add(type, 40, 60)
    const other = add(type, 40, 200, EAST, 'blue')
    goal(160, 90)
    const top = unitType(type).maxSpeed.land
    let fastest = 0
    run(90, { each: () => (fastest = Math.max(fastest, units.get(id)!.speed)) })
    assert.ok(distance(id, 160, 90) <= 10, type)
    assert.equal(units.get(id)!.speed, 0)
    assert.ok(Math.abs(fastest - top) < 1e-6, `${type} got to ${fastest}`)
    assert.equal(movement.describe(id), 'At the goal')
    assert.deepEqual([units.get(other)!.x, units.get(other)!.z], [40, 200], 'no goal of its own')
    assert.equal(movement.describe(other), 'Nowhere to go')
    assert.deepEqual(collisions, [])
  }
})

test('the frame rate makes no difference', () => {
  const result = (frame: number) => {
    const { units, add, goal, run } = setup((x, z) => 12 + 3 * Math.sin(x / 15) * Math.cos(z / 20))
    add('tank', 40, 60, NORTH)
    add('aircraft', 60, 160)
    goal(200, 150)
    run(12, { frame })
    return units.toSaved()
  }
  assert.deepEqual(result(1 / 20), result(1 / 100))
  assert.deepEqual(result(1 / 4), result(1 / 100))
})

test('vehicles take time to turn and to get going', () => {
  const { units, add, goal, run } = setup()
  const tank = add('tank', 100, 100, NORTH)
  goal(100, 200)
  run(1 + STEP) // It plans first.
  assert.ok(Math.abs(Math.abs(turnBetween(NORTH, units.get(tank)!.heading)) - Math.PI / 4) < 0.01)
  assert.deepEqual([units.get(tank)!.x, units.get(tank)!.z], [100, 100], 'it turns on the spot first')
  run(4)
  assert.ok(units.get(tank)!.z > 101)
  const boats = setup(() => -10)
  const boat = boats.add('boat', 100, 100, NORTH)
  boats.goal(100, 200)
  boats.run(6)
  assert.ok(Math.abs(boats.units.get(boat)!.x - 100) > 5, 'boats turn in a curve')
  boats.run(60)
  assert.ok(boats.distance(boat, 100, 200) < 12)
})

test('a unit that runs into what it did not know of then goes around it', () => {
  const { units, maps, movement, collisions, add, addEntity, goal, run, distance } = setup()
  const tank = add('tank', 60, 101)
  addEntity('medium rock', 101, 101)
  goal(200, 101)
  assert.equal(maps.of(tank)!.groundAt(99, 101), undefined)
  let isHit = false
  run(60, {
    each: () => {
      if (isHit || collisions.length === 0) return
      isHit = true
      const { x, speed } = units.get(tank)!
      assert.ok(x > 90 && x + 2.5 <= 98.01, `stopped at ${x}`)
      assert.equal(speed, 0)
      assert.equal(movement.describe(tank), 'Blocked: medium rock')
      assert.equal(maps.of(tank)!.groundAt(99, 101)?.isObstacle, true)
    },
  })
  assert.ok(isHit)
  assert.ok(collisions.length <= 4, `it feels its way around in ${collisions.length}`)
  assert.ok(distance(tank, 200, 101) <= 10)
})

test('cliffs and water stop those that they are too much for', () => {
  const shore = setup((x) => (x < 120 ? 5 : -5))
  const tank = shore.add('tank', 60, 60)
  const hovercraft = shore.add('hovercraft', 200, 120, -EAST)
  const boat = shore.add('boat', 200, 180, -EAST, 'blue')
  shore.goal(220, 60)
  shore.goal(40, 180, 'blue')
  shore.run(40, { senses: true })
  assert.ok(shore.units.get(tank)!.x < 122)
  assert.ok(shore.units.get(boat)!.x > 118)
  assert.ok(shore.distance(hovercraft, 220, 60) <= 12)
})

test('climbing is slow and paths are fast', () => {
  const speedOn = (height: (x: number) => number, hasPath: boolean) => {
    const { units, paths, add, goal, run } = setup(height)
    if (hasPath) paths.paint({ x: 0, z: 100 }, { x: 255, z: 100 }, 4, 1)
    const tank = add('tank', 60, 100)
    goal(240, 100)
    run(6)
    return units.get(tank)!.speed
  }
  const level = speedOn(() => 10, false)
  assert.ok(speedOn((x) => x * 0.25, false) < level * 0.75)
  assert.ok(Math.abs(speedOn((x) => 64 - x * 0.25, false) - level) < 1e-6)
  assert.ok(Math.abs(speedOn(() => 10, true) - level * 1.25) < 1e-6)
})

test('units never overlap, and a crowd settles around the goal', () => {
  const { units, movement, add, goal, run } = setup()
  const ids = Array.from({ length: 12 }, (_, i) => add(i % 3 ? 'infantry' : 'tank', 30 + (i % 4) * 9, 70 + Math.floor(i / 4) * 30))
  goal(150, 100)
  const closest = () => {
    let least = Infinity
    for (const a of ids) {
      for (const b of ids) {
        if (a >= b) continue
        const [one, two] = [units.get(a)!, units.get(b)!]
        const room = unitType(one.type).footprint + unitType(two.type).footprint
        least = Math.min(least, Math.hypot(one.x - two.x, one.z - two.z) - room)
      }
    }
    return least
  }
  let least = Infinity
  run(120, { frame: 0.1, each: () => (least = Math.min(least, closest())) })
  assert.ok(least >= 0, `${least}`)
  const arrived = ids.filter((id) => movement.describe(id) === 'At the goal')
  assert.ok(arrived.length >= 8, `${arrived.length} arrived`)
})

test('aircraft never stop: they circle the goal, apart from each other and over anything', () => {
  const { units, add, addEntity, goal, run, distance } = setup((x) => (x > 100 && x < 120 ? 40 : -5))
  const planes = [add('aircraft', 30, 100), add('aircraft', 30, 110), add('aircraft', 30, 120)]
  addEntity('medium rock', 80, 100)
  goal(170, 110)
  run(20)
  let apart = Infinity
  const turned = new Set<number>()
  run(40, {
    each: () => {
      for (const id of planes) {
        const unit = units.get(id)!
        assert.ok(unit.speed >= unitType('aircraft').minSpeed)
        assert.ok(distance(id, 170, 110) > 15 && distance(id, 170, 110) < 75, `${distance(id, 170, 110)}`)
        turned.add(Math.round(((unit.heading % 6.28) + 6.28) % 6.28))
      }
      const [a, b] = planes
      apart = Math.min(apart, distance(a, units.get(b)!.x, units.get(b)!.z))
    },
  })
  assert.ok(apart > 5.5, `${apart}`)
  assert.ok(turned.size >= 6)
})

test('a unit that is held stays, and one moved away sets off again', () => {
  const { units, add, goal, run, distance } = setup()
  const tank = add('tank', 60, 100)
  goal(150, 100)
  run(3, { held: tank })
  assert.equal(units.get(tank)!.x, 60)
  run(40)
  assert.ok(distance(tank, 150, 100) <= 10)
  units.restore(tank, { ...units.remove(tank)!, x: 90, z: 160 })
  run(40)
  assert.ok(distance(tank, 150, 100) <= 10)
})

test('what units do is up to their strategy, which only sees what they know', () => {
  const seen = new Set<string>()
  const goWest: Strategy = (knowledge) => {
    Object.keys(knowledge).forEach((key) => seen.add(key))
    return { aim: 'sunset', x: 20, z: knowledge.self.z, within: 5 }
  }
  const { movement, add, goal, run, distance } = setup(() => 10, goWest)
  const tank = add('tank', 100, 100)
  goal(200, 100)
  run(1)
  assert.equal(movement.describe(tank), 'Heading for the sunset')
  run(40)
  assert.ok(distance(tank, 20, 100) <= 5)
  assert.deepEqual([...seen].sort(), ['beacons', 'map', 'now', 'self'])
})

test('units drive around what they see, without touching it', () => {
  for (const type of ['infantry', 'tank', 'hovercraft']) {
    const { add, addEntity, goal, run, distance, collisions } = setup()
    const id = add(type, 40, 101)
    for (let z = 81; z <= 121; z += 4) addEntity('medium rock', 101, z)
    goal(180, 101)
    run(100, { senses: true })
    assert.ok(distance(id, 180, 101) <= 10, type)
    assert.deepEqual(collisions, [], type)
  }
})

test('boats get off the shore again', () => {
  const collisionsWith = (senses: boolean, seconds: number) => {
    const { add, goal, run, distance, collisions } = setup((x, z) => (x > 110 && x < 130 && z > 70 && z < 130 ? 5 : -10))
    const boat = add('boat', 60, 100)
    goal(200, 100)
    run(seconds, { senses })
    assert.ok(distance(boat, 200, 100) <= 12, `senses: ${senses}`)
    return collisions.length
  }
  assert.ok(collisionsWith(false, 300) > 0, 'it has to feel its way around')
  assert.equal(collisionsWith(true, 60), 0)
})
