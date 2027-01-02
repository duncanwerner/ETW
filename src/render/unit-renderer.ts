import * as THREE from 'three'
import type { Heightmap } from '../world/heightmap.ts'
import { restOnGround } from '../world/resting.ts'
import { mediumAt, unitHeight, unitType } from '../world/unit-types.ts'
import type { Unit, UnitStore } from '../world/units.ts'
import { LAMP_COLOR } from './lamp-light.ts'
import { lyingRotation } from './lying.ts'
import { teamColor } from './team-colors.ts'
import { loadUnitModel, simpleUnitModel, type LampSpot, type UnitModel } from './unit-models.ts'

const LEVEL = { slopeX: 0, slopeZ: 0 }

type Pose = Pick<Unit, 'x' | 'z' | 'heading'>
export type PoseOf = (id: number, unit: Readonly<Unit>) => Pose

interface Batch {
  mesh: THREE.InstancedMesh
  /** The id of each instance. */
  ids: number[]
}

/** Draws units in one batch per type and level of detail, in the colors of their teams. */
export class UnitRenderer {
  readonly group = new THREE.Group()
  private readonly heightmap: Heightmap
  private readonly units: UnitStore
  private readonly lampGeometry = new THREE.SphereGeometry(1, 10, 8)
  private readonly lampMaterial = new THREE.MeshBasicMaterial({ color: LAMP_COLOR })
  /** A glowing ball for every lamp that is on. */
  private lamps: THREE.InstancedMesh | undefined
  /** By type. Simple ones are replaced once the real ones are loaded. */
  private readonly models = new Map<string, UnitModel>()
  /** By type, with one for each level of detail of its model. */
  private readonly batches = new Map<string, Batch[]>()
  /** Where the camera was when the levels of detail were last chosen. */
  private readonly seenFrom = new THREE.Vector3()
  private isDisposed = false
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
  update(poseOf: PoseOf, isMoving: boolean, camera: THREE.Vector3): void {
    if (this.drawn === this.units.revision && !isMoving && this.seenFrom.equals(camera)) return
    this.drawn = this.units.revision
    this.seenFrom.copy(camera)
    const byType = new Map<string, [number, Readonly<Unit>][]>()
    for (const type of this.batches.keys()) byType.set(type, [])
    for (const entry of this.units.entries()) {
      const others = byType.get(entry[1].type)
      if (others) others.push(entry)
      else byType.set(entry[1].type, [entry])
    }
    const matrix = new THREE.Matrix4()
    for (const [type, entries] of byType) {
      const { levels } = this.modelOf(type)
      const batches = this.batchesFor(type, entries.length)
      for (const batch of batches) batch.ids = []
      for (const [id, unit] of entries) {
        this.place(unit.type, poseOf(id, unit), matrix)
        const distance = Math.hypot(matrix.elements[12] - camera.x, matrix.elements[13] - camera.y, matrix.elements[14] - camera.z)
        const { mesh, ids } = batches[levels.findIndex(({ upTo }) => distance <= upTo)]
        mesh.setMatrixAt(ids.length, matrix)
        mesh.setColorAt(ids.length, teamColor(unit.team))
        ids.push(id)
      }
      for (const { mesh, ids } of batches) {
        mesh.count = ids.length
        mesh.visible = ids.length > 0 // Drawing none would still take a draw call.
        mesh.instanceMatrix.needsUpdate = true
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
        mesh.boundingSphere = null // Measured again when it is next needed.
      }
    }
    this.updateLamps(poseOf)
  }

  private updateLamps(poseOf: PoseOf): void {
    const lit = Array.from(this.units.entries())
      .filter(([, unit]) => unit.lamp && unitType(unit.type).lamp)
      .flatMap(([id, unit]) => this.lampsOf(unit.type).map((spot) => ({ id, unit, spot })))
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
    const offset = new THREE.Matrix4()
    lit.forEach(({ id, unit, spot: { x, y, z, radius } }, i) => {
      offset.makeScale(radius, radius, radius).setPosition(x, y, z)
      this.lamps!.setMatrixAt(i, this.place(unit.type, poseOf(id, unit), matrix).multiply(offset))
    })
    this.lamps.instanceMatrix.needsUpdate = true
  }

  private lampsOf(typeName: string): readonly LampSpot[] {
    const { lamps } = this.modelOf(typeName)
    if (lamps) return lamps
    const { footprint, height } = unitType(typeName)
    // At the front, a bit below the highest point.
    return [{ x: 0, y: height * 0.7, z: -footprint * 0.9, radius: 0.35 }]
  }

  /** Finds the first unit that a ray hits. */
  pick(raycaster: THREE.Raycaster): { id: number; distance: number } | undefined {
    let nearest: { id: number; distance: number } | undefined
    for (const { mesh, ids } of [...this.batches.values()].flat()) {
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
    this.isDisposed = true
    for (const type of [...this.batches.keys()]) this.removeBatches(type)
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

  private modelOf(type: string): UnitModel {
    let model = this.models.get(type)
    if (!model) {
      this.models.set(type, (model = simpleUnitModel(type)))
      void loadUnitModel(type).then((loaded) => {
        if (!loaded || this.isDisposed) return
        this.models.set(type, loaded)
        this.removeBatches(type)
        this.invalidate()
      })
    }
    return model
  }

  /** Each has room for all units of the type, as they may all be at the same distance. */
  private batchesFor(type: string, count: number): Batch[] {
    const existing = this.batches.get(type)
    if (existing && existing[0].mesh.instanceMatrix.count >= count) return existing
    this.removeBatches(type)
    const { levels, material } = this.modelOf(type)
    const batches = levels.map(({ geometry }): Batch => {
      const mesh = new THREE.InstancedMesh(geometry, material, Math.max(32, count * 2))
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.frustumCulled = false
      mesh.castShadow = mesh.receiveShadow = true
      this.group.add(mesh)
      return { mesh, ids: [] }
    })
    this.batches.set(type, batches)
    return batches
  }

  private removeBatches(type: string): void {
    for (const { mesh } of this.batches.get(type) ?? []) {
      this.group.remove(mesh)
      mesh.dispose()
    }
    this.batches.delete(type)
  }
}
