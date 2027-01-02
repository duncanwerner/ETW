import { beaconsKnownTo, type BeaconStore } from '../world/beacons.ts'
import { forEachCell } from '../world/cells.ts'
import { CELL_SIZE } from '../world/ground-grid.ts'
import { groundProblem, isMobile, mediumAt, unitType, type UnitType } from '../world/unit-types.ts'
import type { Unit } from '../world/units.ts'
import type { LocalMaps } from './local-map.ts'
import type { SightGrid } from './sight-grid.ts'
import { paceOn } from './pace.ts'
import {
  findRoute, isRouteClear, spaceAround, timeFor, unitsNear, type Point, type Route, type Surroundings,
} from './route.ts'
import type { Intent, Strategy } from './strategies.ts'

/** Seconds of game time in one step. Always the same, so that games don't depend on the frame rate. */
export const STEP = 0.05

/** Brakes are stronger than engines. */
const BRAKING = 2
/** Units that can turn on the spot do that first if they face farther away than this, in radians. */
const PIVOT_BEYOND = Math.PI / 3
/** Least share of their speed at which the others turn. */
const TURNING_SPEED = 0.35
/** Radius of the circles of units that can't stop, in meters. */
const CIRCLE_RADIUS = 40
/** Units that bump into one that has arrived stop too, up to this far from where they want to be. In meters. */
const CROWD_REACH = 60
/** Units that were moved farther than this after arriving set off again, in meters. */
const LEFT_BEHIND = 15

/** Units that got this far from where they ran into something are free of it, in meters. */
const FREE_AFTER = 1

/** Seconds until a unit looks for a better route, and the least between two searches. */
const REPLAN_EVERY = 8
const REPLAN_AFTER = 1
/** Seconds between checks of whether the route is still clear, and how far ahead, in meters. */
const CHECK_EVERY = 0.5
const CHECK_REACH = 40
/** Units are only planned around this near, in meters, and only make a unit search again even nearer. */
const UNITS_REACH = 30
const UNITS_IN_THE_WAY = 12
/** Another route has to be this much quicker to be worth a change of mind. */
const WORTH_CHANGING = 0.95
/** Cells that all units together can search in one step. The others have to wait for the next. */
const WORK_PER_STEP = 800
/** How far units may swing out in corners, in meters. */
const TIGHTEST_SWING = 0.2
const WIDEST_SWING = 3
/** Share of the free space that they use for that. */
const SWING_SHARE = 0.5
/** The space counts at these distances after a corner, in meters. */
const SWING_PLACES = [0, 2, 4, 6]
/** Units that can't turn on the spot back up this far from what they ran into, in meters. */
const BACK_UP = 8

/** A unit ran into something. */
export interface Collision {
  id: number
  /** What it ran into, for the player to read. */
  obstacle: string
  /** The other unit, if it was one. */
  otherId?: number
}

interface Pose {
  x: number
  z: number
  heading: number
}

/** A route that a unit is on. */
interface Plan extends Route {
  /** What it leads to. */
  intent: Intent
  madeAt: number
  /** Where the line to the next point starts. */
  from: Point
  /** How far the unit can swing out after each point, in meters, and on the line that it is on. */
  swings: number[]
  swing: number
}

/** How a unit is doing. */
interface Drive {
  /** At the start of the last step. */
  before: Pose
  /** Where it was when it was first seen. Units that can't stop circle around it if they want nothing. */
  start: Pose
  intent?: Intent
  /** Where it arrived, and what for. */
  arrival?: { x: number; z: number; intent: Intent }
  plan?: Plan
  /** When to check the route next, in seconds of game time. */
  checkAt: number
  /** Meters left to go backward. */
  backingUp: number
  /** What it ran into, and where it was then. */
  blocked?: { by: string; x: number; z: number }
}

/**
 * Moves units. Strategies decide where to by what units believe, and units then
 * drive as their type can, on the ground as it really is. So they can run into
 * things that they didn't know of, which puts those on their maps.
 */
export class Movement {
  private readonly grid: SightGrid
  private readonly beacons: BeaconStore
  private readonly maps: LocalMaps
  private readonly decide: Strategy
  private readonly onCollision: (collision: Collision) => void
  private readonly drives = new Map<number, Drive>()
  /** Game time that hasn't been stepped through yet. Always less than a step. */
  private due = 0
  /** Units that need a route, in the order that they asked. */
  private readonly waiting = new Set<number>()
  /** The same for those that have one, and only look for a better one. They come last. */
  private readonly curious = new Set<number>()

  constructor(
    { grid, beacons, maps }: { grid: SightGrid; beacons: BeaconStore; maps: LocalMaps },
    decide: Strategy,
    onCollision: (collision: Collision) => void = () => {},
  ) {
    this.grid = grid
    this.beacons = beacons
    this.maps = maps
    this.decide = decide
    this.onCollision = onCollision
  }

  /**
   * Call every frame with the seconds of game time that passed, and those since
   * the start. A unit that the player holds stays where it is.
   */
  update(seconds: number, now: number, held?: number): void {
    this.due += seconds
    // Sums of fractions are slightly off.
    while (this.due >= STEP - 1e-9) {
      this.due = Math.max(this.due - STEP, 0)
      this.step(now - this.due, held)
    }
  }

  /** Where to draw a unit, which is in between steps. */
  poseOf(id: number, unit: Readonly<Unit>): Pose {
    const before = this.drives.get(id)?.before
    if (!before) return unit
    const t = this.due / STEP
    return {
      x: before.x + (unit.x - before.x) * t,
      z: before.z + (unit.z - before.z) * t,
      heading: before.heading + turnBetween(before.heading, unit.heading) * t,
    }
  }

  /** What a unit is doing, for the player to read. */
  describe(id: number): string | undefined {
    const drive = this.drives.get(id)
    if (!drive) return undefined
    if (drive.arrival) return `At the ${drive.arrival.intent.aim}`
    if (!drive.intent) return 'Nowhere to go'
    if (drive.blocked) return `Blocked: ${drive.blocked.by}`
    return drive.plan?.isPartial ? `No way to the ${drive.intent.aim} that it knows of` : `Heading for the ${drive.intent.aim}`
  }

  /** The points that a unit plans to go through, or undefined if it has no route. */
  routeOf(id: number): readonly Point[] | undefined {
    const drive = this.drives.get(id)
    return drive?.arrival ? undefined : drive?.plan?.points
  }

  private step(now: number, held: number | undefined): void {
    const { units } = this.grid
    for (const id of this.drives.keys()) if (!units.get(id)) this.drives.delete(id)
    this.findRoutes(now)
    for (const [id, unit] of units.entries()) {
      const type = unitType(unit.type)
      if (!isMobile(type)) continue
      const { x, z, heading } = unit
      let drive = this.drives.get(id)
      if (!drive) this.drives.set(id, (drive = { before: { x, z, heading }, start: { x, z, heading }, checkAt: 0, backingUp: 0 }))
      drive.before = { x, z, heading }
      if (id === held) {
        drive.start = drive.before
        drive.plan = undefined
        units.move(id, { x, z, heading, speed: 0 })
      } else this.drive(id, unit, type, drive, now)
    }
  }

  private drive(id: number, unit: Readonly<Unit>, type: UnitType, drive: Drive, now: number): void {
    const { units } = this.grid
    drive.intent = this.decide({
      self: unit, map: this.maps.of(id)!, beacons: beaconsKnownTo(this.beacons, unit), now,
    })
    this.checkArrival(unit, drive)
    if (!type.operatesOn.air) this.checkPlan(id, unit, type, drive, now)

    const top = this.topSpeed(type, unit)
    const wanted = this.steer(unit, type, drive, top)
    const change = type.acceleration * STEP
    const isSlowing = Math.abs(wanted.speed) < Math.abs(unit.speed) || wanted.speed * unit.speed < 0
    const most = change * (isSlowing ? BRAKING : 1)
    const speed = Math.max(
      wanted.speed < 0 ? -Infinity : Math.min(type.minSpeed, top),
      Math.min(Math.max(wanted.speed, unit.speed - most), unit.speed + most),
    )
    // Without turning on the spot, it takes some speed to turn at all.
    const grip = type.pivots ? 1 : Math.min(Math.abs(unit.speed) / (TURNING_SPEED * Math.max(top, 1e-6)), 1)
    const mostTurn = ((type.turnRate * Math.PI) / 180) * STEP * grip
    const heading = unit.heading + Math.min(Math.max(turnBetween(unit.heading, wanted.heading), -mostTurn), mostTurn)
    const to = {
      x: unit.x + Math.sin(heading) * speed * STEP,
      z: unit.z - Math.cos(heading) * speed * STEP,
      heading,
      speed,
    }

    if (type.operatesOn.air) {
      this.keepApart(id, type, to, now)
      units.move(id, to)
      return
    }
    const collision = speed !== 0 ? this.findCollision(id, unit, type, to, now) : undefined
    if (!collision) {
      const { blocked } = drive
      if (blocked && Math.hypot(to.x - blocked.x, to.z - blocked.z) > FREE_AFTER) drive.blocked = undefined
      units.move(id, to)
      drive.backingUp = speed < 0 ? Math.max(drive.backingUp + speed * STEP, 0) : drive.backingUp
      return
    }
    units.move(id, { x: unit.x, z: unit.z, heading, speed: 0 })
    // It keeps pushing, which is still the same collision.
    if (drive.blocked?.by !== collision.obstacle) {
      this.onCollision(collision)
      drive.blocked = { by: collision.obstacle, x: unit.x, z: unit.z }
    }
    // Into something behind it, it can't back up any more.
    drive.backingUp = type.pivots || speed < 0 ? 0 : BACK_UP
    this.joinCrowd(unit, drive, collision)
    if (drive.plan && now - drive.plan.madeAt >= REPLAN_AFTER) this.waiting.add(id)
  }

  /** Notices what a unit has passed, and when it needs another route. */
  private checkPlan(id: number, unit: Readonly<Unit>, type: UnitType, drive: Drive, now: number): void {
    const { intent } = drive
    if (drive.plan && !(intent && isSamePlace(intent, drive.plan.intent))) drive.plan = undefined
    if (!intent || drive.arrival) {
      this.waiting.delete(id)
      this.curious.delete(id)
      return
    }
    const { plan } = drive
    if (!plan) {
      this.waiting.add(id)
      return
    }
    while (plan.points.length > 0 && hasPassed(unit, plan.from, plan.points[0])) {
      plan.from = plan.points.shift()!
      plan.swing = plan.swings.shift()!
    }
    const age = now - plan.madeAt
    if (age >= REPLAN_AFTER && plan.points.length === 0 && !plan.isPartial) this.waiting.add(id)
    else if (age >= REPLAN_EVERY) this.curious.add(id)
    if (now < drive.checkAt || age < REPLAN_AFTER) return
    drive.checkAt = now + CHECK_EVERY
    const surroundings = this.surroundingsOf(id, unit, type, now, UNITS_IN_THE_WAY)
    if (!isRouteClear(unit, plan.points, CHECK_REACH, surroundings)) this.waiting.add(id)
  }

  /** Gives routes to units that wait for one, as far as there is time. */
  private findRoutes(now: number): void {
    let work = 0
    for (const queue of [this.waiting, this.curious]) {
      for (const id of queue) {
        if (work >= WORK_PER_STEP) return
        this.waiting.delete(id)
        this.curious.delete(id)
        const unit = this.grid.units.get(id)
        const drive = this.drives.get(id)
        if (!unit || !drive?.intent) continue
        work += this.findRoute(id, unit, drive, drive.intent, now)
      }
    }
  }

  private findRoute(id: number, unit: Readonly<Unit>, drive: Drive, intent: Intent, now: number): number {
    const surroundings = this.surroundingsOf(id, unit, unitType(unit.type), now, UNITS_REACH)
    // A bit farther in than necessary, as units stop slightly early.
    const target = { x: intent.x, z: intent.z, within: intent.within * 0.8 }
    const { route, work } = findRoute(unit, target, surroundings)
    const { plan } = drive
    if (plan && plan.points.length > 0 && !plan.isPartial && !route.isPartial) {
      const time = (points: readonly Point[]) =>
        timeFor(unit, points, target, surroundings) + timeToFace(unit, surroundings.type, points[0])
      const before = time(plan.points)
      if (before < Infinity && time(route.points) > before * WORTH_CHANGING) {
        plan.madeAt = now
        return work
      }
    }
    drive.plan = {
      ...route, intent, madeAt: now,
      from: { x: unit.x, z: unit.z },
      swings: route.points.map((point, i) => swingAfter(point, route.points[i + 1], surroundings)),
      swing: swingAfter(unit, route.points[0], surroundings),
    }
    return work
  }

  private surroundingsOf(id: number, unit: Readonly<Unit>, type: UnitType, now: number, reach: number): Surroundings {
    const { width, depth } = this.grid.heightmap
    const map = this.maps.of(id)!
    return { type, map, now, width, depth, others: unitsNear(unit, type, map, now, reach) }
  }

  private checkArrival({ x, z }: Readonly<Unit>, drive: Drive): void {
    const { intent, arrival } = drive
    const isSame = intent && arrival && isSamePlace(intent, arrival.intent)
    if (!isSame || Math.hypot(arrival.x - x, arrival.z - z) > LEFT_BEHIND) drive.arrival = undefined
    if (intent && !drive.arrival && Math.hypot(intent.x - x, intent.z - z) <= intent.within) {
      drive.arrival = { x, z, intent }
    }
  }

  /** Lets a unit stop behind others that are already where it wants to be. */
  private joinCrowd({ x, z }: Readonly<Unit>, drive: Drive, { otherId }: Collision): void {
    const { intent } = drive
    const other = otherId === undefined ? undefined : this.drives.get(otherId)?.arrival
    if (!intent || !other || !isSamePlace(intent, other.intent)) return
    if (Math.hypot(intent.x - x, intent.z - z) <= CROWD_REACH) drive.arrival = { x, z, intent }
  }

  /** The speed and heading that a unit would like to have now. */
  private steer(unit: Readonly<Unit>, type: UnitType, drive: Drive, top: number): { heading: number; speed: number } {
    const { intent, arrival, start, plan } = drive
    if (type.minSpeed > 0) return { heading: circle(unit, intent ?? start), speed: top }
    if (!intent || arrival) return { heading: unit.heading, speed: 0 }
    const next = plan?.points[0]
    if (!next) return { heading: unit.heading, speed: 0 }
    const heading = Math.atan2(next.x - unit.x, unit.z - next.z)
    if (drive.backingUp > 0) return { heading, speed: -top * TURNING_SPEED }
    const off = Math.abs(turnBetween(unit.heading, heading))
    let speed = top * Math.max(Math.cos(off), 0)
    if (!type.pivots) speed = Math.max(speed, top * TURNING_SPEED)
    else if (off > PIVOT_BEYOND) speed = 0
    speed = Math.min(speed, turningSpeed(type, top, off, plan.swing))
    // Slow enough to still be able to take each corner, and to stop at the end.
    let distance = 0
    let at: Point = unit
    for (const [i, point] of plan.points.entries()) {
      distance += Math.hypot(point.x - at.x, point.z - at.z)
      if (distance > (speed * speed) / (2 * type.acceleration)) break
      const corner = cornerSpeed(type, top, at, point, plan.points[i + 1], plan.swings[i])
      speed = Math.min(speed, Math.sqrt(corner * corner + 2 * type.acceleration * distance))
      at = point
    }
    return { heading, speed }
  }

  /** The fastest that a unit can go right here. Worked out from the ground each time, and never stored. */
  private topSpeed(type: UnitType, { x, z, heading }: Readonly<Unit>): number {
    const { heightmap, paths } = this.grid
    const medium = mediumAt(type, heightmap, x, z)
    const ahead = heightmap.heightAt(x + Math.sin(heading) * CELL_SIZE, z - Math.cos(heading) * CELL_SIZE)
    return paceOn(type, medium, (ahead - heightmap.heightAt(x, z)) / CELL_SIZE, paths.isPath(x, z))
  }

  /**
   * What keeps a unit from getting somewhere, which goes on its map. Where it is
   * in the way of something already, it can still move, but not further in.
   */
  private findCollision(
    id: number,
    from: Readonly<Unit>,
    type: UnitType,
    to: Pose,
    now: number,
  ): Collision | undefined {
    const { grid } = this
    const { ground, entities, units } = grid
    const map = this.maps.of(id)
    const cell = ground.cellAt(to.x, to.z)
    if (cell < 0) return { id, obstacle: 'edge of the map' }
    const problem = groundProblem(type, ground, cell)
    if (problem && !groundProblem(type, ground, ground.cellAt(from.x, from.z))) {
      map?.seeGround(to.x, to.z, grid, cell, now)
      return { id, obstacle: problem }
    }

    const hits: number[] = []
    forEachCell(grid, to.x, to.z, type.footprint, (cell) => {
      if (grid.obstacles[cell] === 1) hits.push(cell)
    })
    if (hits.length > 0) {
      const already = new Set<number>()
      forEachCell(grid, from.x, from.z, type.footprint, (cell) => already.add(cell))
      const hit = hits.find((cell) => !already.has(cell))
      if (hit !== undefined) {
        const column = hit % grid.cellsX
        const row = (hit - column) / grid.cellsX
        map?.seeGround((column + 0.5) * CELL_SIZE, (row + 0.5) * CELL_SIZE, grid, hit, now)
        const tower = units.towerAt(hit)
        if (tower) return { id, obstacle: 'tower', otherId: tower }
        return { id, obstacle: entities.entityType(entities.occupants[hit])?.name ?? 'obstacle' }
      }
    }

    for (const [otherId, other] of units.entries()) {
      if (otherId === id) continue
      const otherType = unitType(other.type)
      // Towers are among the cells.
      if (otherType.operatesOn.air || !isMobile(otherType)) continue
      const distance = Math.hypot(other.x - to.x, other.z - to.z)
      if (distance >= type.footprint + otherType.footprint) continue
      if (distance >= Math.hypot(other.x - from.x, other.z - from.z)) continue
      map?.seeUnit(otherId, { position: { x: other.x, z: other.z } }, now)
      return { id, obstacle: other.type, otherId }
    }
    return undefined
  }

  /** Aircraft can't stop, so they slide around each other, and along the edge of the map. */
  private keepApart(id: number, type: UnitType, to: Pose, now: number): void {
    for (const [otherId, other] of this.grid.units.entries()) {
      if (otherId === id) continue
      const otherType = unitType(other.type)
      if (!otherType.operatesOn.air) continue
      const dx = to.x - other.x
      const dz = to.z - other.z
      const distance = Math.hypot(dx, dz)
      const room = type.footprint + otherType.footprint
      if (distance >= room) continue
      const [awayX, awayZ] = distance > 0 ? [dx / distance, dz / distance] : [1, 0]
      to.x = other.x + awayX * room
      to.z = other.z + awayZ * room
      this.maps.of(id)?.seeUnit(otherId, { position: { x: other.x, z: other.z } }, now)
    }
    const { width, depth } = this.grid.heightmap
    to.x = Math.min(Math.max(to.x, 0), width - 0.01)
    to.z = Math.min(Math.max(to.z, 0), depth - 0.01)
  }
}

/** Radians to turn from one heading to another the short way. Positive is clockwise. */
export function turnBetween(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from))
}

/** Seconds that a unit takes to turn to a point. */
function timeToFace({ x, z, heading }: Pose, { turnRate }: UnitType, point: Point | undefined): number {
  if (!point) return 0
  const turn = turnBetween(heading, Math.atan2(point.x - x, z - point.z))
  return (Math.abs(turn) * 180) / Math.PI / turnRate
}

/** How far a unit can swing out from the line between two points, near the first. */
function swingAfter(from: Point, to: Point | undefined, surroundings: Surroundings): number {
  const length = to ? Math.hypot(to.x - from.x, to.z - from.z) : 0
  let space = WIDEST_SWING
  for (const away of SWING_PLACES) {
    if (away > length) break
    const t = to && length > 0 ? away / length : 0
    const at = { x: from.x + ((to?.x ?? 0) - from.x) * t, z: from.z + ((to?.z ?? 0) - from.z) * t }
    space = spaceAround(at, space, surroundings)
  }
  return Math.max(space * SWING_SHARE, TIGHTEST_SWING)
}

/** Whether a unit is at a point, or beyond it on the line that leads there. */
function hasPassed({ x, z }: Point, from: Point, point: Point): boolean {
  const [dx, dz] = [x - point.x, z - point.z]
  return Math.hypot(dx, dz) < 0.3 || dx * (point.x - from.x) + dz * (point.z - from.z) > 0
}

/** The speed at which a unit can turn from one line to the next without swinging out farther than it may. */
function cornerSpeed(type: UnitType, top: number, from: Point, corner: Point, to: Point | undefined, swing: number): number {
  if (!to) return type.pivots ? 0 : top * TURNING_SPEED
  const turn = turnBetween(
    Math.atan2(corner.x - from.x, from.z - corner.z),
    Math.atan2(to.x - corner.x, corner.z - to.z),
  )
  return turningSpeed(type, top, turn, swing)
}

function turningSpeed(type: UnitType, top: number, turn: number, swing: number): number {
  const slowest = type.pivots ? 0.5 : top * TURNING_SPEED
  // Turning at a steady speed makes a circle, and this is how far it leads off the line.
  const radius = swing / Math.max(1 - Math.cos(turn), 1e-6)
  return Math.min(Math.max((radius * type.turnRate * Math.PI) / 180, slowest), top)
}

/** The heading that leads to a circle around a place, and then along it. */
function circle(unit: Pose, center: { x: number; z: number }): number {
  const toward = Math.atan2(center.x - unit.x, unit.z - center.z)
  const outside = (Math.hypot(center.x - unit.x, center.z - unit.z) - CIRCLE_RADIUS) / CIRCLE_RADIUS
  return toward + (Math.PI / 2) * (1 - Math.min(Math.max(outside, -0.5), 1))
}

function isSamePlace(a: Intent, b: Intent): boolean {
  return Math.hypot(a.x - b.x, a.z - b.z) < 0.5
}
