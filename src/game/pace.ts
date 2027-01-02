import type { Medium, UnitType } from '../world/unit-types.ts'

/** How much faster units are on a path. */
export const PATH_BOOST = 1.25
/** Share of its speed that a unit loses on the steepest slope that it can climb. */
const CLIMBING_LOSS = 0.7

/** The fastest that units of a type can go, in meters per second. The climb is in meters per meter. */
export function paceOn(type: UnitType, medium: Medium, climb: number, isOnPath: boolean): number {
  const top = type.maxSpeed[medium]
  if (medium !== 'land') return top
  const degrees = (Math.atan(climb) * 180) / Math.PI
  const effort = Math.min(Math.max(degrees / Math.max(type.maxSlope, 1), 0), 1)
  return top * (1 - CLIMBING_LOSS * effort) * (isOnPath ? PATH_BOOST : 1)
}
