import { EntityStore, type Entity, type NewEntity } from '../world/entities.ts'
import { entityType } from '../world/entity-types.ts'
import type { GroundGrid } from '../world/ground-grid.ts'
import type { Heightmap } from '../world/heightmap.ts'
import { createNoise } from '../world/noise.ts'
import type { PathMap } from '../world/paths.ts'
import type { UnitStore } from '../world/units.ts'
import type { History } from './history.ts'
import type { Point } from './sculptor.ts'

export interface ScatterSettings {
  /** Name of the entity type to place. */
  type: string
  /** Smallest distance between entities in the same layer, in meters. */
  spacing: number
  /** Share of a full fill that each stroke places, above 0 and up to 1. */
  density: number
  /** How much sizes differ: 0.25 gives scales from 0.75 to 1.25. */
  variation: number
}

/** Roughly how many times per second the brush tries to fill its area. */
const FILL_RATE = 8
const MAX_ATTEMPTS = 2000
const BYTES_PER_ENTITY = 200
/** How far height limits wander up and down, in meters. */
const LIMIT_VARIATION = 10
const limitNoise = createNoise(1)

/** Places and erases entities with a round brush. */
export class Scatterer {
  private readonly heightmap: Heightmap
  private readonly ground: GroundGrid
  private readonly entities: EntityStore
  private readonly paths: PathMap
  private readonly units: UnitStore
  private readonly history: History
  private readonly random: () => number
  private added = new Map<number, Entity>()
  private removed = new Map<number, Entity>()
  /**
   * Entities that this stroke left out to keep its density. They take up room
   * like real ones, or holding the brush still would fill the gaps in the end.
   */
  private readonly skipped: EntityStore
  /** Entities that this stroke has passed over and not erased. */
  private spared = new Set<number>()

  constructor(
    map: {
      heightmap: Heightmap
      ground: GroundGrid
      entities: EntityStore
      paths: PathMap
      units: UnitStore
    },
    history: History,
    random: () => number = Math.random,
  ) {
    this.heightmap = map.heightmap
    this.ground = map.ground
    this.entities = map.entities
    this.paths = map.paths
    this.units = map.units
    this.history = history
    this.skipped = new EntityStore(map.heightmap)
    this.random = random
  }

  /**
   * Adds entities at random under the brush until they are evenly spaced. Below
   * full density, some of the places are left empty until the next stroke.
   */
  scatter(settings: ScatterSettings, radius: number, from: Point, to: Point, dt: number): void {
    const { spacing, density, variation, type } = settings
    const length = Math.hypot(to.x - from.x, to.z - from.z)
    const area = Math.PI * radius * radius + 2 * radius * length
    // At least one, and more while moving, so that quick strokes fill too.
    const rate = Math.max(FILL_RATE * dt, Math.min(length / radius, 1))
    const attempts = Math.min(Math.ceil((area / (spacing * spacing)) * rate), MAX_ATTEMPTS)
    for (let i = 0; i < attempts; i++) {
      const along = this.random()
      const angle = this.random() * 2 * Math.PI
      const distance = Math.sqrt(this.random()) * radius
      const entity: NewEntity = {
        type,
        x: from.x + (to.x - from.x) * along + Math.cos(angle) * distance,
        z: from.z + (to.z - from.z) * along + Math.sin(angle) * distance,
        rotation: this.random() * 2 * Math.PI,
        scale: 1 + (this.random() * 2 - 1) * variation,
      }
      if (!this.isSuitable(entity, spacing)) continue
      if (density < 1 && this.random() >= density) {
        this.skipped.add(entity)
        continue
      }
      const id = this.entities.add(entity)
      this.added.set(id, this.entities.get(id)!)
    }
  }

  /**
   * Removes a share of what is under the brush, from 0 to 1. Decides only once
   * per stroke for each entity, so going back and forth doesn't remove more.
   */
  erase(radius: number, density: number, from: Point, to: Point): void {
    const length = Math.hypot(to.x - from.x, to.z - from.z)
    const steps = Math.max(Math.ceil(length / (radius * 0.5)), 1)
    for (let i = 1; i <= steps; i++) {
      const x = from.x + ((to.x - from.x) * i) / steps
      const z = from.z + ((to.z - from.z) * i) / steps
      for (const id of this.entities.findWithin(x, z, radius)) {
        if (this.spared.has(id)) continue
        if (density < 1 && this.random() >= density) {
          this.spared.add(id)
          continue
        }
        const entity = this.entities.remove(id)
        if (entity) this.removed.set(id, entity)
      }
    }
  }

  /** Finishes the stroke and makes it undoable. */
  endStroke(): void {
    const { entities, added, removed } = this
    this.added = new Map()
    this.removed = new Map()
    this.spared.clear()
    this.skipped.clear()
    if (!added.size && !removed.size) return
    const swap = (out: Map<number, Entity>, back: Map<number, Entity>) => {
      for (const id of out.keys()) entities.remove(id)
      for (const [id, entity] of back) entities.restore(id, entity)
      return undefined
    }
    this.history.push({
      bytes: (added.size + removed.size) * BYTES_PER_ENTITY,
      undo: () => swap(added, removed),
      redo: () => swap(removed, added),
    })
  }

  private isSuitable(entity: NewEntity, spacing: number): boolean {
    const { x, z } = entity
    const cell = this.ground.cellAt(x, z)
    if (cell < 0) return false
    const { maxSlope, minHeight, maxHeight } = entityType(entity.type).scatter
    if (this.ground.slope(cell) > maxSlope) return false
    const height = this.heightmap.heightAt(x, z)
    if (height < minHeight) return false
    // Depends only on the position, so going over an area again changes nothing.
    if (height > maxHeight + LIMIT_VARIATION * limitNoise(x / 30, z / 30)) return false
    if (this.isOnPath(entity)) return false
    const { footprint } = entityType(entity.type)
    if (this.units.isBlockedWithin(x, z, footprint * (entity.scale ?? 1))) return false
    return [this.entities, this.skipped].every(
      (store) => store.canPlace(entity) && !hasNeighbor(store, entity, spacing),
    )
  }

  /** Whether any of the ground it occupies is path. */
  private isOnPath({ type, x, z, scale = 1 }: NewEntity): boolean {
    const reach = entityType(type).footprint * scale
    return [[0, 0], [reach, 0], [-reach, 0], [0, reach], [0, -reach]].some(
      ([dx, dz]) => this.paths.isPath(x + dx, z + dz),
    )
  }
}

/** Whether an entity in the same layer is centered within the given distance. */
function hasNeighbor(store: EntityStore, { type, x, z }: NewEntity, distance: number): boolean {
  const { layer } = entityType(type)
  return store.findWithin(x, z, distance).some((id) => store.entityType(id)?.layer === layer)
}
