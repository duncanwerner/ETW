import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Heightmap } from '../src/world/heightmap.ts'
import { restOnGround } from '../src/world/resting.ts'

function rest(height: (x: number, z: number) => number) {
  const map = new Heightmap(1, 1, () => true)
  map.fill(height)
  const resting = restOnGround(map, 30, 30, 2)
  /** The most that any part of the edge is above the ground. */
  const gap = Math.max(...Array.from({ length: 16 }, (_, i) => {
    const dx = Math.cos((i * Math.PI) / 8) * 2
    const dz = Math.sin((i * Math.PI) / 8) * 2
    return resting.y + dx * resting.slopeX + dz * resting.slopeZ - map.heightAt(30 + dx, 30 + dz)
  }))
  return { ...resting, gap, ground: map.heightAt(30, 30) }
}

test('things lie level on level ground', () => {
  const { y, slopeX, slopeZ } = rest(() => 7)
  assert.equal(y, 7)
  assert.ok(Math.abs(slopeX) < 1e-9 && Math.abs(slopeZ) < 1e-9)
})

test('on an even slope they tilt with it', () => {
  const { y, slopeX, slopeZ, ground } = rest((x, z) => x * 0.5 - z * 0.25)
  assert.ok(Math.abs(slopeX - 0.5) < 0.02 && Math.abs(slopeZ + 0.25) < 0.02)
  assert.ok(Math.abs(y - ground) < 0.05)
})

test('on a hilltop or a ledge they sink until nothing hangs in the air', () => {
  for (const height of [(x: number) => -((x - 30) ** 2) * 0.2, (x: number) => Math.min(30.5 - x, 0) * 0.8]) {
    const { gap, y, ground } = rest(height)
    assert.ok(gap < 0.1, `${gap}`)
    assert.ok(y < ground)
  }
})

test('at the edge of a cliff they stay in sight', () => {
  const { y, ground, slopeX } = rest((x) => (x <= 30 ? 50 : 0))
  assert.ok(y >= ground - 1.21)
  assert.ok(slopeX < -1)
})
