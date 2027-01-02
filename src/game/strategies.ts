import type { KnownBeacon } from '../world/beacons.ts'
import type { Unit } from '../world/units.ts'
import type { LocalMap } from './local-map.ts'

/** Everything a unit has to decide by. Nothing in here is the truth, except about itself. */
export interface Knowledge {
  self: Readonly<Unit>
  map: LocalMap
  /** Of its team, nearest first. */
  beacons: readonly KnownBeacon[]
  /** Seconds of game time since the start. */
  now: number
}

/** What a unit wants. How to get there isn't part of it. */
export interface Intent {
  /** What it is after, for the player to read. */
  aim: string
  x: number
  z: number
  /** How near is near enough, in meters. */
  within: number
}

/**
 * Decides what a unit wants, or that it wants nothing. Strategies are
 * interchangeable: what moves units doesn't know which one is used.
 */
export type Strategy = (knowledge: Knowledge) => Intent | undefined

/** Goes to the nearest goal of the team. */
export const seekGoal: Strategy = ({ self, beacons }) => {
  const goal = beacons.find(({ type }) => type === 'goal')
  return goal && {
    aim: 'goal',
    x: self.x + Math.sin(goal.heading) * goal.distance,
    z: self.z - Math.cos(goal.heading) * goal.distance,
    within: 10,
  }
}
