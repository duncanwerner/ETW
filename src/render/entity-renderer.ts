import * as THREE from 'three'
import type { EntityStore } from '../world/entities.ts'
import { entityType } from '../world/entity-types.ts'
import { CHUNK_SIZE, type Heightmap, type Region } from '../world/heightmap.ts'
import { loadEntityModel } from './entity-models.ts'

interface Chunk {
  /** Transforms of the entities here, 16 numbers each, by type name. */
  matrices: Map<string, number[]>
  box: THREE.Box3
  dirty: boolean
  visible: boolean
}

type Batch = THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material>

/** Draws entities in one batch per type, leaving out chunks that are off screen. */
export class EntityRenderer {
  readonly group = new THREE.Group()
  private readonly heightmap: Heightmap
  private readonly entities: EntityStore
  private readonly chunks: Chunk[]
  private readonly material = new THREE.MeshLambertMaterial({ vertexColors: true })
  /** Loaded models by type name. Undefined while loading. */
  private readonly models = new Map<string, THREE.BufferGeometry | undefined>()
  private readonly batches = new Map<string, Batch>()
  private readonly frustum = new THREE.Frustum()
  private readonly viewProjection = new THREE.Matrix4()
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
    }))
  }

  /** Call when entities or the ground changed. Takes an area in meters. */
  invalidate({ x0, z0, x1, z1 }: Region): void {
    for (let cz = this.chunkZ(z0); cz <= this.chunkZ(z1); cz++) {
      for (let cx = this.chunkX(x0); cx <= this.chunkX(x1); cx++) {
        this.chunks[cz * this.heightmap.chunksX + cx].dirty = true
      }
    }
    this.needsRebuild = true
  }

  /** Prepares the next frame. Expects the camera's matrices to be current. */
  update(camera: THREE.Camera): void {
    if (this.needsRebuild) this.rebuild()
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    this.frustum.setFromProjectionMatrix(this.viewProjection)
    for (const chunk of this.chunks) {
      const visible = chunk.matrices.size > 0 && this.frustum.intersectsBox(chunk.box)
      if (visible !== chunk.visible) this.needsRefill = true
      chunk.visible = visible
    }
    if (this.needsRefill) this.refill()
  }

  dispose(): void {
    for (const batch of this.batches.values()) batch.dispose()
    this.material.dispose()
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
    for (let slot = 0; slot < count; slot++) {
      const x = fields.x[slot]
      const z = fields.z[slot]
      const chunk = this.chunks[this.chunkZ(z) * this.heightmap.chunksX + this.chunkX(x)]
      if (!chunk.dirty) continue
      const scale = fields.scale[slot]
      const y = this.heightmap.heightAt(x, z)
      const type = types[typeIndex[slot]]
      let matrices = chunk.matrices.get(type)
      if (!matrices) chunk.matrices.set(type, (matrices = []))
      const cos = Math.cos(fields.rotation[slot]) * scale
      const sin = Math.sin(fields.rotation[slot]) * scale
      matrices.push(cos, 0, -sin, 0, 0, scale, 0, 0, sin, 0, cos, 0, x, y, z, 1)
      const reach = sizes[typeIndex[slot]] * scale
      chunk.box.expandByPoint(position.set(x - reach, y, z - reach))
      chunk.box.expandByPoint(position.set(x + reach, y + reach, z + reach))
    }
    for (const chunk of this.chunks) chunk.dirty = false
    this.needsRebuild = false
    this.needsRefill = true
  }

  private requestModel(type: string): void {
    if (this.models.has(type)) return
    this.models.set(type, undefined)
    void loadEntityModel(type).then((geometry) => {
      this.models.set(type, geometry)
      this.needsRefill = true
    })
  }

  /** Copies the transforms of visible chunks into the batches. */
  private refill(): void {
    this.needsRefill = false
    for (const [type, geometry] of this.models) {
      if (!geometry) continue
      let count = 0
      for (const { visible, matrices } of this.chunks) {
        if (visible) count += (matrices.get(type)?.length ?? 0) / 16
      }
      const batch = this.batchFor(type, geometry, count)
      batch.count = count
      batch.visible = count > 0
      if (count === 0) continue
      let offset = 0
      for (const { visible, matrices } of this.chunks) {
        const source = visible && matrices.get(type)
        if (!source) continue
        batch.instanceMatrix.array.set(source, offset)
        offset += source.length
      }
      batch.instanceMatrix.clearUpdateRanges()
      batch.instanceMatrix.addUpdateRange(0, offset)
      batch.instanceMatrix.needsUpdate = true
    }
  }

  /** Returns the batch of a type, replaced by a larger one if it is too small. */
  private batchFor(type: string, geometry: THREE.BufferGeometry, count: number): Batch {
    const existing = this.batches.get(type)
    if (existing && existing.instanceMatrix.count >= count) return existing
    if (existing) {
      this.group.remove(existing)
      existing.dispose()
    }
    const capacity = Math.max(64, Math.ceil(count * 1.5))
    const batch = new THREE.InstancedMesh(geometry, this.material, capacity)
    batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    // Culling happens per chunk in update().
    batch.frustumCulled = false
    this.batches.set(type, batch)
    this.group.add(batch)
    return batch
  }
}
