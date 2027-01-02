import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TerrainLevels } from '../src/render/terrain-levels.ts'
import { Heightmap } from '../src/world/heightmap.ts'

/** Flat in the west, with a wave in the east that only fine ground can show. */
function setup() {
  const heightmap = new Heightmap(3, 1, () => true)
  heightmap.fill((x) => (x > 128 ? 10 + (x % 2) * 0.5 : 10))
  return { heightmap, levels: new TerrainLevels(heightmap) }
}
const PIXEL = 0.001

test('the error of coarse ground is the most that it is off', () => {
  const { heightmap } = setup()
  assert.equal(heightmap.coarseError(0, 0, 4), 0)
  assert.equal(heightmap.coarseError(2, 0, 1), 0)
  assert.equal(heightmap.coarseError(2, 0, 2), 0.5)
  // Slopes are drawn exactly at any spacing.
  heightmap.fill((x, z) => x / 4 + z / 8)
  assert.equal(heightmap.coarseError(1, 0, 4), 0)
})

test('ground is only as fine as can be seen', () => {
  const { levels } = setup()
  levels.choose({ x: 160, y: 50, z: 32 }, PIXEL)
  assert.deepEqual([0, 1, 2].map((cx) => levels.spacingAt(cx, 0)), [4, 4, 1])
  levels.choose({ x: 160, y: 600, z: 32 }, PIXEL)
  assert.equal(levels.spacingAt(2, 0), 4)
})

test('chunks that meet share the coarser edge', () => {
  const { levels } = setup()
  levels.choose({ x: 160, y: 50, z: 32 }, PIXEL)
  assert.deepEqual(levels.edgesOf(2, 0), [4, 1, 1, 1])
  assert.deepEqual(levels.edgesOf(1, 0), [4, 4, 4, 4])
})

test('edited ground gets finer where it has to', () => {
  const { heightmap, levels } = setup()
  const before = [0, 1].map((cx) => heightmap.coarseError(cx, 0, 4))
  assert.deepEqual(before, [0, 0])
  heightmap.fill((x, z) => (x === 31 && z === 31 ? 14 : 10))
  levels.updateGround({ x0: 31, z0: 31, x1: 31, z1: 31 })
  levels.choose({ x: 96, y: 60, z: 32 }, PIXEL)
  assert.deepEqual([0, 1].map((cx) => levels.spacingAt(cx, 0)), [1, 4])
})
