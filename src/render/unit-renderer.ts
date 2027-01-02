import * as THREE from 'three'
import type { Heightmap } from '../world/heightmap.ts'
import { restOnGround } from '../world/resting.ts'
import { mediumAt, unitHeight, unitType } from '../world/unit-types.ts'
import type { Unit, UnitStore } from '../world/units.ts'
import { LAMP_COLOR } from './lamp-light.ts'
import { lyingRotation } from './lying.ts'
import { teamColor } from './team-colors.ts'
import { unitModel } from './unit-models.ts'

const LEVEL = { slopeX: 0, slopeZ: 0 }

type Pose = Pick<Unit, 'x' | 'z' | 'heading'>
export type PoseOf = (id: number, unit: Readonly<Unit>) => Pose

interface Batch {
  mesh: THREE.InstancedMesh
  /** The id of each instance. */
  ids: number[]
}

/** Draws units in one batch per type, in the colors of their teams. */
export class UnitRenderer {
  readonly group = new THREE.Group()
  private readonly heightmap: Heightmap
  private readonly units: UnitStore
  private readonly material = new THREE.MeshLambertMaterial({ vertexColors: true })
  private readonly lampGeometry = new THREE.SphereGeometry(0.35, 10, 8)
  private readonly lampMaterial = new THREE.MeshBasicMaterial({ color: LAMP_COLOR })
  /** A glowing ball for every lamp that is on. */
  private lamps: THREE.InstancedMesh | undefined
  private readonly batches = new Map<string, Batch>()
  /** The revision of the units that is drawn, or undefined when the ground changed. */
  private drawn: number | undefined

  constructor(heightmap: Heightmap, units: UnitStore) {
    this.heightmap = heightmap
    this.units = units
  }

  /** Call when the ground changed. */
  invalidate(): void {
    this.drawn = undefined
  }

  /**
   * Prepares the next frame. Takes where to draw each unit, which can be slightly
   * behind where it is. Pass isMoving if that changes without the units changing.
   */
  update(poseOf: PoseOf, isMoving: boolean): void {
    if (this.drawn === this.units.revision && !isMoving) return
    this.drawn = this.units.revision
    const byType = new Map<string, [number, Readonly<Unit>][]>()
    for (const type of this.batches.keys()) byType.set(type, [])
    for (const entry of this.units.entries()) {
      const others = byType.get(entry[1].type)
      if (others) others.push(entry)
      else byType.set(entry[1].type, [entry])
    }
    const matrix = new THREE.Matrix4()
    for (const [type, entries] of byType) {
      const batch = this.batchFor(type, entries.length)
      const { mesh } = batch
      batch.ids = entries.map(([id]) => id)
      mesh.count = entries.length
      entries.forEach(([id, unit], i) => {
        mesh.setMatrixAt(i, this.place(unit.type, poseOf(id, unit), matrix))
        mesh.setColorAt(i, teamColor(unit.team))
      })
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.boundingSphere = null // Measured again when it is next needed.
    }
    this.updateLamps(poseOf)
  }

  private updateLamps(poseOf: PoseOf): void {
    const lit = Array.from(this.units.entries())
      .filter(([, unit]) => unit.lamp && unitType(unit.type).lamp)
    if (lit.length > (this.lamps?.instanceMatrix.count ?? 0)) {
      if (this.lamps) this.group.remove(this.lamps)
      this.lamps?.dispose()
      this.lamps = new THREE.InstancedMesh(this.lampGeometry, this.lampMaterial, lit.length * 2)
      this.lamps.frustumCulled = false
      this.group.add(this.lamps)
    }
    if (!this.lamps) return
    this.lamps.count = lit.length
    this.lamps.visible = lit.length > 0 // Drawing none would still take a draw call.
    const matrix = new THREE.Matrix4()
    lit.forEach(([id, unit], i) => {
      const type = unitType(unit.type)
      // At the front, a bit below the highest point.
      const ahead = type.footprint * 0.9
      const offset = new THREE.Vector3(0, type.height * 0.7, -ahead)
      this.lamps!.setMatrixAt(i, this.place(unit.type, poseOf(id, unit), matrix).multiply(new THREE.Matrix4().setPosition(offset)))
    })
    this.lamps.instanceMatrix.needsUpdate = true
  }

  /** Finds the first unit that a ray hits. */
  pick(raycaster: THREE.Raycaster): { id: number; distance: number } | undefined {
    let nearest: { id: number; distance: number } | undefined
    for (const { mesh, ids } of this.batches.values()) {
      if (mesh.count === 0) continue
      const hits: THREE.Intersection[] = []
      mesh.raycast(raycaster, hits)
      for (const { distance, instanceId } of hits) {
        if (nearest && nearest.distance <= distance) continue
        nearest = { id: ids[instanceId!], distance }
      }
    }
    return nearest
  }

  dispose(): void {
    for (const { mesh } of this.batches.values()) mesh.dispose()
    this.material.dispose()
    this.lamps?.dispose()
    this.lampGeometry.dispose()
    this.lampMaterial.dispose()
  }

  private place(name: string, { x, z, heading }: Pose, matrix: THREE.Matrix4): THREE.Matrix4 {
    const type = unitType(name)
    const isLying = type.tilts && mediumAt(type, this.heightmap, x, z) === 'land'
    const resting = isLying ? restOnGround(this.heightmap, x, z, type.footprint) : undefined
    const y = resting?.y ?? unitHeight(type, this.heightmap, x, z)
    // Headings go clockwise, and rotations the other way.
    return matrix.compose(new THREE.Vector3(x, y, z), lyingRotation(-heading, resting ?? LEVEL), new THREE.Vector3(1, 1, 1))
  }

  private batchFor(type: string, count: number): Batch {
    const existing = this.batches.get(type)
    if (existing && existing.mesh.instanceMatrix.count >= count) return existing
    if (existing) {
      this.group.remove(existing.mesh)
      existing.mesh.dispose()
    }
    const mesh = new THREE.InstancedMesh(unitModel(type), this.material, Math.max(32, count * 2))
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.frustumCulled = false
    mesh.castShadow = mesh.receiveShadow = true
    const batch: Batch = { mesh, ids: [] }
    this.batches.set(type, batch)
    this.group.add(mesh)
    return batch
  }
}
