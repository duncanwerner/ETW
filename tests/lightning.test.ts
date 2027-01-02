import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createStrands } from '../src/effects/lightning.ts'
import { createRandom } from '../src/world/noise.ts'

const from = { x: 40, y: 180, z: -20 }
const to = { x: 3, y: 12, z: 5 }

test('the main channel goes from the cloud to the target', () => {
  const [main] = createStrands(from, to, 1, createRandom(1))
  assert.deepEqual(main.points[0], from)
  assert.deepEqual(main.points.at(-1), to)
})

test('branches start on another strand and stay above the ground', () => {
  for (let seed = 0; seed < 50; seed++) {
    const strands = createStrands(from, to, 1, createRandom(seed))
    strands.forEach(({ points, isBranch }, i) => {
      if (!isBranch) return
      assert.ok(strands.slice(0, i).some((other) => other.points.includes(points[0])))
      assert.ok(points.every(({ y }) => y > to.y))
    })
  }
})
