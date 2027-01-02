import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EntityStore } from '../src/world/entities.ts'
import { Heightmap } from '../src/world/heightmap.ts'
import { PathMap } from '../src/world/paths.ts'
import { BeaconStore } from '../src/world/beacons.ts'
import { zoneFrom, ZoneStore } from '../src/world/zones.ts'
import { UnitStore } from '../src/world/units.ts'
import { decodeMapFile, encodeMapFile } from '../src/world/map-file.ts'

test('a map survives export and import', async () => {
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
  entities.add({ type: 'common tree', x: 5, z: 6, scale: 1.5 })
  entities.add({ type: 'medium rock', x: 50, z: 90, integrity: 0.25 })
  const file = await encodeMapFile({ heightmap: map, entities, paths, units, beacons, zones, seed: 7, hemisphere: 'northern' })
  const { heightmap, entities: copied, paths: copiedPaths, units: copiedUnits, beacons: copiedBeacons, zones: copiedZones, seed, hemisphere } = await decodeMapFile(file)
  assert.deepEqual(copied.toSaved(), entities.toSaved())
  assert.ok(copiedPaths.isPath(25, 85))
  assert.deepEqual(copiedUnits.toSaved(), units.toSaved())
  assert.deepEqual(copiedBeacons.toSaved(), beacons.toSaved())
  assert.deepEqual(copiedZones.toSaved(), zones.toSaved())
  assert.equal(copiedZones.count, 1)
  assert.deepEqual(copiedPaths.amounts, paths.amounts)
  assert.equal(seed, 7)
  assert.equal(hemisphere, 'northern')
  assert.deepEqual(heightmap.raw, map.raw)
  assert.equal(heightmap.hasChunk(1, 0), false)
  assert.equal(heightmap.hasChunk(1, 1), true)
})

test('files exported by earlier versions still open', async () => {
  const header = { type: 'tower-defense-map', format: 1, id: '1x1', chunksX: 1, chunksZ: 1, present: '1' }
  const raw = new Uint16Array(65 * 65).fill(300 * 64)
  const { heightmap, seed } = await decodeMapFile(await gzip(JSON.stringify(header), '\n', raw))
  assert.equal(heightmap.heightAt(5, 5), 44)
  assert.equal(seed, undefined)
})

const gzip = (...parts: BlobPart[]) =>
  new Response(new Blob(parts).stream().pipeThrough(new CompressionStream('gzip'))).blob()

test('files that are not valid maps are rejected', async () => {
  const header = { type: 'tower-defense-map', format: 1, id: 'test', chunksX: 1, chunksZ: 1, present: '1' }
  await assert.rejects(decodeMapFile(new Blob(['hello'])), /not a map file/)
  await assert.rejects(decodeMapFile(await gzip('hello')), /not a map file/)
  await assert.rejects(decodeMapFile(await gzip('{"type":"other"}\n')), /unsupported/)
  await assert.rejects(decodeMapFile(await gzip(JSON.stringify({ ...header, chunksX: 1e9 }), '\n')), /unsupported/)
  await assert.rejects(decodeMapFile(await gzip(JSON.stringify(header), '\n', new Uint8Array(10))), /incomplete/)
  const heightmap = new Heightmap(1, 1, () => true)
  const whole = await encodeMapFile({ heightmap, entities: new EntityStore(heightmap), paths: new PathMap(heightmap), units: new UnitStore(heightmap), beacons: new BeaconStore(), zones: new ZoneStore() })
  await assert.rejects(decodeMapFile(whole.slice(0, whole.size - 20)), /damaged/)
})

test('damaged entities are rejected', async () => {
  const raw = new Uint16Array(65 * 65)
  const file = (type: number, x: number) => {
    const entities = { count: 1, types: ['common tree'], fields: ['x'] }
    const header = { type: 'tower-defense-map', format: 1, chunksX: 1, chunksZ: 1, present: '1', entities }
    return gzip(JSON.stringify(header), '\n', raw, new Uint16Array([type]), new Float32Array([x]))
  }
  const { entities } = await decodeMapFile(await file(0, 12))
  assert.equal(entities.count, 1)
  await assert.rejects(decodeMapFile(await file(1, 12)), /damaged entities/)
  await assert.rejects(decodeMapFile(await file(0, NaN)), /damaged entities/)
})

test('damaged units are rejected', async () => {
  const raw = new Uint16Array(65 * 65)
  const unit = { type: 'tank', team: 'red', x: 5, z: 5, heading: 0, integrity: 1, status: 0 }
  const file = (change: object) => {
    const header = { type: 'tower-defense-map', format: 1, chunksX: 1, chunksZ: 1, present: '1', units: [{ ...unit, ...change }] }
    return gzip(JSON.stringify(header), '\n', raw)
  }
  assert.equal((await decodeMapFile(await file({}))).units.count, 1)
  await assert.rejects(decodeMapFile(await file({ x: null })), /unsupported/)
  await assert.rejects(decodeMapFile(await file({ team: 3 })), /unsupported/)
})
