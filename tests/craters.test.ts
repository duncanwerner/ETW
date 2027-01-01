import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Craters } from '../src/game/craters.ts'
import { Heightmap } from '../src/world/heightmap.ts'

function setup(height: (x: number, z: number) => number = () => 20) {
  const map = new Heightmap(2, 2, () => true)
  map.fill(height)
  return { map, craters: new Craters(map) }
}

test('a crater is a bowl with a raised rim', () => {
  const { map, craters } = setup()
  const { revision } = map
  craters.dig(60, 60, 20)
  assert.equal(map.heightAt(60, 60), 18)
  const inside = map.heightAt(64, 60)
  assert.ok(inside > 18 && inside < 20)
  assert.ok(map.heightAt(68, 60) > 20.1)
  assert.equal(map.heightAt(74, 60), 20)
  assert.ok(map.revision > revision)
  assert.equal(map.chunkMin[0], 18)
})

test('on a slope, the ground keeps its slope', () => {
  const { map, craters } = setup((x) => x * 0.5)
  craters.dig(60, 60, 20)
  assert.ok(Math.abs(map.heightAt(60, 60) - 28) < 0.1)
  assert.ok(Math.abs(map.heightAt(64, 60) - map.heightAt(56, 60) - 4) < 0.1)
})

test('repeated blasts dig deeper, down to a limit', () => {
  const { map, craters } = setup()
  craters.dig(60, 60, 20)
  craters.dig(60, 60, 20)
  assert.equal(map.heightAt(60, 60), 16)
  for (let i = 0; i < 20; i++) craters.dig(60, 60, 20)
  assert.equal(map.heightAt(60, 60), 16)
  assert.ok(map.heightAt(68, 60) <= 20.7)
  // A small blast at the bottom of a large crater can't fill it in.
  craters.dig(60, 60, 5)
  assert.equal(map.heightAt(60, 60), 16)
})

test('craters are cut off at the edge of the map', () => {
  const { map, craters } = setup()
  const region = craters.dig(0, 127, 20)
  assert.deepEqual(region, { x0: 0, z0: 115, x1: 12, z1: 128 })
  assert.equal(map.heightAt(0, 127), 18)
  assert.equal(craters.dig(-50, 60, 20), undefined)
})
