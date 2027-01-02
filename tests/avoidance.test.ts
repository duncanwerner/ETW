import assert from 'node:assert/strict'
import { test } from 'node:test'
import { avoid, type Neighbor } from '../src/game/avoidance.ts'
import { unitType } from '../src/world/unit-types.ts'

const EAST = Math.PI / 2
const soldier = unitType('infantry')
const unit = { x: 0, z: 0, heading: EAST }
const wanted = { heading: EAST, speed: 2 }
const anywhere = () => true

function other(x: number, z: number, vx: number, vz: number, goesFirst = true): Neighbor {
  return { x, z, velocity: { x: vx, z: vz }, room: 1, goesFirst }
}

test('without anyone in the way, nothing changes', () => {
  const nothing = { turn: 0, share: 1, isUrgent: false }
  assert.deepEqual(avoid(unit, soldier, wanted, [], 0, anywhere), nothing)
  for (const neighbor of [other(-3, 0, 0, 0), other(5, 0, 2, 0), other(4, 6, 0, 1), other(60, 0, -2, 0)]) {
    assert.deepEqual(avoid(unit, soldier, wanted, [neighbor], 0, anywhere), nothing)
  }
})

test('two that meet both pass on the right', () => {
  assert.ok(avoid(unit, soldier, wanted, [other(6, 0, -2, 0)], 0, anywhere).turn > 0)
  // Seen from the other, which goes west.
  const west = { heading: -EAST, speed: 2 }
  assert.ok(avoid({ x: 6, z: 0, heading: -EAST }, soldier, west, [other(0, 0, 2, 0)], 0, anywhere).turn > 0)
})

test('units that go first only react late', () => {
  assert.ok(avoid(unit, soldier, wanted, [other(13, 0, -2, 0)], 0, anywhere).turn > 0)
  assert.equal(avoid(unit, soldier, wanted, [other(13, 0, -2, 0, false)], 0, anywhere).turn, 0)
  assert.ok(avoid(unit, soldier, wanted, [other(5, 0, -2, 0, false)], 0, anywhere).turn > 0)
})

test('where there is no room to the side, units slow down', () => {
  const { turn, share } = avoid(unit, soldier, wanted, [other(2.5, 0, 0.5, 0)], 0, () => false)
  assert.equal(turn, 0)
  assert.ok(share < 1)
})
