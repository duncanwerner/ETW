import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ScorchMap } from '../src/world/scorch.ts'

const create = () => new ScorchMap({ width: 64, depth: 128 })

test('a burn is strongest in the middle and ends at its radius', () => {
  const scorch = create()
  scorch.burn(30, 100, 6, 0.8)
  assert.ok(Math.abs(scorch.at(30, 100) - 0.8) < 0.01)
  assert.ok(scorch.at(34, 100) < 0.5 && scorch.at(34, 100) > 0)
  assert.equal(scorch.at(36.5, 100), 0)
  assert.equal(scorch.at(30, 93), 0)
})

test('burning again only ever makes ground darker', () => {
  const scorch = create()
  scorch.burn(30, 30, 6, 0.8)
  const before = scorch.amounts.slice()
  scorch.takeChanges()
  scorch.burn(30, 30, 6, 0.8)
  scorch.burn(30, 30, 6, 0.3)
  assert.deepEqual(scorch.amounts, before)
  assert.deepEqual(scorch.takeChanges(), [])
  scorch.burn(30, 30, 6, 1)
  assert.equal(scorch.at(30, 30), 1)
})

test('burns at the edge of the map are cut off there', () => {
  const scorch = create()
  scorch.burn(0, 127.5, 5, 1)
  scorch.burn(-50, 30, 5, 1)
  assert.equal(scorch.at(0.5, 127.5), 1)
  assert.equal(scorch.at(63, 126), 0)
  assert.equal(scorch.at(-1, 127), 0)
  assert.deepEqual(scorch.takeChanges(), [{ x0: 0, z0: 122, x1: 5, z1: 127 }])
})
