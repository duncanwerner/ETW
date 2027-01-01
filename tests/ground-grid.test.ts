import assert from 'node:assert/strict'
import { test } from 'node:test'
import { History } from '../src/editor/history.ts'
import { Sculptor } from '../src/editor/sculptor.ts'
import { GroundGrid } from '../src/world/ground-grid.ts'
import { Heightmap } from '../src/world/heightmap.ts'

function setup(height: (x: number, z: number) => number) {
  const map = new Heightmap(2, 2, (cx, cz) => cx === 0 || cz === 0)
  map.fill(height)
  return { map, grid: new GroundGrid(map) }
}

test('cells report slope and height range', () => {
  const { grid } = setup((x) => x - 20)
  const cell = grid.cellAt(10.5, 31)
  assert.equal(grid.slope(cell), 45)
  assert.equal(grid.lowestHeight(cell), -10)
  assert.equal(grid.highestHeight(cell), -8)
})

test('a diagonal slope counts both directions', () => {
  const { grid } = setup((x, z) => x + z)
  // atan(sqrt(2)) is 54.7 degrees, stored to the nearest half.
  assert.equal(grid.slope(grid.cellAt(64, 20)), 54.5)
})

test('a cliff is only steep in the cells that contain it', () => {
  const { grid } = setup((x) => (x <= 40 ? 0 : 50))
  assert.equal(grid.slope(grid.cellAt(39, 9)), 0)
  assert.ok(grid.slope(grid.cellAt(41, 9)) > 88)
  assert.equal(grid.slope(grid.cellAt(43, 9)), 0)
})

test('positions off the map have no cell', () => {
  const { grid } = setup(() => 0)
  assert.equal(grid.cellAt(-1, 5), -1)
  assert.equal(grid.cellAt(100, 100), -1)
  assert.equal(grid.cellAt(100, 5), 2 * 64 + 50)
})

test('updating a region gives the same result as measuring everything', () => {
  const { map, grid } = setup((x, z) => Math.sin(x / 9) * 6 + Math.cos(z / 7) * 4)
  const sculptor = new Sculptor(map, new History())
  // Odd and even centers, map corners, and a single-sample brush.
  for (const [x, z, radius] of [[33, 41, 7], [64, 64, 10], [0, 0, 5], [128, 20, 9], [50, 51, 0.5]]) {
    sculptor.beginStroke({ x, z })
    const region = sculptor.paint({ tool: 'raise', radius, strength: 1 }, { x, z }, { x, z }, 0.2)
    sculptor.endStroke()
    assert.ok(region)
    grid.update(region)
    const fresh = new GroundGrid(map)
    assert.deepEqual(grid.slopes, fresh.slopes)
    assert.deepEqual(grid.lowest, fresh.lowest)
    assert.deepEqual(grid.highest, fresh.highest)
  }
})
