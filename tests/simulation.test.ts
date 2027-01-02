import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Simulation, TICK } from '../src/game/simulation.ts'
import { STATUS } from '../src/world/entities.ts'
import { Heightmap } from '../src/world/heightmap.ts'
import { emptyMap } from '../src/world/maps.ts'

/** Two teams that cross a wood at night, with a fire, and grass that burns away. */
function createMap() {
  const heightmap = new Heightmap(4, 4, () => true)
  heightmap.fill((x, z) => 12 + 3 * Math.sin(x / 15) * Math.cos(z / 20))
  const map = emptyMap(heightmap)
  for (let i = 0; i < 90; i++) {
    const at = { x: 70 + ((i * 37) % 110), z: 30 + ((i * 61) % 190) }
    map.entities.add({ type: ['common tree', 'medium rock', 'grass'][i % 3], ...at })
  }
  for (let i = 0; i < 12; i++) {
    const isRed = i % 2 === 0
    const type = ['tank', 'infantry', 'hovercraft'][i % 3]
    map.units.add({ type, team: isRed ? 'red' : 'blue', x: isRed ? 30 : 220, z: 60 + i * 11, heading: isRed ? 1.5 : -1.5, lamp: true })
  }
  map.beacons.add({ type: 'goal', team: 'red', x: 225, z: 120 })
  map.beacons.add({ type: 'goal', team: 'blue', x: 25, z: 120 })
  return map
}

const hourAt = (seconds: number) => 5 + seconds / 25

/** Plays in frames as long as `frame` gives, with the same actions at the same ticks. */
function play(seed: number, frame: (i: number) => number, { pausedFrames = 0 } = {}) {
  const map = createMap()
  const simulation = new Simulation(map, seed)
  let played = 0
  let i = 0
  const runTo = (ticks: number) => {
    while (played < ticks * TICK - 1e-9) {
      const seconds = Math.min(frame(i++), ticks * TICK - played)
      simulation.update(seconds, hourAt)
      played += seconds
    }
    assert.equal(simulation.now, ticks * TICK)
  }
  simulation.idle(hourAt)
  runTo(120)
  simulation.ignite(12, { x: 90, z: 90 }, { x: 120, z: 90 })
  runTo(480)
  for (let n = 0; n < pausedFrames; n++) simulation.idle(hourAt)
  const dug = simulation.explode({ x: 125, z: 110 }, 15)
  if (dug) simulation.updateGround(dug)
  runTo(1500)
  const { units, entities } = map
  const burning = Array.from(entities.fields.status.subarray(0, entities.count)).filter((status) => status & STATUS.burning).length
  return {
    units: units.toSaved(),
    entities: entities.toSaved(),
    routes: [...units.entries()].map(([id]) => simulation.movement.routeOf(id)),
    burning,
  }
}

const steady = play(7, () => 1 / 60)

test('the same seed gives the same game, whatever the frame rate', () => {
  assert.ok(steady.burning > 0)
  assert.deepEqual(play(7, () => 1 / 144), steady)
  // Uneven, and with stalls.
  assert.deepEqual(play(7, (i) => [0.01, 0.1, 0.021, 0.3][i % 4]), steady)
})

test('another seed gives another game, also for units', () => {
  const { units } = play(8, () => 1 / 60)
  const moved = units.filter(({ x, z }, i) => Math.hypot(x - (steady.units[i]?.x ?? 0), z - (steady.units[i]?.z ?? 0)) > 0.01)
  assert.ok(moved.length > units.length / 2)
})

test('how long a pause takes makes no difference', () => {
  const short = play(7, () => 1 / 60, { pausedFrames: 1 })
  assert.deepEqual(play(7, () => 1 / 30, { pausedFrames: 50 }), short)
})
