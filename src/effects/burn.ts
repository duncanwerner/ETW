export interface Point {
  x: number
  y: number
  z: number
}

/** A place on a model where flames appear. */
export interface BurnPoint extends Point {
  part: 'leaves' | 'wood'
}

/** How fast fire moves through a tree of size 1, in meters per second. */
export const SPREAD_SPEED = 2.2
/** Seconds after the fire arrives until leaves are gone, at the earliest and the latest. */
export const LEAVES_GONE = [2.2, 5] as const
/** Seconds after the fire arrives until wood is fully charred. */
export const CHARRED = 6
/** Seconds after the fire arrives until the embers in wood are dark. */
export const COOLED = 15
/** Seconds that flames last in each part. */
const FLAMES_LAST = { leaves: 4.2, wood: 9 }

/**
 * Seconds until nothing changes any more, for something with this largest dimension
 * in meters. What burns away, like grass, is gone by then.
 */
export function burnDuration(size: number, burnsAway = false): number {
  return size / SPREAD_SPEED + (burnsAway ? LEAVES_GONE[1] : COOLED)
}

/** Seconds until the last flames are out. */
function flamesEnd(size: number, burnsAway: boolean): number {
  return size / SPREAD_SPEED + (burnsAway ? FLAMES_LAST.leaves : FLAMES_LAST.wood)
}

/**
 * How fiercely a tree burns as a whole, from 0 to 1. Rises while the fire moves
 * through it, and falls as the flames go out. Embers don't count.
 */
export function burnHeat(size: number, time: number, burnsAway = false): number {
  const crossing = size / SPREAD_SPEED
  return Math.min(Math.max(Math.min(time, flamesEnd(size, burnsAway) - time) / crossing, 0), 1)
}

/** How much a tree has burnt the ground under it, from 0 to 1, by the time its flames are out. */
export function groundBurn(size: number, time: number, burnsAway = false): number {
  return Math.min(Math.max(time / flamesEnd(size, burnsAway), 0), 1)
}

/** Picks points spread evenly over the surface of a model's triangles. */
export function sampleSurface(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  { start, count }: { start: number; count: number },
  amount: number,
  random: () => number,
): Point[] {
  const triangles = Math.floor(count / 3)
  /** The total area up to and including each triangle. */
  const areas = new Float64Array(triangles)
  const corner = (triangle: number, which: number, axis: number) =>
    positions[indices[start + triangle * 3 + which] * 3 + axis]
  let total = 0
  for (let i = 0; i < triangles; i++) {
    const side = (which: number) => [0, 1, 2].map((axis) => corner(i, which, axis) - corner(i, 0, axis))
    const [ax, ay, az] = side(1)
    const [bx, by, bz] = side(2)
    total += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2
    areas[i] = total
  }
  if (total === 0) return []
  return Array.from({ length: amount }, () => {
    const target = random() * total
    let low = 0
    let high = triangles - 1
    while (low < high) {
      const middle = (low + high) >> 1
      if (areas[middle] > target) high = middle
      else low = middle + 1
    }
    let u = random()
    let v = random()
    if (u + v > 1) {
      u = 1 - u
      v = 1 - v
    }
    const along = (axis: number) =>
      corner(low, 0, axis) * (1 - u - v) + corner(low, 1, axis) * u + corner(low, 2, axis) * v
    return { x: along(0), y: along(1), z: along(2) }
  })
}

/** Where a tree catches fire: somewhere low in the part that burns best. */
export function ignitionPoint(points: readonly BurnPoint[], random: () => number): Point {
  const leaves = points.filter(({ part }) => part === 'leaves')
  const sorted = [...(leaves.length ? leaves : points)].sort((a, b) => a.y - b.y)
  return sorted[Math.floor(sorted.length * 0.3 * random())] ?? { x: 0, y: 0, z: 0 }
}

/** The course of a fire through one tree, in the coordinates of its model. */
export class Burn {
  readonly points: readonly BurnPoint[]
  readonly ignition: Point
  /** Seconds since it caught fire. Negative before that. */
  age = 0

  constructor(points: readonly BurnPoint[], random: () => number = Math.random) {
    this.points = points
    this.ignition = ignitionPoint(points, random)
  }

  /** Seconds since the fire arrived at a point. Negative if it hasn't yet. */
  timeAt({ x, y, z }: Point): number {
    const { ignition } = this
    return this.age - Math.hypot(x - ignition.x, y - ignition.y, z - ignition.z) / SPREAD_SPEED
  }

  /** Whether there are flames at a point, or were until some seconds ago. */
  isBurning(point: BurnPoint, lingers = 0): boolean {
    const time = this.timeAt(point)
    return time >= 0 && time < FLAMES_LAST[point.part] + lingers
  }

  /** The share of points with flames, from 0 to 1. */
  get strength(): number {
    if (this.points.length === 0) return 0
    return this.points.filter((point) => this.isBurning(point)).length / this.points.length
  }
}
