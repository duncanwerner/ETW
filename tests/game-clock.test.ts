import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GameClock, USUAL_DAY_MINUTES } from '../src/game/game-clock.ts'

function createClock() {
  const clock = new GameClock()
  clock.configure({ hour: 18, dayMinutes: 1 }) // 2.5 seconds per hour.
  return clock
}

test('time passes only while playing', () => {
  const clock = createClock()
  clock.advance(5)
  assert.equal(clock.hour, 18)
  clock.play()
  clock.advance(5)
  assert.equal(clock.hour, 20)
  clock.pause()
  clock.advance(5)
  assert.equal(clock.hour, 20)
  clock.play()
  clock.advance(5)
  assert.equal(clock.hour, 22)
})

test('shorter days speed up the whole game', () => {
  const clock = createClock()
  assert.equal(clock.advance(2), 0)
  clock.play()
  clock.configure({ hour: 18, dayMinutes: USUAL_DAY_MINUTES })
  assert.equal(clock.advance(2), 2)
  clock.configure({ hour: 18, dayMinutes: USUAL_DAY_MINUTES / 2 })
  assert.equal(clock.advance(2), 4)
  clock.pause()
  assert.equal(clock.advance(2), 0)
})

test('the day increases at midnight', () => {
  const clock = createClock()
  clock.play()
  assert.equal(clock.day, 1)
  clock.advance(20)
  assert.deepEqual([clock.day, clock.hour], [2, 2])
})

test('stopping returns to the starting time', () => {
  const clock = createClock()
  clock.play()
  clock.advance(20)
  clock.stop()
  assert.deepEqual([clock.state, clock.day, clock.hour], ['stopped', 1, 18])
})

test('pausing does nothing without a game', () => {
  const clock = createClock()
  clock.pause()
  assert.equal(clock.state, 'stopped')
})

test('changing the day length during a game keeps the time', () => {
  const clock = createClock()
  clock.play()
  clock.advance(5)
  clock.configure({ hour: 6, dayMinutes: 2 })
  assert.equal(clock.hour, 20)
  clock.advance(5)
  assert.equal(clock.hour, 21)
  clock.stop()
  assert.equal(clock.hour, 6)
})

test('seconds count the game time that passed, from the start of each game', () => {
  const clock = new GameClock()
  clock.configure({ hour: 12, dayMinutes: USUAL_DAY_MINUTES / 2 })
  clock.advance(5)
  assert.equal(clock.seconds, 0)
  clock.play()
  const passed = clock.advance(3) + clock.advance(4)
  assert.equal(clock.seconds, passed)
  assert.equal(passed, 14)
  clock.stop()
  assert.equal(clock.seconds, 0)
})
