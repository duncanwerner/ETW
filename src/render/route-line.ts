import * as THREE from 'three'
import type { Heightmap } from '../world/heightmap.ts'

/** Most places along the line. */
const MAX_PLACES = 400
/** Distance between them in meters, so that the line follows the ground. */
const SPACING = 1.5
/** Height above the ground in meters, to stay clear of it. */
const LIFT = 0.3
/** Width in meters, and as a share of the distance to the camera where that is more. */
const MIN_WIDTH = 0.3
const RELATIVE_WIDTH = 0.004

/** A line on the ground along the planned route of the selected unit. */
export class RouteLine {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  private readonly positions = new THREE.Float32BufferAttribute(MAX_PLACES * 6, 3)

  constructor() {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', this.positions)
    geometry.setIndex(
      Array.from({ length: MAX_PLACES - 1 }, (_, i) => i * 2).flatMap((i) => [i, i + 1, i + 2, i + 2, i + 1, i + 3]),
    )
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        color: 0xffd34d, side: THREE.DoubleSide, transparent: true, opacity: 0.75, depthWrite: false,
      }),
    )
    this.mesh.frustumCulled = false
    this.mesh.visible = false
  }

  /** Takes the corners of the route in meters, starting at the unit. */
  show(heightmap: Heightmap, route: readonly { x: number; z: number }[], camera: THREE.Camera): void {
    let count = 0
    const add = (x: number, z: number, sideX: number, sideZ: number) => {
      if (count === MAX_PLACES) return
      // On water, it floats.
      const y = Math.max(heightmap.heightAt(x, z), 0) + LIFT
      const { position } = camera
      const distance = Math.hypot(position.x - x, position.y - y, position.z - z)
      const half = Math.max(MIN_WIDTH, distance * RELATIVE_WIDTH) / 2
      this.positions.setXYZ(count * 2, x - sideX * half, y, z - sideZ * half)
      this.positions.setXYZ(count * 2 + 1, x + sideX * half, y, z + sideZ * half)
      count++
    }
    for (let i = 1; i < route.length; i++) {
      const [a, b] = [route[i - 1], route[i]]
      const length = Math.hypot(b.x - a.x, b.z - a.z)
      if (length === 0) continue
      const [alongX, alongZ] = [(b.x - a.x) / length, (b.z - a.z) / length]
      const steps = Math.ceil(length / SPACING)
      for (let step = 0; step <= steps; step++) {
        const at = (length * step) / steps
        add(a.x + alongX * at, a.z + alongZ * at, -alongZ, alongX)
      }
    }
    this.positions.needsUpdate = true
    this.mesh.geometry.setDrawRange(0, Math.max(count - 1, 0) * 6)
    this.mesh.visible = count > 1
  }

  hide(): void {
    this.mesh.visible = false
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
