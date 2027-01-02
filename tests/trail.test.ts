import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Marker } from '../src/game/local-map.ts'
import { addMarker, nextMarkerRadius, Trail } from '../src/game/trail.ts'

/** Walks along straight lines between places, and tells at which of them it noticed a circle. */
function walk(trail: Trail, ...places: [number, number][]): number[] {
  const noticed: number[] = []
  for (let i = 1; i < places.length; i++) {
    const [[x0, z0], [x1, z1]] = [places[i - 1], places[i]]
    const steps = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.25)
    for (let step = 0; step <= steps; step++) {
      const t = step / steps
      if (trail.add(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t)) noticed.push(i)
    }
  }
  return noticed
}

test('coming to the same place the same way is a circle', () => {
  const round = walk(new Trail(), [0, 0], [40, 0], [40, 40], [0, 40], [0, 0], [40, 0])
  assert.equal(round[0], 5)
  const backAndForth = walk(new Trail(), [0, 0], [60, 0], [0, 0], [60, 0])
  assert.equal(backAndForth[0], 3)
})

test('coming back, trying another way and crossing are not circles', () => {
  assert.deepEqual(walk(new Trail(), [0, 0], [60, 0], [0, 0]), [])
  assert.deepEqual(walk(new Trail(), [0, 0], [60, 0], [30, 0], [30, 60]), [])
  assert.deepEqual(walk(new Trail(), [0, 0], [60, 0], [60, 40], [30, 40], [30, -40]), [])
  assert.deepEqual(walk(new Trail(), [0, 0], [8, 0], [0, 0], [8, 0]), [], 'it was never far away')
})

test('visits are counted, also after starting over', () => {
  const trail = new Trail()
  walk(trail, [8, 8], [200, 8], [8, 8])
  trail.restart()
  walk(trail, [8, 8], [200, 8])
  assert.equal(trail.visitsTo(100, 8), 3)
  assert.equal(trail.visitsTo(100, 20), 3, 'next to it')
  assert.equal(trail.visitsTo(100, 60), 0)
})

test('markers grow where others did not help, and the oldest goes when there are many', () => {
  const markers: Marker[] = []
  const mark = (x: number) => addMarker(markers, { x, z: 0, radius: nextMarkerRadius(markers, x, 0) })
  for (const x of [0, 10, 200]) mark(x)
  assert.deepEqual(markers.map(({ radius }) => radius), [5, 10, 5])
  for (let i = 0; i < 20; i++) mark(1000 + i * 100)
  assert.ok(markers.length <= 12)
  assert.ok(markers[0].x >= 1000)
})
