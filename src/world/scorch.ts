import type { Region } from './heightmap.ts'

/** Side length of the squares that burns are stored in, in meters. */
export const SCORCH_SIZE = 1

/**
 * How burnt the ground is, across a map. Unlike GroundGrid, this can't be
 * worked out from anything else: it is a record of what happened.
 */
export class ScorchMap {
  readonly columns: number
  readonly rows: number
  /** From 0 to 255 for each square, row by row along z. */
  readonly amounts: Uint8Array<ArrayBuffer>
  private changed: Region[] = []

  /** Takes the size of the map in meters. */
  constructor({ width, depth }: { width: number; depth: number }) {
    this.columns = width / SCORCH_SIZE
    this.rows = depth / SCORCH_SIZE
    this.amounts = new Uint8Array(this.columns * this.rows)
  }

  /** How burnt the ground is at a position in meters, from 0 to 1. */
  at(x: number, z: number): number {
    const column = Math.floor(x / SCORCH_SIZE)
    const row = Math.floor(z / SCORCH_SIZE)
    if (column < 0 || row < 0 || column >= this.columns || row >= this.rows) return 0
    return this.amounts[row * this.columns + column] / 255
  }

  /**
   * Burns a round patch at least this much, from 0 to 1, and less toward its
   * edge. Ground that is burnt more already stays as it is, so repeating this
   * changes nothing.
   */
  burn(x: number, z: number, radius: number, amount: number): void {
    const region: Region = {
      x0: Math.max(Math.floor((x - radius) / SCORCH_SIZE), 0),
      z0: Math.max(Math.floor((z - radius) / SCORCH_SIZE), 0),
      x1: Math.min(Math.floor((x + radius) / SCORCH_SIZE), this.columns - 1),
      z1: Math.min(Math.floor((z + radius) / SCORCH_SIZE), this.rows - 1),
    }
    let hasChanged = false
    for (let row = region.z0; row <= region.z1; row++) {
      for (let column = region.x0; column <= region.x1; column++) {
        const dx = (column + 0.5) * SCORCH_SIZE - x
        const dz = (row + 0.5) * SCORCH_SIZE - z
        // Even in the inner third, then falling to nothing at the radius.
        const inward = Math.min(Math.max((1 - Math.hypot(dx, dz) / radius) * 1.5, 0), 1)
        const burnt = Math.round(255 * amount * inward * inward * (3 - 2 * inward))
        const index = row * this.columns + column
        if (burnt <= this.amounts[index]) continue
        this.amounts[index] = burnt
        hasChanged = true
      }
    }
    if (hasChanged) this.changed.push(region)
  }

  /**
   * Returns the squares around each change since the last call. They aren't
   * combined, because fires far apart would make that most of the map.
   */
  takeChanges(): Region[] {
    const { changed } = this
    this.changed = []
    return changed
  }
}
