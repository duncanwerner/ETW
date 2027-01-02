import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RtsCamera } from '../src/render/rts-camera.ts'
import { Heightmap } from '../src/world/heightmap.ts'

Object.assign(globalThis, { window: new EventTarget(), WheelEvent: { DOM_DELTA_LINE: 1 }, HTMLInputElement: class {} })

function setup() {
  const element = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    setPointerCapture: () => {},
  })
  const camera = new RtsCamera(element as unknown as HTMLElement)
  camera.setMap(new Heightmap(8, 8, () => true), { x: 256, z: 256, distance: 60, yaw: 0, pitch: 0.9 })
  const send = (type: string, values: object, to: EventTarget = element) =>
    to.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), values))
  const follow = (at: { x: number; z: number; heading: number }, seconds: number, isHeld = false) => {
    for (let i = 0; i < seconds * 60; i++) {
      camera.update(1 / 60)
      camera.follow(at, 1 / 60, isHeld)
    }
  }
  return { camera, send, follow }
}
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 0.05, `${actual}, not ${expected}`)

test('following glides to a place and looks along its heading', () => {
  const { camera, follow } = setup()
  camera.startFollowing()
  // East, so the camera ends up west of it.
  follow({ x: 300, z: 200, heading: Math.PI / 2 }, 0.1)
  assert.ok(camera.state.x > 256 && camera.state.x < 299)
  follow({ x: 300, z: 200, heading: Math.PI / 2 }, 5)
  near(camera.state.x, 300)
  near(camera.state.z, 200)
  assert.ok(camera.camera.position.x < 280)
  near(camera.camera.position.z, 200)
  // Past north, it turns the short way.
  follow({ x: 300, z: 200, heading: 0.1 }, 5)
  const before = camera.state.yaw
  follow({ x: 300, z: 200, heading: 2 * Math.PI - 0.1 }, 5)
  near(camera.state.yaw - before, 0.2)
})

test('zooming and turning go on while following', () => {
  const { camera, send, follow } = setup()
  const at = { x: 300, z: 200, heading: 1 }
  camera.startFollowing()
  follow(at, 5)
  send('wheel', { deltaY: -300, deltaMode: 0, ctrlKey: false, clientX: 100, clientY: 100 })
  assert.ok(camera.state.distance < 45)
  near(camera.state.x, 300)
  send('keydown', { code: 'KeyQ' }, window)
  follow(at, 0.5)
  send('keyup', { code: 'KeyQ' }, window)
  follow(at, 5)
  near(camera.state.yaw, -1 + 0.75)
  assert.equal(camera.isFollowing, true)
})

test('moving the camera ends following', () => {
  const { camera, send, follow } = setup()
  camera.startFollowing()
  follow({ x: 300, z: 200, heading: 0 }, 5)
  send('keydown', { code: 'KeyW' }, window)
  follow({ x: 300, z: 200, heading: 0 }, 0.5)
  send('keyup', { code: 'KeyW' }, window)
  assert.equal(camera.isFollowing, false)
  assert.ok(camera.state.z < 190)
})

test('the camera stays while what it follows is held', () => {
  const { camera, follow } = setup()
  camera.startFollowing()
  follow({ x: 300, z: 200, heading: 0 }, 5)
  follow({ x: 340, z: 200, heading: 0 }, 1, true)
  near(camera.state.x, 300)
  follow({ x: 340, z: 200, heading: 0 }, 5)
  near(camera.state.x, 340)
})
