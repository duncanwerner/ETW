import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EntityStore } from '../src/world/entities.ts'
import { Heightmap } from '../src/world/heightmap.ts'
import { PathMap } from '../src/world/paths.ts'
import { BeaconStore } from '../src/world/beacons.ts'
import { zoneFrom, ZoneStore } from '../src/world/zones.ts'
import { UnitStore } from '../src/world/units.ts'
import { copyMap, fromSavedMap, toSavedMap } from '../src/world/map-store.ts'

test('a saved map keeps its heights, shape and chunk bounds', () => {
  const map = new Heightmap(3, 2, (cx, cz) => cx < 1 || cz === 1)
  map.fill((x, z) => x * 0.5 - z)
  const entities = new EntityStore(map)
  const paths = new PathMap(map)
  const units = new UnitStore(map)
  const beacons = new BeaconStore()
  beacons.add({ type: 'goal', team: 'red', x: 12.5, z: 40 })
  const zones = new ZoneStore()
  zones.add(zoneFrom('red', [{ x: 5, z: 5 }, { x: 30.5, z: 8 }, { x: 12, z: 40 }]))
  units.add({ type: 'tower', team: 'red', x: 20, z: 80, heading: 1.25, integrity: 0.4 })
  units.add({ type: 'tank', team: 'blue', x: 31.3, z: 90 })
  paths.paint({ x: 10, z: 70 }, { x: 40, z: 100 }, 3, 1)
  entities.add({ type: 'medium rock', x: 5, z: 6, integrity: 0.5 })
  const saved = toSavedMap({ heightmap: map, entities, paths, units, beacons, zones, seed: 7, hemisphere: 'northern' })
  const { heightmap: copy, entities: copied, paths: copiedPaths, units: copiedUnits, beacons: copiedBeacons, zones: copiedZones, seed, hemisphere } = fromSavedMap(structuredClone(saved))
  assert.equal(hemisphere, 'northern')
  assert.equal(seed, 7)
  assert.deepEqual(copied.toSaved(), entities.toSaved())
  assert.ok(copiedPaths.isPath(25, 85))
  assert.deepEqual(copiedUnits.toSaved(), units.toSaved())
  assert.deepEqual(copiedBeacons.toSaved(), beacons.toSaved())
  assert.deepEqual(copiedZones.toSaved(), zones.toSaved())
  assert.equal(copiedZones.count, 1)
  assert.deepEqual(copiedPaths.amounts, paths.amounts)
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
  const original = { heightmap, entities, paths: new PathMap(heightmap), units: new UnitStore(heightmap), beacons: new BeaconStore(), zones: new ZoneStore(), seed: 7 }
  const unit = original.units.add({ type: 'tank', team: 'red', x: 30, z: 30 })
  const before = structuredClone(toSavedMap(original))
  const copy = copyMap(original)
  assert.deepEqual(toSavedMap(copy), before)

  copy.heightmap.fill(() => 20)
  copy.paths.paint({ x: 9, z: 9 }, { x: 9, z: 9 }, 3, 1)
  for (const [id] of copy.units.entries()) copy.units.set(id, 'integrity', 0.1)
  copy.entities.clear()
  copy.entities.add({ type: 'dead tree', x: 9, z: 9 })
  assert.deepEqual(toSavedMap(original), before)
  assert.ok(entities.has(id))
  assert.equal(original.units.get(unit)?.integrity, 1)
})

test('damaged or unknown saves are rejected', () => {
  const heightmap = new Heightmap(1, 1, () => true)
  const saved = toSavedMap({ heightmap, entities: new EntityStore(heightmap), paths: new PathMap(heightmap), units: new UnitStore(heightmap), beacons: new BeaconStore(), zones: new ZoneStore() })
  assert.throws(() => fromSavedMap({ ...saved, raw: new Uint16Array(3) }))
  assert.throws(() => fromSavedMap({ ...saved, format: 2 as 1 }))
})

test('maps saved before entities existed open without any', () => {
  const heightmap = new Heightmap(1, 1, () => true)
  const { entities: _, ...old } = toSavedMap({ heightmap, entities: new EntityStore(heightmap), paths: new PathMap(heightmap), units: new UnitStore(heightmap), beacons: new BeaconStore(), zones: new ZoneStore() })
  assert.equal(fromSavedMap(old).entities.count, 0)
})
