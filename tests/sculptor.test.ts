import assert from 'node:assert/strict'
import { test } from 'node:test'
import { History } from '../src/editor/history.ts'
import { Sculptor, type BrushTool } from '../src/editor/sculptor.ts'
import { Heightmap } from '../src/world/heightmap.ts'

function setup(height: (x: number, z: number) => number = () => 10) {
  const map = new Heightmap(3, 3, () => true)
  map.fill(height)
  const history = new History()
  return { map, history, sculptor: new Sculptor(map, history) }
}

function stroke(sculptor: Sculptor, tool: BrushTool, x: number, z: number, options: { radius?: number; strength?: number; seconds?: number } = {}) {
  const { radius = 20, strength = 0.5, seconds = 1 } = options
  sculptor.beginStroke({ x, z })
  const frames = Math.round(seconds * 60)
  for (let i = 0; i < frames; i++) {
    sculptor.paint({ tool, radius, strength }, { x, z }, { x, z }, 1 / 60)
  }
  sculptor.endStroke()
}

const near = (actual: number, expected: number, tolerance: number) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not close to ${expected}`)

test('raise and lower move the center by strength and leave the outside alone', () => {
  const { map, sculptor } = setup()
  stroke(sculptor, 'raise', 64, 64)
  near(map.heightAt(64, 64), 30, 0.05)
  near(map.heightAt(64, 84), 10, 0)
  stroke(sculptor, 'lower', 64, 64)
  near(map.heightAt(64, 64), 10, 0.05)
})

test('very gentle strokes are not lost to rounding', () => {
  const { map, sculptor } = setup()
  // 0.4 m/s is under half a storage step per frame.
  stroke(sculptor, 'raise', 64, 64, { strength: 0.01 })
  near(map.heightAt(64, 64), 10.4, 0.02)
})

test('flatten levels the ground to the height where the stroke began', () => {
  const { map, sculptor } = setup((x) => x * 0.5)
  stroke(sculptor, 'flatten', 64, 64, { strength: 1, seconds: 2 })
  for (const x of [58, 64, 70]) near(map.heightAt(x, 64), 32, 0.02)
})

test('smooth evens out bumps without shifting the average', () => {
  const { map, sculptor } = setup((x, z) => 10 + ((x + z) % 2 ? 2 : -2))
  stroke(sculptor, 'smooth', 64, 64)
  for (const x of [60, 61, 64, 65]) near(map.heightAt(x, 64), 10, 0.1)
})

test('undo and redo restore strokes exactly, in order', () => {
  const { map, sculptor, history } = setup((x, z) => Math.sin(x / 9) * 8 + z * 0.1)
  const states = [map.raw.slice()]
  for (const tool of ['raise', 'smooth', 'flatten'] as const) {
    stroke(sculptor, tool, 70, 130)
    states.push(map.raw.slice())
  }
  for (const i of [2, 1, 0]) {
    assert.ok(history.undo())
    assert.deepEqual(map.raw, states[i])
  }
  assert.equal(history.canUndo, false)
  for (const i of [1, 2]) {
    history.redo()
    assert.deepEqual(map.raw, states[i])
  }
  stroke(sculptor, 'raise', 20, 20)
  assert.equal(history.canRedo, false)
})

test('chunk bounds follow edits, including on a shared corner', () => {
  const { map, sculptor } = setup()
  stroke(sculptor, 'raise', 64, 64, { radius: 2 })
  for (const chunk of [0, 1, 3, 4]) near(map.chunkMax[chunk], 30, 0.05)
  assert.equal(map.chunkMax[8], 10)
})

test('strokes over the corner of the map stay in range', () => {
  const { map, sculptor } = setup()
  for (const tool of ['raise', 'smooth', 'flatten'] as const) {
    stroke(sculptor, tool, 192, 192)
    stroke(sculptor, tool, -5, -5)
  }
  assert.ok(map.heightAt(192, 192) > 25)
  assert.equal(map.heightAt(96, 96), 10)
})

test('a fast drag paints a continuous line', () => {
  const { map, sculptor } = setup()
  sculptor.beginStroke({ x: 10, z: 64 })
  sculptor.paint({ tool: 'raise', radius: 5, strength: 1 }, { x: 10, z: 64 }, { x: 180, z: 64 }, 1)
  for (let x = 15; x <= 175; x++) assert.ok(map.heightAt(x, 64) > 10.5)
})

test('a ramp makes an even slope between its ends, across a cliff', () => {
  const { map, sculptor, history } = setup((x) => (x < 90 ? 10 : 30))
  const before = map.raw.slice()
  sculptor.ramp({ x: 50, z: 90 }, { x: 130, z: 90 }, 15)
  for (let x = 50; x <= 130; x += 5) near(map.heightAt(x, 90), 10 + (x - 50) / 4, 0.02)
  // Flat across the middle, untouched outside.
  near(map.heightAt(90, 94), 20, 0.02)
  for (const z of [74, 106]) assert.equal(map.heightAt(80, z), 10)
  assert.equal(map.heightAt(34, 90), 10)
  history.undo()
  assert.deepEqual(map.raw, before)
})

test('a diagonal ramp can reach over the edge of the map', () => {
  const { map, sculptor } = setup((x, z) => (x + z) / 8)
  sculptor.ramp({ x: 2, z: 2 }, { x: 190, z: 190 }, 20)
  near(map.heightAt(96, 96), 24, 0.05)
  assert.equal(sculptor.ramp({ x: 5, z: 5 }, { x: 5, z: 5 }, 20), undefined)
})
