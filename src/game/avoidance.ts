import type { UnitType } from '../world/unit-types.ts'
import type { Point } from './route.ts'

/** Another unit, as far as a unit knows, and how it would pass it. */
export interface Neighbor extends Point {
  /** In meters per second. */
  velocity: Point
  /** How far the centers have to stay apart, in meters. */
  room: number
  /** Whether the other goes first. If not, it will make way, unless there is no time left. */
  goesFirst: boolean
}

/** How a unit wants to move: a heading in radians, and a speed in meters per second. */
export interface Course {
  heading: number
  speed: number
}

/** What a unit does to avoid others. */
export interface Choice {
  /** How far to turn away from the wanted heading, in radians. */
  turn: number
  /** Share of the wanted speed to go at. */
  share: number
  /** Whether it will still get too near to another very soon. */
  isUrgent: boolean
}

/** Seconds ahead to avoid units that go first, and ones that make way. */
const LOOK_AHEAD = 4
const LOOK_AHEAD_FIRST = 2
/** Nearer than this in time, avoiding comes before anything else, in seconds. */
const URGENT = 0.7
const URGENT_DANGER = 5
/** Space to leave besides what units need, in meters. */
const SPACE = 0.5
/** Changes of heading to consider, in radians. To the right is slightly better, so that two that meet agree. */
const TURNS = [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.2, -1.2, 1.7, -1.7]
const LEFT_COSTS = 0.06
/** For each radian that differs from last time, so that units don't waver. */
const CHANGE_COSTS = 0.4
/** Shares of the wanted speed to consider. */
const SPEEDS = [1, 0.6, 0.25]
/** How bad it is to get too near to another soon, compared to not moving as wanted. */
const DANGER_COSTS = 2.5
/** Seconds in which a unit gets to a new heading, as far as it can turn by then. */
const TURNING_TIME = 0.7

/**
 * Finds the course that is nearest to the wanted one and doesn't lead into
 * others. Takes how far it turned for that last time, as changing sides costs time,
 * and a check whether there is ground to drive on in a direction.
 */
export function avoid(
  unit: Point & { heading: number },
  type: UnitType,
  wanted: Course,
  neighbors: readonly Neighbor[],
  lastTurn: number,
  isFree: (heading: number, distance: number) => boolean,
): Choice {
  const straight = { turn: 0, share: 1, isUrgent: false }
  if (neighbors.length === 0 || wanted.speed <= 0) return straight
  const mostTurn = ((type.turnRate * Math.PI) / 180) * TURNING_TIME
  const dangerOf = (heading: number, speed: number): number => {
    const off = Math.atan2(Math.sin(heading - unit.heading), Math.cos(heading - unit.heading))
    const actual = unit.heading + Math.min(Math.max(off, -mostTurn), mostTurn)
    const velocity = { x: Math.sin(actual) * speed, z: -Math.cos(actual) * speed }
    let danger = 0
    for (const neighbor of neighbors) {
      const horizon = neighbor.goesFirst ? LOOK_AHEAD : LOOK_AHEAD_FIRST
      const time = timeToMeet(unit, velocity, neighbor)
      if (time < horizon) danger = Math.max(danger, (horizon - time) / horizon + Math.max(1 - time / URGENT, 0) * URGENT_DANGER)
    }
    return danger
  }
  if (dangerOf(wanted.heading, wanted.speed) === 0) return straight

  // Standing still is always possible, but not always safe.
  let best = { turn: 0, share: 0 }
  let bestDanger = dangerOf(wanted.heading, 0)
  let bestCost = 1 + bestDanger * DANGER_COSTS
  for (const share of SPEEDS) {
    const speed = wanted.speed * share
    for (const turn of TURNS) {
      const heading = wanted.heading + turn
      // How far this is from the wanted velocity, as a share of it.
      let cost = Math.hypot(Math.cos(turn) * share - 1, Math.sin(turn) * share)
      if (turn < 0) cost += LEFT_COSTS
      cost += Math.abs(turn - lastTurn) * CHANGE_COSTS
      if (cost >= bestCost) continue
      const danger = dangerOf(heading, speed)
      cost += danger * DANGER_COSTS
      if (cost >= bestCost || (turn !== 0 && !isFree(heading, Math.max(speed, 1)))) continue
      best = { turn, share }
      bestDanger = danger
      bestCost = cost
    }
  }
  return { ...best, isUrgent: bestDanger > 1 }
}

/** Seconds until a unit gets too near to another if neither changes course, or Infinity. */
function timeToMeet(unit: Point, velocity: Point, { x, z, velocity: other, room }: Neighbor): number {
  const [px, pz] = [x - unit.x, z - unit.z]
  const [vx, vz] = [other.x - velocity.x, other.z - velocity.z]
  const closing = px * vx + pz * vz
  if (closing >= 0) return Infinity
  const distance = Math.hypot(px, pz)
  // Where they are near already, they only mustn't get nearer.
  const apart = Math.min(room + SPACE, Math.max(distance - 0.05, room))
  const c = px * px + pz * pz - apart * apart
  if (c <= 0) return 0
  const a = vx * vx + vz * vz
  const d = closing * closing - a * c
  return d < 0 ? Infinity : (-closing - Math.sqrt(d)) / a
}
