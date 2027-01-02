import { CELL_SIZE } from '../world/ground-grid.ts'
import { beamOf } from '../world/sensors.ts'
import { unitType } from '../world/unit-types.ts'
import type { Region } from '../world/heightmap.ts'
import type { Unit } from '../world/units.ts'
import { observerFor, sweep } from './sight.ts'
import type { SightGrid } from './sight-grid.ts'

/** Most lamps to work out in one update, when many change at once. */
const MAX_LAMPS = 10
/** Lamps make no difference when it is brighter than this. */
const BRIGHT = 0.95

/** What one lamp adds to the light, and what that was worked out for. */
interface Lit {
  x: number
  z: number
  heading: number
  revision: number
  cells: number[]
  amounts: number[]
  region: Region
}

/**
 * Lights the ground around lamps, in the grid that all units share. Whoever looks
 * at a cell only reads it, and lamps are only worked out again when they change.
 */
export class LightMap {
  /** Increases with every change. */
  revision = 0
  private readonly grid: SightGrid
  /** Of all lamps for each cell. More than the grid can hold, so that taking one away is exact. */
  private readonly sums: Uint32Array
  private readonly lamps = new Map<number, Lit>()
  private changed: Region[] = []

  constructor(grid: SightGrid) {
    this.grid = grid
    this.sums = new Uint32Array(grid.lit.length)
  }

  /** Call often, after the grid is up to date. */
  update(most = MAX_LAMPS): void {
    const { grid, lamps } = this
    const { units } = grid
    const isDark = grid.light < BRIGHT
    for (const id of lamps.keys()) {
      const unit = units.get(id)
      if (!isDark || !unit?.lamp) this.remove(id)
    }
    if (!isDark) return
    let left = most
    for (const [id, unit] of units.entries()) {
      if (!unit.lamp) continue
      const lit = lamps.get(id)
      const isCurrent =
        lit?.x === unit.x && lit.z === unit.z && lit.heading === unit.heading && lit.revision === grid.revision
      if (isCurrent) continue
      this.remove(id)
      this.add(id, unit)
      if (--left === 0) return
    }
  }

  /** Returns the cells around every lamp that changed since the last call. */
  takeChanges(): Region[] {
    const { changed } = this
    this.changed = []
    return changed
  }

  private add(id: number, unit: Readonly<Unit>): void {
    const { grid } = this
    const { lamp } = unitType(unit.type)
    if (!lamp) return
    // Light is stopped by the same things as vision.
    const beam = beamOf({ ...lamp, kind: 'vision', typeRange: 0, teamRange: 0, integrityRange: 0 }, unit.heading, 0, 0)
    const own = grid.cellAt(unit.x, unit.z)
    const cells: number[] = []
    const amounts: number[] = []
    const region = { x0: grid.cellsX, z0: grid.cellsZ, x1: -1, z1: -1 }
    sweep(grid, { ...observerFor(grid, id, unit, 0, 0), beams: [beam] }, (cell) => {
      // It isn't lit by its own lamp, which others can see anyway.
      if (cell === own) return
      const column = cell % grid.cellsX
      const row = (cell - column) / grid.cellsX
      const distance = Math.hypot((column + 0.5) * CELL_SIZE - unit.x, (row + 0.5) * CELL_SIZE - unit.z)
      cells.push(cell)
      amounts.push(Math.max(Math.round(255 * (1 - (distance / lamp.range) ** 2)), 1))
      region.x0 = Math.min(region.x0, column)
      region.z0 = Math.min(region.z0, row)
      region.x1 = Math.max(region.x1, column)
      region.z1 = Math.max(region.z1, row)
    })
    const lit = { x: unit.x, z: unit.z, heading: unit.heading, revision: grid.revision, cells, amounts, region }
    this.lamps.set(id, lit)
    this.apply(lit, 1)
  }

  private remove(id: number): void {
    const lit = this.lamps.get(id)
    if (!lit) return
    this.lamps.delete(id)
    this.apply(lit, -1)
  }

  private apply({ cells, amounts, region }: Lit, sign: 1 | -1): void {
    const { sums, grid } = this
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i]
      sums[cell] += sign * amounts[i]
      grid.lit[cell] = Math.min(sums[cell], 255)
    }
    this.revision++
    if (cells.length > 0) this.changed.push(region)
  }
}
