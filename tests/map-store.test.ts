import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Heightmap } from '../src/world/heightmap.ts'
import { fromSavedMap, toSavedMap } from '../src/world/map-store.ts'

test('a saved map keeps its heights, shape and chunk bounds', () => {
  const map = new Heightmap(3, 2, (cx, cz) => cx < 1 || cz === 1)
  map.fill((x, z) => x * 0.5 - z)
  const { heightmap: copy, seed } = fromSavedMap(structuredClone(toSavedMap({ heightmap: map, seed: 7 })))
  assert.equal(seed, 7)
  assert.deepEqual(copy.raw, map.raw)
  assert.deepEqual(copy.chunkMin, map.chunkMin)
  assert.deepEqual(copy.chunkMax, map.chunkMax)
  for (let cz = 0; cz < 2; cz++) {
    for (let cx = 0; cx < 3; cx++) assert.equal(copy.hasChunk(cx, cz), map.hasChunk(cx, cz))
  }
})

test('damaged or unknown saves are rejected', () => {
  const saved = toSavedMap({ heightmap: new Heightmap(1, 1, () => true) })
  assert.throws(() => fromSavedMap({ ...saved, raw: new Uint16Array(3) }))
  assert.throws(() => fromSavedMap({ ...saved, format: 2 as 1 }))
})
