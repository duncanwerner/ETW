import { forEachCell } from './cells.ts'
import type { EntityStore, NewEntity } from './entities.ts'
import { entityType } from './entity-types.ts'
import { CELL_SIZE, type GroundGrid } from './ground-grid.ts'
import { groundProblem, isMobile, unitType, type GroundProblem } from './unit-types.ts'
import type { UnitStore } from './units.ts'

/** The parts of a map that decide where there is room. */
export interface PlacementMap {
  ground: GroundGrid
  entities: EntityStore
  units: UnitStore
}

export type PlacementProblem = GroundProblem | 'off the map' | 'occupied'

/** Where a unit goes when placed at a position. Towers line up with the grid. */
export function placementPoint(typeName: string, { x, z }: { x: number; z: number }): { x: number; z: number } {
  if (isMobile(unitType(typeName))) return { x, z }
  const snap = (position: number) => Math.round(position / CELL_SIZE) * CELL_SIZE
  return { x: snap(x), z: snap(z) }
}

/** Why a unit can't be placed at a position, or undefined if it can. */
export function placementProblem(
  { ground, entities, units }: PlacementMap,
  typeName: string,
  { x, z }: { x: number; z: number },
): PlacementProblem | undefined {
  const type = unitType(typeName)
  const { footprint, operatesOn } = type
  const center = ground.cellAt(x, z)
  if (center < 0) return 'off the map'

  // Towers take up whole cells. Others only need the one they are in, since
  // they can move on.
  const cells: number[] = []
  if (isMobile(type)) cells.push(center)
  else {
    const isInside = (x: number, z: number) => x >= 0 && z >= 0 && x <= ground.cellsX * CELL_SIZE && z <= ground.cellsZ * CELL_SIZE
    if (!isInside(x - footprint, z - footprint) || !isInside(x + footprint, z + footprint)) return 'off the map'
    forEachCell(ground, x, z, footprint, (cell) => cells.push(cell))
  }
  for (const cell of cells) {
    const cellX = (cell % ground.cellsX) * CELL_SIZE
    const cellZ = Math.floor(cell / ground.cellsX) * CELL_SIZE
    if (ground.cellAt(cellX, cellZ) < 0) return 'off the map'
    const problem = groundProblem(type, ground, cell)
    if (problem) return problem
    if (!operatesOn.air && (entities.isBlocked(cell) || units.isBlocked(cell))) return 'occupied'
  }
  for (const [, other] of units.entries()) {
    const otherType = unitType(other.type)
    if (otherType.operatesOn.air !== operatesOn.air) continue
    if (Math.hypot(other.x - x, other.z - z) < footprint + otherType.footprint) {
      // Towers can stand side by side, where their cells decide.
      if (isMobile(type) || isMobile(otherType)) return 'occupied'
    }
  }
  return undefined
}

/** The same for an entity, which can be on any ground. */
export function entityPlacementProblem(
  { ground, entities, units }: PlacementMap,
  entity: NewEntity,
): PlacementProblem | undefined {
  const { type, x, z, scale = 1 } = entity
  if (ground.cellAt(x, z) < 0) return 'off the map'
  const isFree = entities.canPlace(entity) && !units.isBlockedWithin(x, z, entityType(type).footprint * scale)
  return isFree ? undefined : 'occupied'
}
