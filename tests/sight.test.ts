import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LightMap } from '../src/game/light-map.ts'
import { LocalMaps } from '../src/game/local-map.ts'
import { LOOK_INTERVAL, Sensing } from '../src/game/sensing.ts'
import { hasLineOfSight, observerFor, sensorCoverage, sightBetween, sweep, type Observer } from '../src/game/sight.ts'
import { SightGrid } from '../src/game/sight-grid.ts'
import { GroundGrid } from '../src/world/ground-grid.ts'
import { Heightmap } from '../src/world/heightmap.ts'
import { emptyMap } from '../src/world/maps.ts'
import { beamOf, covers, estimateIntegrity, type Beam, type Sensor, type SensorKind } from '../src/world/sensors.ts'
import { lightAt, MOONLIGHT } from '../src/world/sun.ts'

const ALL = { x0: 0, z0: 0, x1: 127, z1: 127 }
const NORTH = 0
const EAST = Math.PI / 2
const WEST = -EAST

function setup(height: (x: number, z: number) => number = () => 10) {
  const heightmap = new Heightmap(4, 4, () => true)
  heightmap.fill(height)
  const map = emptyMap(heightmap)
  const grid = new SightGrid({ ...map, ground: new GroundGrid(heightmap) })
  const add = (type: string, x: number, z: number, heading = NORTH, team = 'red') => {
    const id = map.units.add({ type, team, x, z, heading })
    grid.update(ALL)
    return id
  }
  const addEntity = (type: string, x: number, z: number) => {
    map.entities.add({ type, x, z })
    grid.update(ALL)
  }
  const maps = new LocalMaps(map.units)
  const sensing = new Sensing(grid, maps)
  const lights = new LightMap(grid)
  let now = 0
  /** Lets time pass in steps like frames. */
  const run = (seconds: number) => {
    for (const end = now + seconds; now < end; ) {
      now += 0.05
      lights.update()
      maps.update(now)
      sensing.update(now)
    }
  }
  return { ...map, grid, maps, lights, add, addEntity, run }
}

const sensor = (kind: SensorKind, fieldOfView = 360, range = 100): Sensor => ({
  kind, range, fieldOfView, direction: 0, typeRange: 0, teamRange: 0, integrityRange: 0,
})
const observer = (x: number, z: number, eye: number, ...sensors: Sensor[]): Observer => ({
  id: -1, x, z, eye, top: eye, beams: sensors.map((one) => beamOf(one, NORTH, 0, 0)), isLit: false, hasLampOn: false,
})

/** The cells seen according to each of the two ways. */
function seenBy(grid: SightGrid, from: Observer) {
  const exact = new Set<number>()
  for (const one of from.beams) sensorCoverage(grid, from, one, (cell, isSeen) => isSeen && exact.add(cell))
  const swept = new Set<number>()
  sweep(grid, from, (cell) => swept.add(cell))
  const sees = (x: number, z: number) => {
    const cell = grid.cellAt(x, z)
    return [exact.has(cell), swept.has(cell)]
  }
  return { exact, swept, sees }
}

test('hills hide what is behind them, except from high up', () => {
  const ridge = (x: number) => (x > 140 && x < 150 ? 20 : 10)
  const { grid } = setup(ridge)
  const low = seenBy(grid, observer(101, 101, 12, sensor('vision')))
  assert.deepEqual(low.sees(130, 101), [true, true])
  assert.deepEqual(low.sees(170, 101), [false, false])
  assert.deepEqual(low.sees(60, 101), [true, true])
  const high = seenBy(grid, observer(101, 101, 60, sensor('vision')))
  assert.deepEqual(high.sees(170, 101), [true, true])
})

test('trees stop vision but not lidar, and rocks stop both', () => {
  const { grid, addEntity } = setup()
  addEntity('common tree', 121, 101)
  addEntity('medium rock', 101, 121)
  const vision = seenBy(grid, observer(101, 101, 11, sensor('vision')))
  const lidar = seenBy(grid, observer(101, 101, 11, sensor('lidar')))
  assert.deepEqual(vision.sees(121, 101), [true, true], 'the tree itself')
  assert.deepEqual(vision.sees(135, 101), [false, false])
  assert.deepEqual(lidar.sees(135, 101), [true, true])
  assert.deepEqual(vision.sees(101, 135), [false, false])
  assert.deepEqual(lidar.sees(101, 135), [false, false])
})

test('sensors only cover their cone and range', () => {
  const { grid } = setup()
  const { sees } = seenBy(grid, observer(101, 101, 12, sensor('vision', 90, 60), sensor('lidar', 360, 20)))
  assert.deepEqual(sees(101, 51), [true, true], 'ahead')
  assert.deepEqual(sees(101, 31), [false, false], 'too far ahead')
  assert.deepEqual(sees(151, 101), [false, false], 'to the side')
  assert.deepEqual(sees(101, 115), [true, true], 'near behind, by lidar')
})

test('the fast sweep nearly agrees with the exact way on rough ground', () => {
  const rough = (x: number, z: number) => 14 + 7 * Math.sin(x / 17) * Math.cos(z / 23) + 2 * Math.sin(x / 5 + z / 7)
  const { grid, entities, heightmap } = setup(rough)
  for (let i = 0; i < 250; i++) {
    entities.add({ type: i % 4 ? 'common tree' : 'medium rock', x: (i * 73.7) % 256, z: (i * 41.3) % 256 })
  }
  grid.update(ALL)
  for (const [x, z, up] of [[101, 101, 2], [151, 87, 7], [41, 201, 2], [129, 129, 25]]) {
    const from = observer(x, z, heightmap.heightAt(x, z) + up, sensor('vision', 360, 90), sensor('lidar', 120, 60))
    const { exact, swept } = seenBy(grid, from)
    const both = [...exact].filter((cell) => swept.has(cell)).length
    const either = exact.size + swept.size - both
    const inReach = Math.PI * 45 * 45
    assert.ok((either - both) / inReach < 0.06, `${either - both} of ${inReach} cells differ`)
    assert.ok(exact.size > 100)
  }
})

test('one line between two units answers the same as one for each sensor', () => {
  const rough = (x: number, z: number) => 14 + 6 * Math.sin(x / 13) * Math.cos(z / 19)
  const { grid, units, addEntity, add } = setup(rough)
  for (let i = 0; i < 60; i++) addEntity(i % 3 ? 'common tree' : 'medium rock', (i * 73.7) % 250, (i * 41.3) % 250)
  const ids = Array.from({ length: 24 }, (_, i) =>
    add(['tower', 'tank', 'infantry', 'aircraft'][i % 4], 60 + ((i * 38) % 130), 60 + ((i * 54) % 130), i))
  const observers = ids.map((id) => observerFor(grid, id, units.get(id)!, 0, 3))
  let seen = 0
  let hidden = 0
  const check = (from: Observer, to: Observer, seeing: readonly Beam[]) => {
    for (const beam of from.beams) {
      const { sensor: one, direction, width } = beam
      const dx = to.x - from.x
      const dz = to.z - from.z
      const angle = Math.atan2(dx, -dz) - direction
      const offAxis = Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle)))
      const isCovered = Math.hypot(dx, dz) <= one.range && offAxis <= width / 2
      const [a, b] = [{ x: from.x, y: from.eye, z: from.z }, { x: to.x, y: to.top, z: to.z }]
      const expected = isCovered && hasLineOfSight(grid, a, b, one.kind === 'lidar', from.id, to.id)
      assert.equal(seeing.includes(beam), expected)
      if (expected) seen++
      else if (isCovered) hidden++
    }
  }
  for (const [i, a] of observers.entries()) {
    for (const b of observers.slice(i + 1)) {
      const { aSeesB, bSeesA } = sightBetween(grid, a, b)
      check(a, b, aSeesB)
      check(b, a, bSeesA)
    }
  }
  assert.ok(seen > 30 && hidden > 30, `${seen} seen, ${hidden} hidden`)
})

test('units learn type and team only as others are nearer', () => {
  const { maps, add, run } = setup()
  const tower = add('tower', 100, 100)
  const others = [130, 150, 180].map((x) => add('tank', x, 100, EAST, 'blue'))
  const beyond = add('tank', 205, 100, EAST, 'blue')
  run(9) // One turn of its sensor.
  const { contacts } = maps.of(tower)!
  const known = others.map((id) => [contacts.get(id)?.type?.value, contacts.get(id)?.team?.value])
  assert.deepEqual(known, [['tank', 'blue'], ['tank', undefined], [undefined, undefined]])
  assert.ok(contacts.has(others[2]))
  assert.equal(contacts.has(beyond), false)
})

test('seeing is not mutual, and every pair is checked whatever their number', () => {
  for (const count of [2, 3, 4, 5]) {
    const { maps, add, run } = setup()
    // All look east, one ahead of the other.
    const ids = Array.from({ length: count }, (_, i) => add('infantry', 100 + i * 8, 100 + (i % 2) * 2, EAST))
    run(LOOK_INTERVAL * 3)
    ids.forEach((id, i) => {
      const seen = [...maps.of(id)!.contacts.keys()].sort((a, b) => a - b)
      assert.deepEqual(seen, ids.slice(i + 1), `${i} of ${count}`)
    })
  }
})

test('obstacles are only known once seen', () => {
  const { maps, add, addEntity, run } = setup()
  const soldier = add('infantry', 101, 101, EAST)
  addEntity('medium rock', 121, 101)
  addEntity('medium rock', 81, 101)
  const map = maps.of(soldier)!
  assert.equal(map.groundAt(119, 101), undefined)
  run(LOOK_INTERVAL * 2)
  assert.equal(map.groundAt(119, 101)?.isObstacle, true)
  assert.equal(map.groundAt(111, 101)?.isObstacle, false)
  assert.equal(map.groundAt(81, 101), undefined, 'behind')
})

test('others are forgotten once the place they were at is seen empty, and not before', () => {
  const { maps, units, add, run } = setup()
  const soldier = add('infantry', 101, 101, EAST)
  const tank = add('tank', 125, 101, EAST, 'blue')
  const turn = (heading: number) => units.set(soldier, 'heading', heading)
  run(LOOK_INTERVAL * 2)
  assert.ok(maps.of(soldier)!.contacts.has(tank))
  turn(WEST)
  units.remove(tank)
  run(LOOK_INTERVAL * 6)
  assert.ok(maps.of(soldier)!.contacts.has(tank), 'looking away, it still believes so')
  turn(EAST)
  run(4)
  assert.equal(maps.of(soldier)!.contacts.has(tank), false)
})

test('on open ground every cell in reach is seen, in both ways', () => {
  const { grid } = setup()
  const { exact, swept } = seenBy(grid, observer(129, 129, 20, sensor('vision')))
  assert.equal(swept.size, exact.size)
  assert.ok(Math.abs(swept.size - Math.PI * 50 * 50) < 60)
})

const pointsAt = (one: Sensor, heading: number, from: number, to = from) =>
  Array.from({ length: 36 }, (_, i) => i * 10).filter((degrees) => {
    const angle = (degrees * Math.PI) / 180
    return covers(beamOf(one, heading, from, to), Math.sin(angle) * 20, -Math.cos(angle) * 20)
  })

test('sensors point and sweep relative to where the unit faces', () => {
  const narrow = sensor('lidar', 15)
  assert.deepEqual(pointsAt(narrow, NORTH, 0), [0])
  assert.deepEqual(pointsAt(narrow, EAST, 5), [90])
  assert.deepEqual(pointsAt({ ...narrow, direction: 180 }, EAST, 0), [270], 'one that faces back')

  const turning = { ...narrow, sweep: { angle: 360, period: 4 } }
  assert.deepEqual([0, 1, 2, 3, 4].map((time) => pointsAt(turning, NORTH, time)), [[0], [90], [180], [270], [0]])
  assert.deepEqual(pointsAt(turning, NORTH, 1, 1.5), [90, 100, 110, 120, 130, 140], 'all that it passed')
  assert.equal(pointsAt(turning, NORTH, 1, 9).length, 36)

  const swinging = { ...narrow, sweep: { angle: 120, period: 4 } }
  assert.deepEqual([0, 1, 2, 3].map((time) => pointsAt(swinging, NORTH, time)), [[0], [60], [0], [300]])
  assert.deepEqual(pointsAt(swinging, NORTH, 0.75, 1.25), [40, 50, 60], 'there and back')
  assert.deepEqual(pointsAt(swinging, NORTH, 0, 4).length, 13)
})

test('a narrow sensor that turns misses nothing between looks', () => {
  const { maps, grid, add, run } = setup()
  const tank = add('tank', 129, 129)
  run(5)
  let unknown = 0
  for (let angle = 0; angle < 360; angle += 3) {
    for (let distance = 4; distance < 47; distance += 2) {
      const x = 129 + Math.sin(angle) * distance
      const z = 129 + Math.cos(angle) * distance
      if (grid.cellAt(x, z) >= 0 && !maps.of(tank)!.groundAt(x, z)) unknown++
    }
  }
  assert.equal(unknown, 0)
})

test('others stay known while a sensor turns away, along with their team', () => {
  const { maps, add, run } = setup()
  const tower = add('tower', 100, 100)
  const others = [[130, 100], [100, 130], [75, 90], [90, 75], [120, 120]].map(([x, z]) => add('tank', x, z, 0, 'blue'))
  run(9)
  for (let i = 0; i < 100; i++) {
    run(0.25)
    const { contacts } = maps.of(tower)!
    assert.deepEqual(others.map((id) => contacts.get(id)?.team?.value), others.map(() => 'blue'))
  }
})

const NIGHT = lightAt(0)

test('it is darkest at night and bright by day', () => {
  assert.equal(lightAt(0), MOONLIGHT)
  assert.equal(lightAt(12), 1)
  assert.ok(lightAt(6) > MOONLIGHT && lightAt(6) < 1)
  assert.ok(Math.abs(lightAt(18) - lightAt(6)) < 1e-9)
})

test('at night vision only reaches near or lit ground, in both ways, and lidar as far as ever', () => {
  const { grid } = setup()
  grid.light = NIGHT
  const look = (kind: SensorKind) => {
    const one = sensor(kind, 360, 80)
    return seenBy(grid, { ...observer(101, 101, 20, one), beams: [beamOf(one, NORTH, 0, 0, NIGHT)] })
  }
  assert.deepEqual(look('vision').sees(113, 101), [true, true])
  assert.deepEqual(look('vision').sees(141, 101), [false, false])
  assert.deepEqual(look('lidar').sees(141, 101), [true, true])
  grid.lit[grid.cellAt(141, 101)] = 1
  assert.deepEqual(look('vision').sees(141, 101), [true, true])
  assert.deepEqual(look('vision').sees(145, 101), [false, false])
})

test('at night units see what their lamps show, and others see the lamp but not whose it is', () => {
  const { grid, units, maps, add, run } = setup()
  grid.light = NIGHT
  const hovercraft = add('hovercraft', 100, 100, EAST)
  const soldier = add('infantry', 130, 100, WEST, 'blue')
  const contact = (of: number, other: number) => {
    const known = maps.of(of)!.contacts.get(other)
    return known && [known.type?.value, known.team?.value]
  }
  run(2)
  assert.deepEqual([contact(hovercraft, soldier), contact(soldier, hovercraft)], [undefined, undefined])
  units.restore(hovercraft, { ...units.remove(hovercraft)!, lamp: true })
  run(2)
  assert.deepEqual(contact(hovercraft, soldier), ['infantry', 'blue'])
  assert.deepEqual(contact(soldier, hovercraft), [undefined, undefined])
})

test('what one unit lights, others see too', () => {
  const { grid, units, maps, add, run } = setup()
  grid.light = NIGHT
  const watcher = add('hovercraft', 100, 130, NORTH)
  const lighter = add('hovercraft', 60, 80, EAST)
  const enemy = add('infantry', 100, 80, EAST, 'blue')
  run(2)
  assert.equal(maps.of(watcher)!.contacts.has(enemy), false)
  units.restore(lighter, { ...units.remove(lighter)!, lamp: true })
  run(2)
  assert.ok(maps.of(watcher)!.contacts.has(enemy))
})

test('light goes along with its lamp, adds up, and is not kept by day', () => {
  const { grid, units, lights, add } = setup()
  grid.light = NIGHT
  const ids = [100, 110].map((x) => add('hovercraft', x, 100, EAST))
  const turnOn = (id: number, change = {}) => units.restore(id, { ...units.remove(id)!, lamp: true, ...change })
  const amount = () => grid.lit[grid.cellAt(150, 100)]
  const settle = () => lights.update()
  turnOn(ids[0])
  settle()
  const one = amount()
  assert.ok(one > 0)
  assert.equal(grid.lit[grid.cellAt(60, 100)], 0, 'behind')
  turnOn(ids[1])
  settle()
  assert.ok(amount() > one)
  const { revision } = lights
  settle()
  assert.equal(lights.revision, revision, 'nothing to do for lamps that stay')
  turnOn(ids[1], { heading: WEST })
  settle()
  assert.equal(amount(), one)
  units.remove(ids[0])
  settle()
  assert.equal(amount(), 0)
  assert.ok(grid.lit[grid.cellAt(70, 100)] > 0)
  grid.light = 1
  settle()
  assert.ok(grid.lit.every((value) => value === 0))
})

test('vision notices paths and lidar does not', () => {
  const { grid, maps, paths, add, run } = setup()
  paths.paint({ x: 60, z: 120 }, { x: 190, z: 120 }, 2, 0.5)
  paths.paint({ x: 60, z: 80 }, { x: 190, z: 80 }, 2, 0.5)
  grid.update(ALL)
  // Vision looks north, and only the turning lidar reaches south.
  const tank = add('tank', 129, 101, NORTH)
  run(5)
  const map = maps.of(tank)!
  assert.equal(map.pathAt(129, 81)?.value, true)
  assert.equal(map.pathAt(129, 91)?.value, false)
  assert.equal(map.groundAt(129, 121)?.isObstacle, false)
  assert.equal(map.pathAt(129, 121), undefined)
})

test('integrity is judged as a range that holds the truth, wider from afar', () => {
  const [vision, lidar] = [sensor('vision'), sensor('lidar')]
  assert.deepEqual(estimateIntegrity(vision, 0.6, 10, 40), { low: 0.5, high: 0.75 })
  assert.deepEqual(estimateIntegrity(vision, 0.6, 30, 40), { low: 0.5, high: 1 })
  assert.deepEqual(estimateIntegrity(lidar, 0.63, 10, 40), { low: 0.6, high: 0.7 })
  assert.deepEqual(estimateIntegrity(lidar, 1, 10, 40), { low: 0.9, high: 1 })
  for (const one of [vision, lidar]) {
    for (let i = 1; i <= 100; i++) {
      for (const distance of [5, 35]) {
        const { low, high } = estimateIntegrity(one, i / 100, distance, 40)
        assert.ok(low <= i / 100 && i / 100 <= high)
      }
    }
  }
})

test('units judge the damage of others by their best sensor, and notice more of it', () => {
  const { maps, units, add, run } = setup()
  const tank = add('tank', 100, 100, EAST)
  const ahead = add('infantry', 110, 100, EAST, 'blue')
  const behind = add('infantry', 90, 100, EAST, 'blue')
  const far = add('infantry', 170, 102, EAST, 'blue')
  for (const id of [ahead, behind, far]) units.set(id, 'integrity', 0.63)
  const known = (id: number) => maps.of(tank)!.contacts.get(id)?.integrity?.value
  run(5)
  // Vision sees the one ahead all the time, and lidar passes it every 4 seconds.
  assert.deepEqual(known(ahead), { low: 0.6, high: 0.7 })
  assert.deepEqual(known(behind), { low: 0.6, high: 0.7 })
  assert.ok(maps.of(tank)!.contacts.has(far))
  assert.equal(known(far), undefined)
  units.set(ahead, 'integrity', 0.2)
  run(1)
  assert.ok(known(ahead)!.high <= 0.25)
})
