import type { EntityStore } from '../world/entities.ts'
import { entityType } from '../world/entity-types.ts'
import { CELL_SIZE, type GroundGrid } from '../world/ground-grid.ts'
import { SEA_LEVEL, type Heightmap, type Region } from '../world/heightmap.ts'
import { createRandom } from '../world/noise.ts'
import type { PathMap } from '../world/paths.ts'
import { unitType } from '../world/unit-types.ts'
import type { UnitStore } from '../world/units.ts'

/**
 * How high everything that sensors can't see through reaches, for each cell of
 * the ground grid. Kept once for all units. Call update() for cells that change.
 */
export class SightGrid {
  readonly heightmap: Heightmap
  readonly ground: GroundGrid
  readonly entities: EntityStore
  readonly units: UnitStore
  readonly paths: PathMap
  readonly cellsX: number
  readonly cellsZ: number
  /** Height of the ground or sea in the middle of each cell, or -Infinity where there is none. */
  readonly surface: Float32Array
  /** Height of the top of rocks and towers, or -Infinity. */
  readonly solid: Float32Array
  /** The same for trees, which only some sensors see through. */
  readonly trees: Float32Array
  /** For each cell, 1 if something in it stops units, otherwise 0. */
  readonly obstacles: Uint8Array
  /** For each cell, 1 if at least half of it is path, otherwise 0. */
  readonly paved: Uint8Array
  /** The light of lamps on each cell, from 0 to 255. See LightMap. */
  readonly lit: Uint8Array<ArrayBuffer>
  /** The light of the sky, as a share of daylight. */
  light = 1
  /** Makes the sensors of units turn out of step with each other, unless it is 0. */
  sweepSeed = 0
  /** Increases with every update. */
  revision = 0

  constructor({ heightmap, ground, entities, units, paths }: {
    heightmap: Heightmap
    ground: GroundGrid
    entities: EntityStore
    units: UnitStore
    paths: PathMap
  }) {
    this.heightmap = heightmap
    this.ground = ground
    this.entities = entities
    this.units = units
    this.paths = paths
    this.cellsX = entities.cellsX
    this.cellsZ = entities.cellsZ
    const count = this.cellsX * this.cellsZ
    this.surface = new Float32Array(count)
    this.solid = new Float32Array(count)
    this.trees = new Float32Array(count)
    this.obstacles = new Uint8Array(count)
    this.paved = new Uint8Array(count)
    this.lit = new Uint8Array(count)
    this.update({ x0: 0, z0: 0, x1: this.cellsX - 1, z1: this.cellsZ - 1 })
  }

  /** How far ahead the sensors of a unit are in their sweeps, in seconds. */
  sweepAhead(id: number): number {
    return this.sweepSeed && createRandom(this.sweepSeed ^ Math.imul(id, 0x9e3779b1))() * 60
  }

  /** The cell at a position in meters, or -1 if it is off the map. */
  cellAt(x: number, z: number): number {
    const column = Math.floor(x / CELL_SIZE)
    const row = Math.floor(z / CELL_SIZE)
    if (column < 0 || row < 0 || column >= this.cellsX || row >= this.cellsZ) return -1
    return row * this.cellsX + column
  }

  /** The shape of the ground in each cell, as the ground grid stores it. */
  get slopes(): Uint8Array {
    return this.ground.slopes
  }

  get lowest(): Uint16Array {
    return this.ground.lowest
  }

  get highest(): Uint16Array {
    return this.ground.highest
  }

  /** Measures again after the ground (which has to be up to date), entities, towers or paths in some cells changed. */
  update({ x0, z0, x1, z1 }: Region): void {
    this.revision++
    const { heightmap, entities, units } = this
    // Most things cover several cells.
    const tops = new Map<number, { height: number; isTree: boolean }>()
    for (let row = z0; row <= z1; row++) {
      for (let column = x0; column <= x1; column++) {
        const cell = row * this.cellsX + column
        const x = (column + 0.5) * CELL_SIZE
        const z = (row + 0.5) * CELL_SIZE
        this.surface[cell] = heightmap.contains(x, z) ? this.surfaceAt(x, z) : -Infinity
        this.solid[cell] = this.trees[cell] = -Infinity
        this.paved[cell] = this.isPaved(x, z) ? 1 : 0
        this.obstacles[cell] = entities.isBlocked(cell) || units.isBlocked(cell) ? 1 : 0
        const id = entities.occupants[cell]
        if (id !== 0) {
          let top = tops.get(id)
          if (!top) tops.set(id, (top = this.topOf(id)))
          if (top.isTree) this.trees[cell] = top.height
          else this.solid[cell] = top.height
        }
        const tower = units.get(units.towerAt(cell))
        if (tower) {
          const top = heightmap.heightAt(tower.x, tower.z) + unitType(tower.type).height
          this.solid[cell] = Math.max(this.solid[cell], top)
        }
      }
    }
  }

  /** Height of the ground or sea at a position in meters. */
  surfaceAt(x: number, z: number): number {
    return Math.max(this.heightmap.heightAt(x, z), SEA_LEVEL)
  }

  /** Takes the middle of a cell, where four squares of the path layer meet. */
  private isPaved(x: number, z: number): boolean {
    let squares = 0
    for (const dx of [-0.5, 0.5]) for (const dz of [-0.5, 0.5]) if (this.paths.isPath(x + dx, z + dz)) squares++
    return squares >= 2
  }

  private topOf(id: number): { height: number; isTree: boolean } {
    const { type, x, z, scale } = this.entities.get(id)!
    const { height, blocksSight } = entityType(type)
    const top = blocksSight === 'never' ? -Infinity : this.heightmap.heightAt(x, z) + height * scale
    return { height: top, isTree: blocksSight === 'as a tree' }
  }
}
