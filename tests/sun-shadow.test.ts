import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { Daylight } from '../src/render/daylight.ts'
import { SunShadow } from '../src/render/sun-shadow.ts'

const extent = { width: 2048, depth: 1024, lowest: -60, highest: 60 }

function setup(hour: number, x: number, z: number, distance: number, pitch: number, yaw: number) {
  const viewer = new THREE.PerspectiveCamera(50, 16 / 9, distance * 0.02, 10000)
  const target = new THREE.Vector3(x, 0, z)
  const offset = new THREE.Vector3(
    Math.sin(yaw) * Math.cos(pitch),
    Math.sin(pitch),
    Math.cos(yaw) * Math.cos(pitch),
  )
  viewer.position.copy(target).addScaledVector(offset, distance)
  viewer.lookAt(target)
  viewer.updateMatrixWorld()
  const daylight = new Daylight()
  daylight.setHour(hour)
  const shadow = new SunShadow(daylight.direct)
  shadow.update(daylight.direction, viewer, distance, extent)
  return { viewer, shadow, direction: daylight.direction, light: daylight.direct }
}

const isInside = (point: THREE.Vector3, camera: THREE.Camera) => {
  const { x, y, z } = point.clone().project(camera)
  return Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) <= 1.0001
}

test('the shadow map covers visible ground, and whatever shades it', () => {
  let checked = 0
  for (const hour of [0, 6.3, 9, 12, 14.5, 17.8, 21]) {
    for (const [distance, pitch] of [[30, 1.2], [250, 0.87], [250, 0.53], [3000, 1]]) {
      for (const yaw of [0, 0.8, 2.5]) {
        const { viewer, shadow, direction } = setup(hour, 700, 600, distance, pitch, yaw)
        for (let i = 0; i < 400; i++) {
          const ground = new THREE.Vector3((i % 20) * 107, [-60, 0, 60][i % 3], Math.floor(i / 20) * 53)
          const inReach = ground.distanceTo(viewer.position) < distance * 9
          if (!inReach || !isInside(ground, viewer)) continue
          checked++
          assert.ok(isInside(ground, shadow.camera), `ground at ${hour}:00`)
          // Follow the light up to where it leaves the space above the map.
          const caster = ground.clone().addScaledVector(direction, 40)
          const onMap = caster.x >= 0 && caster.x <= 2048 && caster.z >= 0 && caster.z <= 1024
          if (onMap && caster.y <= 80) assert.ok(isInside(caster, shadow.camera), 'caster')
        }
      }
    }
  }
  assert.ok(checked > 1000, `only ${checked}`)
})

test('light shines from the requested direction', () => {
  const { direction, light, shadow } = setup(9, 700, 600, 250, 0.87, 0)
  const actual = light.position.clone().sub(light.target.position)
  assert.ok(actual.distanceTo(direction) < 1e-6)
  const facing = shadow.camera.getWorldDirection(new THREE.Vector3())
  assert.ok(facing.add(direction).length() < 1e-6)
})

test('shadows are finer than 25cm at normal zoom, and move by whole texels', () => {
  const texel = (camera: THREE.OrthographicCamera) => (camera.right - camera.left) / 4096
  const a = setup(14.5, 700, 600, 250, 0.87, 0)
  const b = setup(14.5, 703.3, 601.7, 250, 0.87, 0)
  const size = texel(a.shadow.camera)
  assert.ok(size < 0.25, `${size}`)
  assert.equal(texel(b.shadow.camera), size)
  const right = new THREE.Vector3().setFromMatrixColumn(a.shadow.camera.matrixWorld, 0)
  const steps = b.light.position.clone().sub(a.light.position).dot(right) / size
  assert.ok(Math.abs(steps - Math.round(steps)) < 1e-3, `${steps}`)
})
