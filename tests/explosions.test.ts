import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Craters } from '../src/game/craters.ts'
import { explode } from '../src/game/explosions.ts'
import { burnStage } from '../src/world/burning.ts'
import { EntityStore } from '../src/world/entities.ts'
import { Heightmap } from '../src/world/heightmap.ts'
import { ScorchMap } from '../src/world/scorch.ts'
import { UnitStore } from '../src/world/units.ts'

const size = { width: 128, depth: 128 }
const center = { x: 60, z: 60 }

function blast(
  things: { type: string; distance: number; integrity?: number }[],
  random = () => 0.999,
  units = new UnitStore(size),
) {
  const entities = new EntityStore(size)
  const scorch = new ScorchMap(size)
  const ids = things.map(({ distance, ...entity }) => entities.add({ ...entity, x: 60 + distance, z: 60 }))
  const craters = new Craters(new Heightmap(2, 2, () => true))
  explode({ entities, units, scorch, craters }, center, 20, random)
  return { entities, scorch, things: ids.map((id) => entities.get(id)) }
}

test('damage falls with distance and ends at the radius', () => {
  const { things: [close, middle, edge, outside] } = blast([
    { type: 'common tree', distance: 1 },
    { type: 'common tree', distance: 11 },
    { type: 'common tree', distance: 18 },
    { type: 'common tree', distance: 21 },
  ])
  assert.equal(close, undefined)
  assert.ok(middle && middle.integrity < 0.8)
  assert.ok(edge && edge.integrity > middle.integrity && edge.integrity < 1)
  assert.equal(outside?.integrity, 1)
})

test('strong things survive what destroys weak or damaged ones', () => {
  const { things: [rock, tree, charred] } = blast([
    { type: 'medium rock', distance: 2 },
    { type: 'common tree', distance: 11 },
    { type: 'common tree', distance: -11, integrity: 0.1 },
  ])
  assert.ok(rock && rock.integrity > 0.5)
  assert.ok(tree)
  assert.equal(charred, undefined)
})

test('survivors can catch fire, even a little outside the blast', () => {
  const things = [
    { type: 'common tree', distance: 12 },
    { type: 'common tree', distance: 24 },
    { type: 'common tree', distance: 50 },
    { type: 'medium rock', distance: 5 },
  ]
  const stages = (random: () => number) => {
    const { entities } = blast(things, random)
    return things.map((_, slot) => burnStage(entities, slot))
  }
  assert.deepEqual(stages(() => 0.01), ['partly burned', 'partly burned', 'intact', 'intact'])
  assert.deepEqual(stages(() => 0.999), ['intact', 'intact', 'intact', 'intact'])
})

test('the ground is burnt black in the middle', () => {
  const { scorch } = blast([])
  assert.equal(scorch.at(60, 60), 1)
  assert.equal(scorch.at(75, 60), 0)
})

test('units are damaged too, except those flying high above', () => {
  const units = new UnitStore(size)
  const add = (type: string, distance: number) => units.add({ type, team: 'red', x: 60 + distance, z: 60 })
  const infantry = add('infantry', 2)
  const tower = add('tower', -4)
  const aircraft = add('aircraft', 0)
  blast([], undefined, units)
  assert.equal(units.get(infantry), undefined)
  const { integrity } = units.get(tower)!
  assert.ok(integrity > 0.4 && integrity < 0.9, `${integrity}`)
  assert.equal(units.get(aircraft)?.integrity, 1)
})
