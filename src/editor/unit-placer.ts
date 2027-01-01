import { placementPoint, placementProblem, type PlacementMap, type PlacementProblem } from '../world/unit-placement.ts'
import type { History } from './history.ts'
import type { Point } from './sculptor.ts'

export interface UnitSettings {
  /** Name of the unit type to place. */
  type: string
  team: string
}

const BYTES_PER_UNIT = 200
/** Shorter drags don't turn the unit, in meters. */
const MIN_TURN_DISTANCE = 1

/** Places single units. */
export class UnitPlacer {
  private readonly map: PlacementMap
  private readonly history: History
  /** The unit being placed, until the pointer is released. */
  private placing: number | undefined
  /** Kept for the next unit, so that several can face the same way. */
  private heading = 0

  constructor(map: PlacementMap, history: History) {
    this.map = map
    this.history = history
  }

  /** Why the unit can't go here, or undefined if it can. */
  problemAt({ type }: UnitSettings, at: Point): PlacementProblem | undefined {
    return placementProblem(this.map, type, placementPoint(type, at))
  }

  /** Places a unit, which can still be turned. Returns where it stands, or undefined if it can't. */
  place(settings: UnitSettings, at: Point): Point | undefined {
    if (this.problemAt(settings, at)) return undefined
    const { type, team } = settings
    const point = placementPoint(type, at)
    this.placing = this.map.units.add({ type, team, ...point, heading: this.heading })
    return point
  }

  /** Turns the unit being placed toward a position. */
  turn(toward: Point): void {
    const unit = this.placing && this.map.units.get(this.placing)
    if (!unit) return
    const dx = toward.x - unit.x
    const dz = toward.z - unit.z
    if (Math.hypot(dx, dz) < MIN_TURN_DISTANCE) return
    this.heading = Math.atan2(dx, -dz)
    this.map.units.set(this.placing!, 'heading', this.heading)
  }

  /** Finishes placing and makes it undoable. */
  finish(): void {
    const id = this.placing
    const unit = id && this.map.units.get(id)
    this.placing = undefined
    if (!id || !unit) return
    const placed = { ...unit }
    const { units } = this.map
    this.history.push({
      bytes: BYTES_PER_UNIT,
      undo: () => {
        units.remove(id)
        return undefined // No heights change.
      },
      redo: () => {
        units.restore(id, placed)
        return undefined
      },
    })
  }
}
