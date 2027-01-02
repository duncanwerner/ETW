import * as THREE from 'three'
import type { Heightmap } from '../world/heightmap.ts'

/** Most places along the line. */
const MAX_PLACES = 1200
/** Least distance between them in meters, so that the line follows the ground. Long lines have more. */
const SPACING = 1.5
/** Height above the ground in meters, to stay clear of it. */
const LIFT = 0.3
/** More for each meter to the camera, as ground that is far away is drawn less exactly. */
export const RELATIVE_LIFT = 0.002
/** Width in meters, and as a share of the distance to the camera where that is more. */
const MIN_WIDTH = 0.3
const RELATIVE_WIDTH = 0.004

/** A line that lies on the ground, such as along the planned route of a unit. */
export class GroundLine {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  private readonly positions = new THREE.Float32BufferAttribute(MAX_PLACES * 6, 3)

  constructor(color: THREE.ColorRepresentation) {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', this.positions)
    geometry.setIndex(
      Array.from({ length: MAX_PLACES - 1 }, (_, i) => i * 2).flatMap((i) => [i, i + 1, i + 2, i + 2, i + 1, i + 3]),
    )
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        color, side: THREE.DoubleSide, transparent: true, opacity: 0.75, depthWrite: false,
      }),
    )
    this.mesh.frustumCulled = false
    this.mesh.visible = false
  }

  /** Takes the corners of the line in meters. */
  show(heightmap: Heightmap, corners: readonly { x: number; z: number }[], camera: THREE.Camera): void {
    let count = 0
    const add = (x: number, z: number, sideX: number, sideZ: number) => {
      if (count === MAX_PLACES) return
      // On water, it floats.
      const y = Math.max(heightmap.heightAt(x, z), 0) + LIFT
      const { position } = camera
      const distance = Math.hypot(position.x - x, position.y - y, position.z - z)
      const lifted = y + distance * RELATIVE_LIFT
      const half = Math.max(MIN_WIDTH, distance * RELATIVE_WIDTH) / 2
      this.positions.setXYZ(count * 2, x - sideX * half, lifted, z - sideZ * half)
      this.positions.setXYZ(count * 2 + 1, x + sideX * half, lifted, z + sideZ * half)
      count++
    }
    const lengthTo = (i: number) => Math.hypot(corners[i].x - corners[i - 1].x, corners[i].z - corners[i - 1].z)
    let total = 0
    for (let i = 1; i < corners.length; i++) total += lengthTo(i)
    // Each part takes up to two more places than its length needs.
    const spacing = Math.max(SPACING, total / Math.max(MAX_PLACES - 2 * corners.length, 1))
    for (let i = 1; i < corners.length; i++) {
      const [a, b] = [corners[i - 1], corners[i]]
      const length = lengthTo(i)
      if (length === 0) continue
      const [alongX, alongZ] = [(b.x - a.x) / length, (b.z - a.z) / length]
      const steps = Math.ceil(length / spacing)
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
