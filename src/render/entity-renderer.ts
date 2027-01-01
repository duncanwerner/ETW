import * as THREE from 'three'
import { charredModel } from '../effects/burning-tree.ts'
import { burnStage } from '../world/burning.ts'
import type { EntityStore } from '../world/entities.ts'
import { entityType } from '../world/entity-types.ts'
import { CHUNK_SIZE, type Heightmap, type Region } from '../world/heightmap.ts'
import { restOnGround } from '../world/resting.ts'
import { loadEntityModel, type EntityModel } from './entity-models.ts'
import { setFrustum } from './frustum.ts'

/** Added to a type's name for its entities that are burned out, which look different. */
const BURNED = ' (burned)'

/** Radius of the base of things that tilt, as a share of their size. */
const BASE_RADIUS = 0.42
/** Ground this far away can tilt something, in meters. */
const TILT_REACH = 4
const UP = new THREE.Vector3(0, 1, 0)

interface Chunk {
  /** Transforms of the entities here, 16 numbers each, by type name. */
  matrices: Map<string, number[]>
  box: THREE.Box3
  dirty: boolean
  visible: boolean
  /** Out of view, but may cast shadows into it. */
  casting: boolean
}

interface Batch {
  mesh: THREE.InstancedMesh<THREE.BufferGeometry, EntityModel['material']>
  /** How many entities are in view. They come first in the mesh. */
  visible: number
  /** As above, plus those that only cast shadows. */
  total: number
}

/**
 * Draws entities in one batch per type, leaving out chunks that are off screen.
 * Leaves those that are partly burned to EffectsRenderer.
 */
export class EntityRenderer {
  readonly group = new THREE.Group()
  private readonly heightmap: Heightmap
  private readonly entities: EntityStore
  private readonly chunks: Chunk[]
  /** Loaded models by type name. Undefined while loading. */
  private readonly models = new Map<string, EntityModel | undefined>()
  private readonly batches = new Map<string, Batch>()
  private readonly viewFrustum = new THREE.Frustum()
  private readonly shadowFrustum = new THREE.Frustum()
  private needsRebuild = true
  private needsRefill = true

  constructor(heightmap: Heightmap, entities: EntityStore) {
    this.heightmap = heightmap
    this.entities = entities
    this.chunks = Array.from({ length: heightmap.chunksX * heightmap.chunksZ }, () => ({
      matrices: new Map(),
      box: new THREE.Box3(),
      dirty: true,
      visible: false,
      casting: false,
    }))
  }

  /** The model of an entity type, or undefined while it is loading. */
  modelOf = (type: string): EntityModel | undefined => this.models.get(type)

  /** Call when entities or the ground changed. Takes an area in meters. */
  invalidate({ x0, z0, x1, z1 }: Region): void {
    for (let cz = this.chunkZ(z0 - TILT_REACH); cz <= this.chunkZ(z1 + TILT_REACH); cz++) {
      for (let cx = this.chunkX(x0 - TILT_REACH); cx <= this.chunkX(x1 + TILT_REACH); cx++) {
        this.chunks[cz * this.heightmap.chunksX + cx].dirty = true
      }
    }
    this.needsRebuild = true
  }

  /** Finds the first entity that a ray hits. */
  pick(raycaster: THREE.Raycaster): { id: number; distance: number } | undefined {
    const { count, types, typeIndex } = this.entities
    const mesh = new THREE.Mesh()
    const hits: THREE.Intersection[] = []
    let nearest: { id: number; distance: number } | undefined
    for (let slot = 0; slot < count; slot++) {
      const isBurned = burnStage(this.entities, slot) === 'burned out'
      const model = this.models.get(types[typeIndex[slot]] + (isBurned ? BURNED : ''))
      if (!model) continue
      mesh.geometry = model.geometry
      mesh.material = model.material
      this.placeEntity(slot, mesh.matrixWorld)
      hits.length = 0
      mesh.raycast(raycaster, hits) // Rules out most by their size first.
      for (const { distance } of hits) {
        if (!nearest || distance < nearest.distance) nearest = { id: this.entities.idAt(slot), distance }
      }
    }
    return nearest
  }

  /** Prepares the next frame. Expects the cameras' matrices to be current. */
  update(camera: THREE.Camera, shadowCamera: THREE.Camera): void {
    if (this.needsRebuild) this.rebuild()
    setFrustum(this.viewFrustum, camera)
    setFrustum(this.shadowFrustum, shadowCamera)
    for (const chunk of this.chunks) {
      const occupied = chunk.matrices.size > 0
      const visible = occupied && this.viewFrustum.intersectsBox(chunk.box)
      const casting = occupied && !visible && this.shadowFrustum.intersectsBox(chunk.box)
      if (visible !== chunk.visible || casting !== chunk.casting) this.needsRefill = true
      chunk.visible = visible
      chunk.casting = casting
    }
    if (this.needsRefill) this.refill()
  }

  dispose(): void {
    for (const { mesh } of this.batches.values()) mesh.dispose()
  }

  private chunkX(x: number): number {
    return Math.min(Math.max(Math.floor(x / CHUNK_SIZE), 0), this.heightmap.chunksX - 1)
  }

  private chunkZ(z: number): number {
    return Math.min(Math.max(Math.floor(z / CHUNK_SIZE), 0), this.heightmap.chunksZ - 1)
  }

  /** Recalculates the transforms in chunks that changed. */
  private rebuild(): void {
    for (const chunk of this.chunks) {
      if (!chunk.dirty) continue
      chunk.matrices.clear()
      chunk.box.makeEmpty()
    }
    const { count, types, typeIndex, fields } = this.entities
    const sizes = types.map((name) => entityType(name).model.size)
    for (const name of types) this.requestModel(name)
    const position = new THREE.Vector3()
    const matrix = new THREE.Matrix4()
    for (let slot = 0; slot < count; slot++) {
      const x = fields.x[slot]
      const z = fields.z[slot]
      const chunk = this.chunks[this.chunkZ(z) * this.heightmap.chunksX + this.chunkX(x)]
      if (!chunk.dirty) continue
      const stage = burnStage(this.entities, slot)
      if (stage === 'partly burned') continue
      const scale = fields.scale[slot]
      const type = types[typeIndex[slot]] + (stage === 'burned out' ? BURNED : '')
      let matrices = chunk.matrices.get(type)
      if (!matrices) chunk.matrices.set(type, (matrices = []))
      this.placeEntity(slot, matrix).toArray(matrices, matrices.length)
      const y = matrix.elements[13]
      const reach = sizes[typeIndex[slot]] * scale
      chunk.box.expandByPoint(position.set(x - reach, y - reach, z - reach))
      chunk.box.expandByPoint(position.set(x + reach, y + reach, z + reach))
    }
    for (const chunk of this.chunks) chunk.dirty = false
    this.needsRebuild = false
    this.needsRefill = true
  }

  /** Sets a matrix to where an entity is, and how it lies or stands there. */
  private placeEntity(slot: number, matrix: THREE.Matrix4): THREE.Matrix4 {
    const { types, typeIndex, fields } = this.entities
    const { tilts, model } = entityType(types[typeIndex[slot]])
    const x = fields.x[slot]
    const z = fields.z[slot]
    const scale = fields.scale[slot]
    const turn = new THREE.Quaternion().setFromAxisAngle(UP, fields.rotation[slot])
    let y: number
    if (tilts) {
      const resting = restOnGround(this.heightmap, x, z, model.size * scale * BASE_RADIUS)
      y = resting.y
      const up = new THREE.Vector3(-resting.slopeX, 1, -resting.slopeZ).normalize()
      turn.premultiply(new THREE.Quaternion().setFromUnitVectors(UP, up))
    } else y = this.heightmap.heightAt(x, z)
    return matrix.compose(new THREE.Vector3(x, y, z), turn, new THREE.Vector3(scale, scale, scale))
  }

  private requestModel(type: string): void {
    if (this.models.has(type)) return
    this.models.set(type, undefined)
    void loadEntityModel(type).then((model) => {
      this.models.set(type, model)
      this.models.set(type + BURNED, charredModel(model))
      this.needsRefill = true
    })
  }

  /** Copies the transforms of the chunks to draw into the batches. */
  private refill(): void {
    this.needsRefill = false
    const visible = this.chunks.filter((chunk) => chunk.visible)
    const casting = this.chunks.filter((chunk) => chunk.casting)
    for (const [type, model] of this.models) {
      if (!model) continue
      const countIn = (chunks: Chunk[]) =>
        chunks.reduce((sum, { matrices }) => sum + (matrices.get(type)?.length ?? 0) / 16, 0)
      const visibleCount = countIn(visible)
      const total = visibleCount + countIn(casting)
      if (total === 0 && !this.batches.has(type)) continue
      const batch = this.batchFor(type, model, total)
      const { mesh } = batch
      batch.visible = visibleCount
      batch.total = total
      mesh.count = visibleCount
      mesh.visible = total > 0
      if (total === 0) continue
      let offset = 0
      for (const { matrices } of [...visible, ...casting]) {
        const source = matrices.get(type)
        if (!source) continue
        mesh.instanceMatrix.array.set(source, offset)
        offset += source.length
      }
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, offset)
      mesh.instanceMatrix.needsUpdate = true
    }
  }

  /** Returns the batch of a type, replaced by a larger one if it is too small. */
  private batchFor(type: string, model: EntityModel, count: number): Batch {
    const existing = this.batches.get(type)
    if (existing && existing.mesh.instanceMatrix.count >= count) return existing
    if (existing) {
      this.group.remove(existing.mesh)
      existing.mesh.dispose()
    }
    const capacity = Math.max(64, Math.ceil(count * 1.5))
    const mesh = new THREE.InstancedMesh(model.geometry, model.material, capacity)
    const batch: Batch = { mesh, visible: 0, total: 0 }
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    // Culling happens per chunk in update().
    mesh.frustumCulled = false
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.onBeforeShadow = () => (mesh.count = batch.total)
    mesh.onAfterShadow = () => (mesh.count = batch.visible)
    this.batches.set(type, batch)
    this.group.add(mesh)
    return batch
  }
}
