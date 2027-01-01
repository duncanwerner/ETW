import type { GroundGrid } from '../world/ground-grid.ts'
import type { PathMap } from '../world/paths.ts'
import type { History } from './history.ts'
import type { Point } from './sculptor.ts'

/** Steepest ground that can be paved, in degrees. Keeps paths off cliffs. */
export const MAX_PATH_SLOPE = 45

const BYTES_PER_SQUARE = 6

/** Paints and removes paths with a round brush. */
export class PathPainter {
  private readonly paths: PathMap
  private readonly ground: GroundGrid
  private readonly history: History
  /** The amounts that squares had before this stroke, by index. */
  private before = new Map<number, number>()

  constructor({ paths, ground }: { paths: PathMap; ground: GroundGrid }, history: History) {
    this.paths = paths
    this.ground = ground
    this.history = history
  }

  /** Takes a density from 0, which removes paths, to 1. Paths can be removed from any slope. */
  paint(radius: number, density: number, from: Point, to: Point): void {
    const remember = (index: number, before: number) => {
      if (!this.before.has(index)) this.before.set(index, before)
    }
    this.paths.paint(from, to, radius, density, remember, density > 0 ? this.canPave : undefined)
  }

  private canPave = (x: number, z: number): boolean => {
    const cell = this.ground.cellAt(x, z)
    return cell >= 0 && this.ground.slope(cell) <= MAX_PATH_SLOPE
  }

  /** Finishes the stroke and makes it undoable. */
  endStroke(): void {
    const { paths } = this
    if (this.before.size === 0) return
    const indices = Uint32Array.from(this.before.keys())
    const before = Uint8Array.from(this.before.values())
    const after = Uint8Array.from(indices, (index) => paths.amounts[index])
    this.before = new Map()
    const restore = (amounts: Uint8Array) => {
      paths.set(indices, amounts)
      return undefined // No heights change.
    }
    this.history.push({
      bytes: indices.length * BYTES_PER_SQUARE,
      undo: () => restore(before),
      redo: () => restore(after),
    })
  }
}
