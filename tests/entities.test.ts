import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EntityStore } from '../src/world/entities.ts'

const setup = () => new EntityStore({ width: 64, depth: 64 })
const covered = (store: EntityStore, id: number) => store.occupants.filter((other) => other === id).length

test('new entities take defaults from their type and field', () => {
  const store = setup()
  const tree = store.get(store.add({ type: 'common tree', x: 5, z: 6 }))
  assert.ok(tree)
  assert.equal(tree.integrity, 1)
  assert.ok(Math.abs(tree.strength - 0.3) < 1e-6)
  assert.equal(store.get(store.add({ type: 'common tree', x: 9, z: 6, strength: 0.5 }))?.strength, 0.5)
})

test('ids stay valid as others are removed, and are not reused', () => {
  const store = setup()
  const ids = Array.from({ length: 200 }, (_, i) =>
    store.add({ type: 'common tree', x: (i % 30) * 2 + 1, z: Math.floor(i / 30) * 2 + 1 }),
  )
  for (const id of ids.slice(0, 100)) store.remove(id)
  assert.equal(store.count, 100)
  for (let i = 100; i < 200; i++) assert.equal(store.get(ids[i])?.x, (i % 30) * 2 + 1)
  assert.equal(store.get(ids[0]), undefined)
  assert.ok(!ids.includes(store.add({ type: 'common tree', x: 1, z: 1 })))
})

test('entities occupy the cells under them until removed', () => {
  const store = setup()
  const tree = store.add({ type: 'common tree', x: 11, z: 21 })
  assert.equal(store.occupants[10 * store.cellsX + 5], tree)
  assert.equal(covered(store, tree), 1)
  const rock = store.add({ type: 'medium rock 2', x: 40, z: 40, scale: 2 })
  assert.ok(covered(store, rock) >= 12)
  assert.equal(store.canPlace({ type: 'common tree', x: 41, z: 41 }), false)
  store.remove(rock)
  assert.equal(covered(store, rock), 0)
  assert.equal(store.canPlace({ type: 'common tree', x: 41, z: 41 }), true)
  assert.equal(store.canPlace({ type: 'common tree', x: -1, z: 5 }), false)
})

test('removing an entity leaves the cells of an overlapping one alone', () => {
  const store = setup()
  const first = store.add({ type: 'medium rock 2', x: 20, z: 20 })
  const second = store.add({ type: 'medium rock 2', x: 21, z: 21 })
  const before = covered(store, first)
  store.remove(second)
  assert.equal(covered(store, first), before)
})

test('changes are reported once, as the cells around them', () => {
  const store = setup()
  assert.equal(store.takeChanges(), undefined)
  store.add({ type: 'common tree', x: 11, z: 21 })
  const changed = store.takeChanges()
  assert.ok(changed && changed.x0 <= 5 && changed.x1 >= 5 && changed.z0 <= 10 && changed.z1 >= 10)
  assert.equal(store.takeChanges(), undefined)
})

test('entities of unknown types and maps without a newer field still load', () => {
  const store = setup()
  store.add({ type: 'retired', x: 5, z: 5 })
  store.add({ type: 'medium rock', x: 30, z: 5 })
  const saved = store.toSaved()
  delete saved.fields.strength
  const copy = EntityStore.fromSaved({ width: 64, depth: 64 }, saved)
  assert.deepEqual(copy.types, ['retired', 'medium rock'])
  assert.ok(Math.abs(copy.fields.strength[1] - 0.9) < 1e-6)
})

test('trees can burn and rocks cannot', () => {
  const store = setup()
  const combustible = (type: string, x: number) => store.get(store.add({ type, x, z: 5 }))?.combustible
  assert.deepEqual(['common tree', 'dead tree', 'medium rock', 'medium rock 2'].map((type, i) => combustible(type, i * 10 + 5)), [1, 1, 0, 0])
})

test('an entity occupies every cell it overlaps', () => {
  const cellsAt = (x: number, z: number) => {
    const store = setup()
    return covered(store, store.add({ type: 'common tree', x, z }))
  }
  assert.equal(cellsAt(11, 11), 1) // The middle of a cell, which it just fits.
  assert.equal(cellsAt(12, 11), 2) // On an edge.
  assert.equal(cellsAt(12, 12), 4) // On a corner.
  assert.equal(cellsAt(0, 0), 1) // On the corner of the map.
})

test('an entity can be found again in a copy, where ids differ', () => {
  const size = { width: 64, depth: 64 }
  const store = new EntityStore(size)
  const first = store.add({ type: 'common tree', x: 5.1, z: 5.2 })
  const id = store.add({ type: 'common tree', x: 20.3, z: 9.7 })
  store.remove(first)
  const copy = EntityStore.fromSaved(size, store.toSaved())
  const found = copy.findMatch(store.get(id)!)
  assert.ok(found !== undefined && found !== id)
  assert.deepEqual(copy.get(found), store.get(id))
  assert.equal(copy.findMatch({ ...store.get(id)!, type: 'dead tree' }), undefined)
})

test('grass occupies no cells and stops nothing, unlike trees', () => {
  const store = setup()
  const grass = store.add({ type: 'tall grass', x: 21, z: 21 })
  const tree = store.add({ type: 'common tree', x: 31, z: 31 })
  const cellAt = (x: number, z: number) => Math.floor(z / 2) * store.cellsX + Math.floor(x / 2)
  assert.deepEqual([grass, tree].map((id) => store.entityType(id)?.traversible), [true, false])
  assert.deepEqual([grass, tree].map((id) => covered(store, id)), [0, 1])
  assert.deepEqual([21, 31, 41].map((at) => store.isBlocked(cellAt(at, at))), [false, true, false])
  assert.equal(store.canPlace({ type: 'common tree', x: 21, z: 21 }), true)
  assert.equal(store.canPlace({ type: 'tall grass', x: 31, z: 31 }), false)
})

test('the old rock path pieces are left out when a map is opened', () => {
  const store = setup()
  store.add({ type: 'wide rock path', x: 5, z: 5 })
  store.add({ type: 'medium rock', x: 30, z: 5 })
  const copy = EntityStore.fromSaved({ width: 64, depth: 64 }, store.toSaved())
  assert.deepEqual(copy.types, ['medium rock'])
  assert.equal(copy.count, 1)
})

test('saved fields that no longer exist are ignored', () => {
  const store = setup()
  const id = store.add({ type: 'medium rock', x: 5, z: 5 })
  const saved = store.toSaved()
  saved.fields.retired = new Float32Array([1])
  const copy = EntityStore.fromSaved({ width: 64, depth: 64 }, saved)
  assert.deepEqual(copy.get(copy.idAt(0)), store.get(id))
})

test('finding entities agrees with measuring all of them, also after removals', () => {
  const store = setup()
  let seed = 3
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const ids = Array.from({ length: 400 }, () =>
    store.add({ type: 'tall grass', x: random() * 64, z: random() * 64 }),
  )
  const left = ids.filter((id, i) => i % 3 || !store.remove(id))
  for (const [x, z, radius] of [[30, 30, 5], [0, 64, 20], [-4, 10, 9], [63, 1, 0.5], [32, 32, 1000]]) {
    const expected = left.filter((id) => {
      const entity = store.get(id)!
      return Math.hypot(entity.x - x, entity.z - z) <= radius
    })
    assert.deepEqual(store.findWithin(x, z, radius).sort((a, b) => a - b), expected)
  }
  store.clear()
  assert.deepEqual(store.findWithin(32, 32, 1000), [])
})
