import { GroundLayer, SQUARE_SIZE } from './ground-layer.ts'

/**
 * How burnt the ground is, across a map. Unlike GroundGrid, this can't be
 * worked out from anything else: it is a record of what happened.
 */
export class ScorchMap extends GroundLayer {
  /**
   * Burns a round patch at least this much, from 0 to 1, and less toward its
   * edge. Ground that is burnt more already stays as it is, so repeating this
   * changes nothing.
   */
  burn(x: number, z: number, radius: number, amount: number): void {
    const region = this.squaresIn(x - radius, z - radius, x + radius, z + radius)
    let hasChanged = false
    for (let row = region.z0; row <= region.z1; row++) {
      for (let column = region.x0; column <= region.x1; column++) {
        const dx = (column + 0.5) * SQUARE_SIZE - x
        const dz = (row + 0.5) * SQUARE_SIZE - z
        // Even in the inner third, then falling to nothing at the radius.
        const inward = Math.min(Math.max((1 - Math.hypot(dx, dz) / radius) * 1.5, 0), 1)
        const burnt = Math.round(255 * amount * inward * inward * (3 - 2 * inward))
        const index = row * this.columns + column
        if (burnt <= this.amounts[index]) continue
        this.amounts[index] = burnt
        hasChanged = true
      }
    }
    if (hasChanged) this.markChanged(region)
  }
}
