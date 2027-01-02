import * as THREE from 'three'
import type { Heightmap } from '../world/heightmap.ts'
import { RELATIVE_LIFT } from './ground-line.ts'

const SEGMENTS = 64
/** Height above the ground in meters, to stay clear of it. */
const LIFT = 0.25
/** Width in meters, and as a share of the distance to the camera where that is more. */
const MIN_WIDTH = 0.25
const RELATIVE_WIDTH = 0.005

/** A ring on the ground around the selected entity. */
export class SelectionRing {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  private readonly positions = new THREE.Float32BufferAttribute((SEGMENTS + 1) * 6, 3)

  constructor() {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', this.positions)
    geometry.setIndex(
      Array.from({ length: SEGMENTS }, (_, i) => i * 2).flatMap((i) => [i, i + 1, i + 2, i + 2, i + 1, i + 3]),
    )
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({ color: 0xffd34d, side: THREE.DoubleSide }),
    )
    this.mesh.frustumCulled = false
    this.mesh.visible = false
  }

  show(heightmap: Heightmap, { x, z }: { x: number; z: number }, radius: number, camera: THREE.Camera): void {
    const { position } = camera
    const distance = Math.hypot(position.x - x, position.y - heightmap.heightAt(x, z), position.z - z)
    const width = Math.max(MIN_WIDTH, distance * RELATIVE_WIDTH)
    for (let i = 0; i <= SEGMENTS; i++) {
      const angle = (i / SEGMENTS) * 2 * Math.PI
      for (const [side, reach] of [radius, radius + width].entries()) {
        const px = x + Math.cos(angle) * reach
        const pz = z + Math.sin(angle) * reach
        // On water, it floats.
        const y = Math.max(heightmap.heightAt(px, pz), 0) + LIFT + distance * RELATIVE_LIFT
        this.positions.setXYZ(i * 2 + side, px, y, pz)
      }
    }
    this.positions.needsUpdate = true
    this.mesh.visible = true
  }

  hide(): void {
    this.mesh.visible = false
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
