import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Burn, ignitionPoint, sampleSurface, type BurnPoint } from '../src/effects/burn.ts'

function createRandom() {
  let seed = 1
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647
}

test('points cover a surface in proportion to its area', () => {
  // Two triangles at different heights, the second with four times the area.
  const positions = [0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 2, 5, 0, 0, 5, 2]
  const indices = [0, 1, 2, 3, 4, 5]
  const points = sampleSurface(positions, indices, { start: 0, count: 6 }, 1000, createRandom())
  const high = points.filter(({ y }) => y > 4.999)
  assert.ok(high.length > 750 && high.length < 850, `${high.length}`)
  for (const { x, z } of high) assert.ok(x >= 0 && z >= 0 && x + z <= 2 + 1e-9)
  const second = sampleSurface(positions, indices, { start: 3, count: 3 }, 50, createRandom())
  assert.ok(second.every(({ y }) => y > 4.999))
  assert.deepEqual(sampleSurface(positions, [0, 0, 0], { start: 0, count: 3 }, 5, createRandom()), [])
})

test('trees catch fire low in the leaves, or in the wood without any', () => {
  const column = (part: BurnPoint['part'], from: number): BurnPoint[] =>
    Array.from({ length: 10 }, (_, i) => ({ x: 0, y: from + i, z: 0, part }))
  const { y } = ignitionPoint([...column('wood', 0), ...column('leaves', 20)], createRandom())
  assert.ok(y >= 20 && y < 23)
  assert.ok(ignitionPoint(column('wood', 0), createRandom()).y < 3)
})

test('fire spreads from where it started, then goes out', () => {
  const points = Array.from({ length: 11 }, (_, i): BurnPoint => ({ x: 0, y: i, z: 0, part: 'leaves' }))
  const burn = new Burn(points, createRandom())
  burn.age = -1
  assert.equal(burn.strength, 0)
  burn.age = 0.1
  assert.ok(burn.strength > 0 && burn.strength < 0.2)
  assert.equal(burn.isBurning(points[10]), false)
  burn.age = 5
  assert.equal(burn.isBurning(points[10]), true)
  assert.ok(burn.strength > 0.5)
  burn.age = 60
  assert.equal(burn.strength, 0)
  assert.equal(burn.isBurning(points[0], 100), true)
})
