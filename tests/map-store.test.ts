import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EntityStore } from '../src/world/entities.ts'
import { Heightmap } from '../src/world/heightmap.ts'
import { copyMap, fromSavedMap, toSavedMap } from '../src/world/map-store.ts'

test('a saved map keeps its heights, shape and chunk bounds', () => {
  const map = new Heightmap(3, 2, (cx, cz) => cx < 1 || cz === 1)
  map.fill((x, z) => x * 0.5 - z)
  const entities = new EntityStore(map)
  entities.add({ type: 'medium rock', x: 5, z: 6, integrity: 0.5 })
  const saved = toSavedMap({ heightmap: map, entities, seed: 7, hemisphere: 'northern' })
  const { heightmap: copy, entities: copied, seed, hemisphere } = fromSavedMap(structuredClone(saved))
  assert.equal(hemisphere, 'northern')
  assert.equal(seed, 7)
  assert.deepEqual(copied.toSaved(), entities.toSaved())
  assert.deepEqual(copy.raw, map.raw)
  assert.deepEqual(copy.chunkMin, map.chunkMin)
  assert.deepEqual(copy.chunkMax, map.chunkMax)
  for (let cz = 0; cz < 2; cz++) {
    for (let cx = 0; cx < 3; cx++) assert.equal(copy.hasChunk(cx, cz), map.hasChunk(cx, cz))
  }
})

test('changing a copy of a map leaves the original alone', () => {
  const heightmap = new Heightmap(1, 1, () => true)
  const entities = new EntityStore(heightmap)
  const id = entities.add({ type: 'medium rock', x: 5, z: 6 })
  const original = { heightmap, entities, seed: 7 }
  const before = structuredClone(toSavedMap(original))
  const copy = copyMap(original)
  assert.deepEqual(toSavedMap(copy), before)

  copy.heightmap.fill(() => 20)
  copy.entities.clear()
  copy.entities.add({ type: 'dead tree', x: 9, z: 9 })
  assert.deepEqual(toSavedMap(original), before)
  assert.ok(entities.has(id))
})

test('damaged or unknown saves are rejected', () => {
  const heightmap = new Heightmap(1, 1, () => true)
  const saved = toSavedMap({ heightmap, entities: new EntityStore(heightmap) })
  assert.throws(() => fromSavedMap({ ...saved, raw: new Uint16Array(3) }))
  assert.throws(() => fromSavedMap({ ...saved, format: 2 as 1 }))
})

test('maps saved before entities existed open without any', () => {
  const heightmap = new Heightmap(1, 1, () => true)
  const { entities: _, ...old } = toSavedMap({ heightmap, entities: new EntityStore(heightmap) })
  assert.equal(fromSavedMap(old).entities.count, 0)
})
