import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Heightmap } from '../src/world/heightmap.ts'
import { decodeMapFile, encodeMapFile } from '../src/world/map-file.ts'

test('a map survives export and import', async () => {
  const map = new Heightmap(3, 2, (cx, cz) => cx < 1 || cz === 1)
  map.fill((x, z) => x * 0.5 - z)
  const { heightmap, seed } = await decodeMapFile(await encodeMapFile({ heightmap: map, seed: 7 }))
  assert.equal(seed, 7)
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
  await assert.rejects(decodeMapFile(await gzip(JSON.stringify(header), '\n', new Uint8Array(10))), /height samples/)
  const whole = await encodeMapFile({ heightmap: new Heightmap(1, 1, () => true) })
  await assert.rejects(decodeMapFile(whole.slice(0, whole.size - 20)), /damaged/)
})
