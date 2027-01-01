import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Heightmap } from '../src/world/heightmap.ts'
import { raycastGround } from '../src/world/raycast.ts'

const map = new Heightmap(4, 4, (cx, cz) => !(cx === 3 && cz === 3))
map.fill((x, z) => 10 * Math.sin(x / 15) + 5 * Math.cos(z / 11))

function towards(from: { x: number; y: number; z: number }, x: number, z: number) {
  const d = { x: x - from.x, y: map.heightAt(x, z) - from.y, z: z - from.z }
  const length = Math.hypot(d.x, d.y, d.z)
  return { x: d.x / length, y: d.y / length, z: d.z / length }
}

test('a ray aimed at a point on the ground hits it', () => {
  const origin = { x: 300, y: 250, z: -40 }
  for (const [x, z] of [[20, 20], [128, 100], [64, 192], [250, 5]]) {
    const hit = raycastGround(map, origin, towards(origin, x, z))
    assert.ok(hit)
    assert.ok(Math.hypot(hit.x - x, hit.z - z) < 0.01, `${hit.x}, ${hit.z}`)
  }
})

test('rays at the sky or a missing chunk hit nothing', () => {
  const origin = { x: 224, y: 300, z: 224 }
  assert.equal(raycastGround(map, origin, { x: 0, y: 1, z: 0 }), undefined)
  assert.equal(raycastGround(map, origin, { x: 0, y: -1, z: 0 }), undefined)
})
