import { CELL_SIZE } from './ground-grid.ts'
import type { Region } from './heightmap.ts'

interface Cells {
  cellsX: number
  cellsZ: number
}

/** The cells around a circle, all in meters. At least one, even off the map. */
export function cellsAround({ cellsX, cellsZ }: Cells, x: number, z: number, radius: number): Region {
  const cell = (position: number, count: number) =>
    Math.min(Math.max(Math.floor(position / CELL_SIZE), 0), count - 1)
  return {
    x0: cell(x - radius, cellsX),
    z0: cell(z - radius, cellsZ),
    x1: cell(x + radius, cellsX),
    z1: cell(z + radius, cellsZ),
  }
}

/** Visits every cell that a circle overlaps, even slightly. */
export function forEachCell(
  cells: Cells,
  x: number,
  z: number,
  radius: number,
  visit: (cell: number) => void,
): void {
  if (radius <= 0) return
  const { x0, z0, x1, z1 } = cellsAround(cells, x, z, radius)
  // Distance along one axis from a position to the nearest part of a cell.
  const gap = (position: number, cell: number) =>
    Math.max(cell * CELL_SIZE - position, position - (cell + 1) * CELL_SIZE, 0)
  for (let cz = z0; cz <= z1; cz++) {
    for (let cx = x0; cx <= x1; cx++) {
      if (Math.hypot(gap(x, cx), gap(z, cz)) < radius) visit(cz * cells.cellsX + cx)
    }
  }
}
