import { HEIGHT_STEP, MIN_HEIGHT, type Heightmap, type Region } from './heightmap.ts'

/** Side length of a grid cell in meters. */
export const CELL_SIZE = 2

/** Stored slopes are in steps of this many degrees. */
export const SLOPE_STEP = 0.5

/** What decides whether ground can be crossed, in degrees and meters. */
export interface GroundShape {
  slope(cell: number): number
  lowestHeight(cell: number): number
  highestHeight(cell: number): number
}

/**
 * Facts about the ground in each grid cell, derived from the heightmap. It
 * holds measurements only: whether something can move or be built on a cell is
 * up to whoever asks. Call update() after the heights change.
 */
export class GroundGrid implements GroundShape {
  readonly cellsX: number
  readonly cellsZ: number
  /** Steepest slope in each cell, row by row along z, in units of SLOPE_STEP. */
  readonly slopes: Uint8Array<ArrayBuffer>
  /** Lowest and highest ground in each cell, encoded like the heightmap. */
  readonly lowest: Uint16Array<ArrayBuffer>
  readonly highest: Uint16Array<ArrayBuffer>
  private readonly heightmap: Heightmap

  constructor(heightmap: Heightmap) {
    this.heightmap = heightmap
    this.cellsX = heightmap.width / CELL_SIZE
    this.cellsZ = heightmap.depth / CELL_SIZE
    const count = this.cellsX * this.cellsZ
    this.slopes = new Uint8Array(count)
    this.lowest = new Uint16Array(count)
    this.highest = new Uint16Array(count)
    this.update({ x0: 0, z0: 0, x1: heightmap.stride - 1, z1: heightmap.rows - 1 })
  }

  /** Index of the cell at a position in meters, or -1 if it is off the map. */
  cellAt(x: number, z: number): number {
    if (!this.heightmap.contains(x, z)) return -1
    return Math.floor(z / CELL_SIZE) * this.cellsX + Math.floor(x / CELL_SIZE)
  }

  /** Steepest slope in a cell, in degrees. */
  slope(cell: number): number {
    return this.slopes[cell] * SLOPE_STEP
  }

  /** Lowest ground in a cell, in meters. */
  lowestHeight(cell: number): number {
    return this.lowest[cell] * HEIGHT_STEP + MIN_HEIGHT
  }

  /** Highest ground in a cell, in meters. */
  highestHeight(cell: number): number {
    return this.highest[cell] * HEIGHT_STEP + MIN_HEIGHT
  }

  /** Measures again after height samples changed. Returns the affected cells. */
  update(samples: Region): Region {
    const { raw, stride } = this.heightmap
    // A sample on the edge of a cell also belongs to the cell before it.
    const cells: Region = {
      x0: Math.max(Math.ceil(samples.x0 / CELL_SIZE) - 1, 0),
      z0: Math.max(Math.ceil(samples.z0 / CELL_SIZE) - 1, 0),
      x1: Math.min(Math.floor(samples.x1 / CELL_SIZE), this.cellsX - 1),
      z1: Math.min(Math.floor(samples.z1 / CELL_SIZE), this.cellsZ - 1),
    }
    for (let cz = cells.z0; cz <= cells.z1; cz++) {
      for (let cx = cells.x0; cx <= cells.x1; cx++) {
        let lowest = Infinity
        let highest = -Infinity
        let steepest = 0
        for (let z = cz * CELL_SIZE; z < (cz + 1) * CELL_SIZE; z++) {
          for (let x = cx * CELL_SIZE; x < (cx + 1) * CELL_SIZE; x++) {
            const i = z * stride + x
            const a = raw[i]
            const b = raw[i + 1]
            const c = raw[i + stride]
            const d = raw[i + stride + 1]
            lowest = Math.min(lowest, a, b, c, d)
            highest = Math.max(highest, a, b, c, d)
            // The two triangles that are drawn here, as rise squared per meter.
            steepest = Math.max(
              steepest,
              (b - a) * (b - a) + (c - a) * (c - a),
              (d - c) * (d - c) + (d - b) * (d - b),
            )
          }
        }
        const cell = cz * this.cellsX + cx
        const degrees = (Math.atan(Math.sqrt(steepest) * HEIGHT_STEP) * 180) / Math.PI
        this.slopes[cell] = Math.round(degrees / SLOPE_STEP)
        this.lowest[cell] = lowest
        this.highest[cell] = highest
      }
    }
    return cells
  }
}
