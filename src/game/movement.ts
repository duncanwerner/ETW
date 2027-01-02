import { beaconsKnownTo, type BeaconStore } from '../world/beacons.ts'
import { forEachCell } from '../world/cells.ts'
import { CELL_SIZE } from '../world/ground-grid.ts'
import { groundProblem, isMobile, mediumAt, unitType, type UnitType } from '../world/unit-types.ts'
import type { Unit } from '../world/units.ts'
import type { LocalMaps } from './local-map.ts'
import type { SightGrid } from './sight-grid.ts'
import type { Intent, Strategy } from './strategies.ts'

/** Seconds of game time in one step. Always the same, so that games don't depend on the frame rate. */
export const STEP = 0.05

/** How much faster units are on a path. */
const PATH_BOOST = 1.25
/** Share of its speed that a unit loses on the steepest slope that it can climb. */
const CLIMBING_LOSS = 0.7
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

/** How a unit is doing. */
interface Drive {
  /** At the start of the last step. */
  before: Pose
  /** Where it was when it was first seen. Units that can't stop circle around it if they want nothing. */
  start: Pose
  intent?: Intent
  /** Where it arrived, and what for. */
  arrival?: { x: number; z: number; intent: Intent }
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
    return drive.blocked ? `Blocked: ${drive.blocked.by}` : `Heading for the ${drive.intent.aim}`
  }

  private step(now: number, held: number | undefined): void {
    const { units } = this.grid
    for (const id of this.drives.keys()) if (!units.get(id)) this.drives.delete(id)
    for (const [id, unit] of units.entries()) {
      const type = unitType(unit.type)
      if (!isMobile(type)) continue
      const { x, z, heading } = unit
      let drive = this.drives.get(id)
      if (!drive) this.drives.set(id, (drive = { before: { x, z, heading }, start: { x, z, heading } }))
      drive.before = { x, z, heading }
      if (id === held) {
        drive.start = drive.before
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

    const top = this.topSpeed(type, unit)
    const wanted = this.steer(unit, type, drive, top)
    const change = type.acceleration * STEP
    const speed = Math.max(
      type.minSpeed,
      Math.min(Math.max(wanted.speed, unit.speed - change * BRAKING), unit.speed + change),
    )
    // Without turning on the spot, it takes some speed to turn at all.
    const grip = type.pivots ? 1 : Math.min(unit.speed / (TURNING_SPEED * Math.max(top, 1e-6)), 1)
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
    const collision = speed > 0 ? this.findCollision(id, unit, type, to, now) : undefined
    if (!collision) {
      const { blocked } = drive
      if (blocked && Math.hypot(to.x - blocked.x, to.z - blocked.z) > FREE_AFTER) drive.blocked = undefined
      units.move(id, to)
      return
    }
    units.move(id, { x: unit.x, z: unit.z, heading, speed: 0 })
    // It keeps pushing, which is still the same collision.
    if (drive.blocked?.by !== collision.obstacle) {
      this.onCollision(collision)
      drive.blocked = { by: collision.obstacle, x: unit.x, z: unit.z }
    }
    this.joinCrowd(unit, drive, collision)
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
    const { intent, arrival, start } = drive
    if (type.minSpeed > 0) return { heading: circle(unit, intent ?? start), speed: top }
    if (!intent || arrival) return { heading: unit.heading, speed: 0 }
    const heading = Math.atan2(intent.x - unit.x, unit.z - intent.z)
    const off = Math.abs(turnBetween(unit.heading, heading))
    let speed = top * Math.max(Math.cos(off), 0)
    if (!type.pivots) speed = Math.max(speed, top * TURNING_SPEED)
    else if (off > PIVOT_BEYOND) speed = 0
    // Slow enough to still be able to stop there.
    const distance = Math.hypot(intent.x - unit.x, intent.z - unit.z)
    return { heading, speed: Math.min(speed, Math.sqrt(2 * type.acceleration * distance)) }
  }

  /** The fastest that a unit can go right here. Worked out from the ground each time, and never stored. */
  private topSpeed(type: UnitType, { x, z, heading }: Readonly<Unit>): number {
    const { heightmap, paths } = this.grid
    const medium = mediumAt(type, heightmap, x, z)
    const top = type.maxSpeed[medium]
    if (medium !== 'land') return top
    const ahead = heightmap.heightAt(x + Math.sin(heading) * CELL_SIZE, z - Math.cos(heading) * CELL_SIZE)
    const climb = (Math.atan2(ahead - heightmap.heightAt(x, z), CELL_SIZE) * 180) / Math.PI
    const effort = Math.min(Math.max(climb / Math.max(type.maxSlope, 1), 0), 1)
    return top * (1 - CLIMBING_LOSS * effort) * (paths.isPath(x, z) ? PATH_BOOST : 1)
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

/** The heading that leads to a circle around a place, and then along it. */
function circle(unit: Pose, center: { x: number; z: number }): number {
  const toward = Math.atan2(center.x - unit.x, unit.z - center.z)
  const outside = (Math.hypot(center.x - unit.x, center.z - unit.z) - CIRCLE_RADIUS) / CIRCLE_RADIUS
  return toward + (Math.PI / 2) * (1 - Math.min(Math.max(outside, -0.5), 1))
}

function isSamePlace(a: Intent, b: Intent): boolean {
  return Math.hypot(a.x - b.x, a.z - b.z) < 0.5
}
