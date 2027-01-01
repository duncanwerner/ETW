import type { PathMap } from '../world/paths.ts'
import type { History } from './history.ts'
import type { Point } from './sculptor.ts'

const BYTES_PER_SQUARE = 6

/** Paints and removes paths with a round brush. */
export class PathPainter {
  private readonly paths: PathMap
  private readonly history: History
  /** The amounts that squares had before this stroke, by index. */
  private before = new Map<number, number>()

  constructor(paths: PathMap, history: History) {
    this.paths = paths
    this.history = history
  }

  /** Takes a density from 0, which removes paths, to 1. */
  paint(radius: number, density: number, from: Point, to: Point): void {
    this.paths.paint(from, to, radius, density, (index, before) => {
      if (!this.before.has(index)) this.before.set(index, before)
    })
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
