import assert from 'node:assert/strict'
import { test } from 'node:test'
import { History } from '../src/editor/history.ts'
import { PathPainter } from '../src/editor/path-painter.ts'
import { GroundGrid } from '../src/world/ground-grid.ts'
import { Heightmap } from '../src/world/heightmap.ts'
import { PathMap } from '../src/world/paths.ts'

const at = (x: number, z: number) => ({ x, z })
function createGround(height: (x: number, z: number) => number): GroundGrid {
  const heightmap = new Heightmap(1, 2, () => true)
  heightmap.fill(height)
  return new GroundGrid(heightmap)
}

const create = () => new PathMap({ width: 64, depth: 128 })

test('a path covers a line as wide as the brush, without gaps', () => {
  const paths = create()
  paths.paint(at(10, 10), at(50, 90), 3, 1)
  for (let t = 0; t <= 1; t += 0.01) assert.ok(paths.isPath(10 + 40 * t, 10 + 80 * t))
  // 5m to the side of the middle.
  assert.equal(paths.at(30 + 5 * 0.894, 50 - 5 * 0.447), 0)
  assert.equal(paths.isPath(-1, 10), false)
})

test('painting again changes nothing, and removing clears it', () => {
  const paths = create()
  paths.paint(at(10, 10), at(40, 10), 3, 1)
  const { revision } = paths
  paths.takeChanges()
  paths.paint(at(10, 10), at(40, 10), 3, 1)
  assert.equal(paths.revision, revision)
  assert.deepEqual(paths.takeChanges(), [])
  paths.paint(at(25, 10), at(25, 10), 5, 0)
  assert.ok(!paths.isPath(25, 10) && paths.isPath(12, 10) && paths.isPath(38, 10))
  paths.paint(at(10, 10), at(40, 10), 6, 0)
  assert.ok(paths.isEmpty)
})

test('painting past the edge of the map is cut off there', () => {
  const paths = create()
  paths.paint(at(-5, 127), at(70, 127), 3, 1)
  paths.paint(at(-50, 20), at(-40, 20), 3, 1)
  assert.ok(paths.isPath(0, 127) && paths.isPath(63.9, 127))
  assert.equal(paths.takeChanges().length, 1)
})

test('strokes can be undone and redone', () => {
  const paths = create()
  const history = new History()
  const painter = new PathPainter({ paths, ground: createGround(() => 5) }, history)
  painter.endStroke()
  assert.equal(history.canUndo, false)
  painter.paint(3, 1, at(10, 10), at(20, 10))
  painter.paint(3, 1, at(20, 10), at(30, 30))
  painter.endStroke()
  const painted = paths.amounts.slice()
  painter.paint(4, 0, at(20, 0), at(20, 40))
  painter.endStroke()
  const removed = paths.amounts.slice()
  paths.takeChanges()
  history.undo()
  assert.deepEqual(paths.amounts, painted)
  assert.equal(paths.takeChanges().length, 1)
  history.undo()
  assert.ok(paths.isEmpty)
  history.redo()
  history.redo()
  assert.deepEqual(paths.amounts, removed)
})

test('painting sets the density, whether the path was denser or sparser', () => {
  const paths = create()
  const isClose = (x: number, expected: number) => assert.ok(Math.abs(paths.at(x, 10) - expected) < 0.01)
  paths.paint(at(10, 10), at(50, 10), 3, 1)
  paths.paint(at(10, 10), at(30, 10), 5, 0.4)
  isClose(20, 0.4)
  isClose(45, 1)
  assert.ok(paths.isPath(20, 10))
  const before = paths.amounts.slice()
  paths.paint(at(10, 10), at(30, 10), 5, 0.4)
  assert.deepEqual(paths.amounts, before)
  paths.paint(at(20, 10), at(20, 10), 3, 0.9)
  isClose(20, 0.9)
})

test('cliffs are skipped when painting, but paths on them can be removed', () => {
  const paths = create()
  // Level, then a cliff of 63 degrees from 20 to 30, then a slope of 35 degrees.
  const ground = createGround((x) => Math.min(Math.max(x - 20, 0), 10) * 2 + Math.max(x - 30, 0) * 0.7)
  const painter = new PathPainter({ paths, ground }, new History())
  painter.paint(3, 1, at(5, 40), at(60, 40))
  painter.endStroke()
  assert.deepEqual([10, 25, 45].map((x) => paths.isPath(x, 40)), [true, false, true])
  paths.paint(at(25, 40), at(25, 40), 3, 1)
  painter.paint(4, 0, at(25, 40), at(25, 40))
  assert.equal(paths.at(25, 40), 0)
})
