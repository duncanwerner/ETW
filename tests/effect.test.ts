import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EFFECTS } from '../src/effects/effect-types.ts'
import { Effect, sampleCurve, type Emitter } from '../src/effects/effect.ts'

const origin = { x: 0, y: 0, z: 0 }
const calm = { x: 0, z: 0 }
const emitter: Emitter = { sheets: ['dot'], life: [1, 1], size: [1, 1], frames: 'random', opacity: [[0, 1]] }

function run(effect: Effect, seconds: number, wind = calm) {
  for (let i = 0; i < Math.round(seconds * 60); i++) effect.update(1 / 60, wind)
}

test('curves interpolate, and hold their ends', () => {
  const curve = [[0.2, 1], [0.6, 3], [0.6, 5], [1, 5]] as const
  assert.equal(sampleCurve(curve, 0), 1)
  assert.ok(Math.abs(sampleCurve(curve, 0.4) - 2) < 1e-9)
  assert.equal(sampleCurve(curve, 0.6), 5)
  assert.equal(sampleCurve(curve, 2), 5)
  assert.equal(sampleCurve([[0, 7]], 0.5), 7)
})

test('a rate gives a steady number of particles until stopped', () => {
  const effect = new Effect({ emitters: [{ ...emitter, rate: 30 }] }, origin)
  run(effect, 3)
  assert.ok(Math.abs(effect.particles.length - 30) <= 1, `${effect.particles.length}`)
  assert.equal(effect.finished, false)
  effect.stop()
  run(effect, 1.1)
  assert.equal(effect.finished, true)
})

test('a burst happens once, after its delay', () => {
  const effect = new Effect({ emitters: [{ ...emitter, burst: 5, delay: 0.5 }] }, origin, { scale: 1, amount: 2 })
  run(effect, 0.4)
  assert.equal(effect.particles.length, 0)
  assert.equal(effect.finished, false)
  run(effect, 0.5)
  assert.equal(effect.particles.length, 10)
  run(effect, 1)
  assert.equal(effect.finished, true)
})

test('wind carries particles, and the ground stops them', () => {
  const blown = new Effect({ emitters: [{ ...emitter, burst: 1, drag: 5 }] }, origin)
  run(blown, 0.9, { x: 4, z: 0 })
  assert.ok(blown.particles[0].x > 2 && blown.particles[0].x < 4)
  const falling = new Effect({ emitters: [{ ...emitter, burst: 1, lift: -20, height: [1, 1] }] }, origin)
  run(falling, 0.9)
  assert.equal(falling.particles[0].y, 0)
})

test('explosions and lightning end, and the others do not', () => {
  for (const [kind, styles] of Object.entries(EFFECTS)) {
    for (const [style, type] of Object.entries(styles)) {
      const effect = new Effect(type, origin)
      run(effect, 6)
      assert.equal(effect.finished, ['explosion', 'lightning'].includes(kind), `${kind} ${style}`)
    }
  }
})

test('a ring is a particle without a sheet', () => {
  const ring: Emitter = { ...emitter, sheets: [], burst: 1, ring: [[0, 0.5]] }
  const effect = new Effect({ emitters: [ring] }, origin)
  run(effect, 0.1)
  assert.equal(effect.particles.length, 1)
  assert.equal(effect.particles[0].sheet, undefined)
})

test('the ring scale changes rings only', () => {
  const ring: Emitter = { ...emitter, sheets: [], burst: 1, ring: [[0, 0.5]] }
  const type = { emitters: [ring, { ...emitter, burst: 1 }] }
  const effect = new Effect(type, origin, { scale: 2, amount: 1, ringScale: 0.5 })
  run(effect, 0.1)
  assert.deepEqual(effect.particles.map(({ size }) => size), [1, 2])
})
