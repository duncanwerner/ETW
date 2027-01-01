import type { Region } from './heightmap.ts'

/** Side length of the squares that layers are stored in, in meters. */
export const SQUARE_SIZE = 1

/** An amount for every square meter of a map, for the terrain to draw. */
export class GroundLayer {
  readonly columns: number
  readonly rows: number
  /** From 0 to 255 for each square, row by row along z. */
  readonly amounts: Uint8Array<ArrayBuffer>
  private changed: Region[] = []

  /** Takes the size of the map in meters. */
  constructor({ width, depth }: { width: number; depth: number }) {
    this.columns = width / SQUARE_SIZE
    this.rows = depth / SQUARE_SIZE
    this.amounts = new Uint8Array(this.columns * this.rows)
  }

  /** The amount at a position in meters, from 0 to 1. */
  at(x: number, z: number): number {
    const column = Math.floor(x / SQUARE_SIZE)
    const row = Math.floor(z / SQUARE_SIZE)
    if (column < 0 || row < 0 || column >= this.columns || row >= this.rows) return 0
    return this.amounts[row * this.columns + column] / 255
  }

  /**
   * Returns the squares around each change since the last call. They aren't
   * combined, because changes far apart would make that most of the map.
   */
  takeChanges(): Region[] {
    const { changed } = this
    this.changed = []
    return changed
  }

  protected markChanged(region: Region): void {
    this.changed.push(region)
  }

  /** The squares within an area in meters. It is empty, with its ends swapped, off the map. */
  protected squaresIn(x0: number, z0: number, x1: number, z1: number): Region {
    return {
      x0: Math.max(Math.floor(x0 / SQUARE_SIZE), 0),
      z0: Math.max(Math.floor(z0 / SQUARE_SIZE), 0),
      x1: Math.min(Math.floor(x1 / SQUARE_SIZE), this.columns - 1),
      z1: Math.min(Math.floor(z1 / SQUARE_SIZE), this.rows - 1),
    }
  }
}
