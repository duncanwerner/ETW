/** What a sensor works with. Decides what it can see through. */
export type SensorKind = 'vision' | 'lidar'

/** One sensor of a unit type. All angles are in degrees. */
export interface Sensor {
  kind: SensorKind
  /** In meters. Up to the reach of the maps that units keep. */
  range: number
  /** Width of the cone that it sees at any moment. */
  fieldOfView: number
  /** Where it points, clockwise from where the unit faces. The middle of its sweep, if it has one. */
  direction: number
  sweep?: {
    /** How far its direction moves from one side to the other. At 360 it keeps turning the same way. */
    angle: number
    /** Seconds of game time to go around once, or there and back. */
    period: number
  }
  /** How near another unit must be to tell its type and its team, in meters. 0 if it never can. */
  typeRange: number
  teamRange: number
  /** The same for how damaged it is. See estimateIntegrity(). */
  integrityRange: number
}

/** A light of a unit type. Angles are as for sensors. It only works while the unit has it on. */
export type Lamp = Pick<Sensor, 'range' | 'fieldOfView' | 'direction'>

/**
 * Ground, rocks and towers stop all of them. Some need light to see by. Paths are
 * as flat as the ground around them, so sensors that only measure shapes miss them.
 */
export const SENSOR_KINDS: Record<
  SensorKind,
  {
    seesThroughTrees: boolean
    needsLight: boolean
    seesPaths: boolean
    /** How many levels of damage it can tell apart up close. */
    integrityLevels: number
  }
> = {
  vision: { seesThroughTrees: false, needsLight: true, seesPaths: true, integrityLevels: 4 },
  lidar: { seesThroughTrees: true, needsLight: false, seesPaths: false, integrityLevels: 10 },
}

/** What is known of the integrity of a unit: it is somewhere in between, from 0 to 1. */
export interface IntegrityRange {
  low: number
  high: number
}

/**
 * What a sensor makes of an integrity. The truth is always within the result,
 * which is twice as wide in the farther half of the distance that it works at.
 */
export function estimateIntegrity(sensor: Sensor, integrity: number, distance: number, maxDistance: number): IntegrityRange {
  const { integrityLevels } = SENSOR_KINDS[sensor.kind]
  const levels = distance > maxDistance / 2 ? integrityLevels / 2 : integrityLevels
  const level = Math.min(Math.floor(integrity * levels), levels - 1)
  return { low: level / levels, high: (level + 1) / levels }
}

/** The cone that a sensor covers in the world, at one moment or over a while. */
export interface Beam {
  sensor: Sensor
  /** How far it sees where no lamp shines, in meters. The full range by day. */
  reach: number
  /** Of the middle, in radians clockwise from north. */
  direction: number
  /** In radians, up to a full circle. */
  width: number
}

/**
 * What a sensor of a unit with a heading in radians covers between two times, in
 * seconds of game time. With the same time twice, that is where it points then.
 * Takes the light of the sky, as a share of daylight.
 */
export function beamOf(sensor: Sensor, heading: number, from: number, to: number, light = 1): Beam {
  const [low, high] = sweptAngles(sensor.sweep, from, to)
  return {
    sensor,
    reach: SENSOR_KINDS[sensor.kind].needsLight ? sensor.range * light : sensor.range,
    direction: heading + toRadians(sensor.direction + (low + high) / 2),
    width: toRadians(Math.min(high - low + sensor.fieldOfView, 360)),
  }
}

/** Whether something at a distance from a unit, east and south in meters, is in a beam. */
export function covers({ sensor, direction, width }: Beam, dx: number, dz: number): boolean {
  const distance = Math.hypot(dx, dz)
  if (distance > sensor.range) return false
  const ahead = dx * Math.sin(direction) - dz * Math.cos(direction)
  return ahead >= distance * minAhead(width)
}

/** The least share of a distance that lies ahead for things in a beam of this width. */
export function minAhead(width: number): number {
  return width >= 2 * Math.PI ? -Infinity : Math.cos(width / 2)
}

/** The lowest and highest angle that a sweep reaches between two times, from its middle. */
function sweptAngles(sweep: Sensor['sweep'], from: number, to: number): [number, number] {
  if (!sweep) return [0, 0]
  const { angle, period } = sweep
  const start = from / period
  const end = to / period
  if (angle >= 360) return [start * 360, end * 360]
  // Back and forth at a steady speed, starting in the middle.
  const swing = (turns: number) => {
    const part = turns + 0.25 - Math.floor(turns + 0.25)
    return (angle / 2) * (1 - 4 * Math.abs(part - 0.5))
  }
  const passes = (part: number) => Math.floor(end - part) > Math.floor(start - part)
  return [
    passes(0.75) ? -angle / 2 : Math.min(swing(start), swing(end)),
    passes(0.25) ? angle / 2 : Math.max(swing(start), swing(end)),
  ]
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180
}
