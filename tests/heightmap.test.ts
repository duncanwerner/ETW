import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Heightmap, HEIGHT_STEP } from '../src/world/heightmap.ts'
import { createFlatMap, generateMap, MAP_SHAPES } from '../src/world/maps.ts'

const near = (actual: number, expected: number, tolerance = HEIGHT_STEP) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not close to ${expected}`)

test('heightAt reproduces a plane, including between samples and across chunks', () => {
  const map = new Heightmap(2, 2, () => true)
  const plane = (x: number, z: number) => 5 + 0.5 * x - 0.25 * z
  map.fill(plane)
  for (const [x, z] of [[0, 0], [10.25, 3.5], [63.9, 64.1], [64, 64], [128, 128]]) {
    near(map.heightAt(x, z), plane(x, z))
  }
})

test('heightAt follows the rendered triangles, split from (1,0) to (0,1)', () => {
  const map = new Heightmap(1, 1, () => true)
  map.fill((x, z) => (x === 1 && z === 1 ? 8 : 0))
  near(map.heightAt(0.5, 0.5), 0)
  near(map.heightAt(0.25, 0.25), 0)
  near(map.heightAt(0.75, 0.75), 4)
})

test('heightAt clamps positions outside the map', () => {
  const map = new Heightmap(1, 1, () => true)
  map.fill((x) => x)
  near(map.heightAt(-10, 5), 0)
  near(map.heightAt(500, 5), 64)
})

test('chunk bounds include the edge shared with the next chunk', () => {
  const map = new Heightmap(2, 1, () => true)
  map.fill((x) => x)
  assert.deepEqual([...map.chunkMin], [0, 64])
  assert.deepEqual([...map.chunkMax], [64, 128])
})

test('the L-shape has 768 chunks and an empty corner', () => {
  const shape = MAP_SHAPES.find(({ name }) => name.startsWith('L-shape'))
  assert.ok(shape)
  const { heightmap: map } = generateMap(shape, 1)
  let count = 0
  for (let cz = 0; cz < map.chunksZ; cz++) {
    for (let cx = 0; cx < map.chunksX; cx++) if (map.hasChunk(cx, cz)) count++
  }
  assert.equal(count, 768)
  assert.equal(map.contains(100, 100), true)
  assert.equal(map.contains(1500, 500), false)
  assert.equal(map.contains(-1, 0), false)
})

test('a seed always gives the same terrain, and another seed a different one', () => {
  const shape = { name: 'small', chunksX: 2, chunksZ: 2 }
  const { heightmap, seed } = generateMap(shape, 4294967295)
  assert.equal(seed, 4294967295)
  assert.deepEqual(generateMap(shape, 4294967295).heightmap.raw, heightmap.raw)
  assert.notDeepEqual(generateMap(shape, 4294967294).heightmap.raw, heightmap.raw)
})

test('a flat map is level at the chosen elevation', () => {
  for (const elevation of [-12.5, 0, 110]) {
    const { heightmap, seed } = createFlatMap(elevation)
    assert.equal(heightmap.width, 128)
    assert.equal(heightmap.depth, 128)
    assert.equal(seed, undefined)
    assert.deepEqual(heightmap.heightRange(), { lowest: elevation, highest: elevation })
  }
})
