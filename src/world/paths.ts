import { GroundLayer, SQUARE_SIZE } from './ground-layer.ts'

/** The sparsest paving there is, as a share of the stones of a full path. */
export const MIN_PATH_DENSITY = 0.3

/**
 * How densely the ground is paved: an amount of 0.5 has half of the stones of a
 * full path. Part of the map, and saved with it.
 */
export class PathMap extends GroundLayer {
  /** Increases with every change, so saving knows when to run. */
  revision = 0

  /** Whether a position in meters is on a path, however sparse. */
  isPath(x: number, z: number): boolean {
    return this.at(x, z) >= MIN_PATH_DENSITY / 2
  }

  get isEmpty(): boolean {
    return this.amounts.every((amount) => amount === 0)
  }

  /**
   * Paves the ground within a radius of a line, all in meters, whether it was
   * denser or sparser before. A density of 0 removes paths. Repeating this
   * changes nothing. Reports each square that changes, with its amount before, and
   * skips those whose center isn't allowed.
   */
  paint(
    from: { x: number; z: number },
    to: { x: number; z: number },
    radius: number,
    density: number,
    onChange?: (index: number, before: number) => void,
    isAllowed: (x: number, z: number) => boolean = () => true,
  ): void {
    const region = this.squaresIn(
      Math.min(from.x, to.x) - radius - SQUARE_SIZE,
      Math.min(from.z, to.z) - radius - SQUARE_SIZE,
      Math.max(from.x, to.x) + radius + SQUARE_SIZE,
      Math.max(from.z, to.z) + radius + SQUARE_SIZE,
    )
    const lineX = to.x - from.x
    const lineZ = to.z - from.z
    const lengthSquared = lineX * lineX + lineZ * lineZ
    let hasChanged = false
    for (let row = region.z0; row <= region.z1; row++) {
      for (let column = region.x0; column <= region.x1; column++) {
        const dx = (column + 0.5) * SQUARE_SIZE - from.x
        const dz = (row + 0.5) * SQUARE_SIZE - from.z
        const along = lengthSquared && Math.min(Math.max((dx * lineX + dz * lineZ) / lengthSquared, 0), 1)
        const distance = Math.hypot(dx - lineX * along, dz - lineZ * along)
        // About how much of the square is covered, for a smooth edge.
        const covered = Math.min(Math.max((radius - distance) / SQUARE_SIZE + 0.5, 0), 1)
        const index = row * this.columns + column
        const before = this.amounts[index]
        // Where partly covered, an amount between the two stays as it is.
        const most = Math.round(255 * Math.max(density, 1 - covered))
        const least = Math.round(255 * density * covered)
        const after = Math.max(Math.min(before, most), least)
        if (after === before) continue
        if (!isAllowed((column + 0.5) * SQUARE_SIZE, (row + 0.5) * SQUARE_SIZE)) continue
        this.amounts[index] = after
        hasChanged = true
        onChange?.(index, before)
      }
    }
    if (!hasChanged) return
    this.markChanged(region)
    this.revision++
  }

  /** Sets individual squares, as when undoing. */
  set(indices: Uint32Array, amounts: Uint8Array): void {
    if (indices.length === 0) return
    const region = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
    indices.forEach((index, i) => {
      this.amounts[index] = amounts[i]
      const column = index % this.columns
      const row = Math.floor(index / this.columns)
      region.x0 = Math.min(region.x0, column)
      region.z0 = Math.min(region.z0, row)
      region.x1 = Math.max(region.x1, column)
      region.z1 = Math.max(region.z1, row)
    })
    this.markChanged(region)
    this.revision++
  }

  /** Replaces all amounts with previously stored ones. */
  load(amounts: Uint8Array): void {
    if (amounts.length !== this.amounts.length) {
      throw new Error(`Expected ${this.amounts.length} path squares, got ${amounts.length}`)
    }
    this.amounts.set(amounts)
    this.markChanged({ x0: 0, z0: 0, x1: this.columns - 1, z1: this.rows - 1 })
    this.revision++
  }
}
