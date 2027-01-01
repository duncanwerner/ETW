import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groundTextures } from '../src/render/ground-textures.ts'

test('ground detail repeats without seams', () => {
  const { data, width } = groundTextures().noise.image as { data: Uint8Array; width: number }
  /** Average step between two columns, over all rows and one channel. */
  const step = (a: number, b: number, channel: number) => {
    let total = 0
    for (let y = 0; y < width; y++) {
      total += Math.abs(data[(y * width + a) * 4 + channel] - data[(y * width + b) * 4 + channel])
    }
    return total / width
  }
  for (const channel of [0, 1, 3]) {
    const inside = Math.max(...[0.2, 0.4, 0.6, 0.8].map((part) => {
      const x = Math.floor(part * width)
      return step(x, x + 1, channel)
    }))
    assert.ok(step(width - 1, 0, channel) < inside * 2)
  }
})
