import assert from 'node:assert/strict'
import { test } from 'node:test'
import { confidence, CONTACT_LASTS, LocalMap, LocalMaps, MAP_REACH } from '../src/game/local-map.ts'
import { UnitStore } from '../src/world/units.ts'

/** Records a level cell. */
function see(map: LocalMap, x: number, z: number, isObstacle: boolean, seenAt: number): void {
  map.seeGround(x, z, { obstacles: [isObstacle ? 1 : 0], slopes: [0], lowest: [0], highest: [0] }, 0, seenAt)
}

test('a map starts empty, and only reaches so far', () => {
  const map = new LocalMap(300, 300)
  assert.equal(map.groundAt(300, 300), undefined)
  see(map, 300, 300, true, 5)
  see(map, 300 + MAP_REACH - 1, 300, false, 5)
  see(map, 300 + MAP_REACH + 1, 300, true, 5)
  assert.deepEqual(map.groundAt(301, 301), { isObstacle: true, seenAt: 5 })
  assert.equal(map.groundAt(300, 303), undefined)
  assert.equal(map.groundAt(300 + MAP_REACH - 1, 300)?.isObstacle, false)
  assert.equal(map.groundAt(300 + MAP_REACH + 1, 300), undefined)
})

test('moving keeps the ground still in reach and forgets the rest', () => {
  // Starts at the corner of the world, where half of the map is outside.
  const map = new LocalMap(1, 1)
  const wasSeen: [number, number][] = [[1, 1], [41, 91], [91, 41]]
  for (const [x, z] of wasSeen) see(map, x, z, true, 1)
  map.moveTo(61, 1)
  map.moveTo(121, 1)
  const known = ([x, z]: [number, number]) => map.groundAt(x, z) !== undefined
  assert.deepEqual(wasSeen.map(known), [false, true, true])
  // Nothing old shows up in the ground that came into reach.
  let count = 0
  for (let x = 22; x < 222; x += 2) for (let z = -98; z < 100; z += 2) if (known([x, z])) count++
  assert.equal(count, 2)
  map.moveTo(1, 1)
  assert.deepEqual(wasSeen.map(known), [false, true, true])
  map.moveTo(5000, 5000)
  map.moveTo(1, 1)
  assert.deepEqual(wasSeen.map(known), [false, false, false])
})

test('older reports never replace newer ones', () => {
  const map = new LocalMap(100, 100)
  see(map, 100, 100, true, 10)
  see(map, 100, 100, false, 4)
  assert.deepEqual(map.groundAt(100, 100), { isObstacle: true, seenAt: 10 })
  map.seeUnit(7, { position: { x: 110, z: 100 } }, 10)
  map.seeUnit(7, { position: { x: 90, z: 100 }, team: 'red' }, 4)
  const contact = map.contacts.get(7)
  assert.deepEqual(contact?.position, { value: { x: 110, z: 100 }, seenAt: 10 })
  // It is the only word on the team, late as it is.
  assert.deepEqual(contact?.team, { value: 'red', seenAt: 4 })
})

test('what is known of a unit adds up, and can stay incomplete', () => {
  const map = new LocalMap(100, 100)
  map.seeUnit(7, { position: { x: 110, z: 100 }, velocity: { x: 3, z: 0 } }, 1)
  assert.equal(map.contacts.get(7)?.team, undefined)
  map.seeUnit(7, { position: { x: 113, z: 100 }, type: 'tank' }, 2)
  const { position, velocity, type, team } = map.contacts.get(7)!
  assert.deepEqual([position.seenAt, velocity?.value, type?.value, team], [2, { x: 3, z: 0 }, 'tank', undefined])
})

test('velocity follows from two sightings, unless they are too far apart', () => {
  const map = new LocalMap(100, 100)
  const velocity = () => map.contacts.get(7)?.velocity?.value
  map.seeUnit(7, { position: { x: 110, z: 100 } }, 1)
  assert.equal(velocity(), undefined)
  map.seeUnit(7, { position: { x: 112, z: 99 } }, 2)
  assert.deepEqual(velocity(), { x: 2, z: -1 })
  map.seeUnit(7, { position: { x: 130, z: 99 } }, 9)
  assert.deepEqual(map.contacts.get(7)?.velocity, { value: { x: 2, z: -1 }, seenAt: 2 }, 'nothing new')
})

test('trust falls with age, until contacts are forgotten', () => {
  assert.deepEqual([0, 5, 10, 99].map((now) => confidence(0, now, 10)), [1, 0.5, 0, 0])
  assert.equal(confidence(-Infinity, 0, 10), 0)
  const map = new LocalMap(100, 100)
  map.seeUnit(1, { position: { x: 110, z: 100 } }, 0)
  map.seeUnit(2, { position: { x: 120, z: 100 } }, 10)
  map.forgetContacts(CONTACT_LASTS - 1)
  assert.equal(map.contacts.size, 2)
  map.forgetContacts(CONTACT_LASTS)
  assert.deepEqual([...map.contacts.keys()], [2])
  map.moveTo(400, 100)
  map.forgetContacts(CONTACT_LASTS)
  assert.equal(map.contacts.size, 0)
})

test('each unit has its own map, which goes when it does', () => {
  const units = new UnitStore({ width: 512, depth: 512 })
  const add = (x: number) => units.add({ type: 'tank', team: 'red', x, z: 100 })
  const [first, second] = [add(100), add(120)]
  const maps = new LocalMaps(units)
  see(maps.of(first)!, 110, 100, true, 0)
  assert.equal(maps.of(second)!.groundAt(110, 100), undefined)
  assert.equal(maps.of(first)!.groundAt(110, 100)?.isObstacle, true)
  // It follows the unit, here by way of the editor.
  const unit = units.remove(first)!
  units.restore(first, { ...unit, x: 300 })
  maps.update(0)
  assert.deepEqual(maps.of(first)!.corner, { x: 200, z: 0 })
  assert.equal(maps.of(first)!.groundAt(110, 100), undefined)
  units.remove(first)
  maps.update(0)
  assert.equal(maps.of(first), undefined)
})

test('paths are known apart from the rest of the ground', () => {
  const map = new LocalMap(100, 100)
  see(map, 110, 100, false, 1)
  assert.equal(map.pathAt(110, 100), undefined)
  map.seePath(110, 100, true, 2)
  see(map, 110, 100, false, 9)
  assert.deepEqual(map.pathAt(110, 100), { value: true, seenAt: 2 })
  map.seePath(110, 100, false, 1)
  assert.equal(map.pathAt(110, 100)?.value, true, 'older news')
  map.moveTo(300, 100)
  map.moveTo(100, 100)
  assert.equal(map.pathAt(110, 100), undefined)
})

test('a rougher look does not replace a finer one that it agrees with, for a while', () => {
  const map = new LocalMap(100, 100)
  const judge = (low: number, high: number, at: number) =>
    map.seeUnit(7, { position: { x: 110, z: 100 }, integrity: { low, high } }, at)
  const known = () => map.contacts.get(7)?.integrity?.value
  judge(0.6, 0.7, 0)
  judge(0.5, 0.75, 1)
  assert.deepEqual(known(), { low: 0.6, high: 0.7 })
  judge(0.25, 0.5, 2)
  assert.deepEqual(known(), { low: 0.25, high: 0.5 }, 'it disagrees')
  judge(0.3, 0.4, 3)
  judge(0.25, 0.5, 20)
  assert.deepEqual(known(), { low: 0.25, high: 0.5 }, 'the finer one is old')
  judge(0.3, 0.4, 5)
  assert.deepEqual(known(), { low: 0.25, high: 0.5 }, 'late news')
})
