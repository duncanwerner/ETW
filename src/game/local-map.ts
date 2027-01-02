import { CELL_SIZE, SLOPE_STEP, type GroundShape } from '../world/ground-grid.ts'
import { HEIGHT_STEP, MIN_HEIGHT } from '../world/heightmap.ts'
import type { IntegrityRange } from '../world/sensors.ts'
import { groundProblem, type GroundProblem, type UnitType } from '../world/unit-types.ts'
import type { UnitStore } from '../world/units.ts'

/** How far a unit's map reaches in each direction, in meters. */
export const MAP_REACH = 100
/** Cells along each side of a unit's map, which are those of the ground grid. */
export const MAP_SIDE = (2 * MAP_REACH) / CELL_SIZE

/** Seconds of game time until what was seen is no longer trusted at all. */
export const GROUND_LASTS = 120
export const CONTACT_LASTS = 30
/** For this long, a rougher look that agrees doesn't replace what is known of a unit's integrity. */
const INTEGRITY_LASTS = 10
/** Least and most seconds between two sightings that tell the velocity of a unit. */
const SIGHTINGS_APART = [0.3, 3] as const
/** Units drop old contacts in turns, and it is the turn of each once in this many frames. */
const FORGETTING_TURNS = 20

/** Something a unit believes, and when it was seen, in seconds of game time. */
export interface Fact<T> {
  value: T
  seenAt: number
}

/**
 * What a unit knows of another. Any fact may be missing: it can know that
 * something is there, and not what it is or whose side it is on.
 */
export interface Contact {
  /** In meters. Where it was seen, which may not be where it is. */
  position: Fact<{ x: number; z: number }>
  /** In meters per second. */
  velocity?: Fact<{ x: number; z: number }>
  type?: Fact<string>
  team?: Fact<string>
  integrity?: Fact<IntegrityRange>
}

/** A place that a unit decided to stay away from, because it went in circles there. */
export interface Marker {
  x: number
  z: number
  /** In meters. */
  radius: number
}

/** What there is to see in each cell of the ground grid, as that stores it. */
export interface GroundFacts {
  /** 1 if something stops units, otherwise 0. */
  obstacles: ArrayLike<number>
  slopes: ArrayLike<number>
  lowest: ArrayLike<number>
  highest: ArrayLike<number>
}

/** What a sensor finds out about a unit at one moment. It may not tell everything. */
export interface Sighting {
  position: { x: number; z: number }
  velocity?: { x: number; z: number }
  type?: string
  team?: string
  integrity?: IntegrityRange
}

/** How far something seen earlier can be trusted, from 1 at first to 0. */
export function confidence(seenAt: number, now: number, lasts: number): number {
  return Math.min(Math.max(1 - (now - seenAt) / lasts, 0), 1)
}

/**
 * What one unit believes about its surroundings. It moves along with the unit,
 * and only changes by what the unit's sensors report, so it can be incomplete,
 * out of date or wrong. Units must decide by this, and not by what is true.
 *
 * Facts keep the time they were seen, and how far to trust them is worked out
 * from that. Reports can come late, as by radio: newer facts always win.
 */
export class LocalMap {
  /**
   * By the id of the unit it is. That only serves to recognize it, and isn't
   * something that the owner of the map knows.
   */
  readonly contacts = new Map<number, Contact>()
  /** Oldest first. Not something seen, so they don't fade, and they can be off the map. */
  readonly markers: Marker[] = []
  /** The first column and row of the ground grid on the map. Can be off the world. */
  private originX: number
  private originZ: number
  /**
   * When each cell was last seen, or -Infinity. A cell has the same place here
   * wherever the map is, so that moving only has to clear what comes into reach.
   */
  private readonly seenAt = new Float64Array(MAP_SIDE * MAP_SIDE).fill(-Infinity)
  private readonly obstacles = new Uint8Array(MAP_SIDE * MAP_SIDE)
  private readonly slopes = new Uint8Array(MAP_SIDE * MAP_SIDE)
  private readonly lowest = new Uint16Array(MAP_SIDE * MAP_SIDE)
  private readonly highest = new Uint16Array(MAP_SIDE * MAP_SIDE)
  private readonly shape: GroundShape = {
    slope: (place) => this.slopes[place] * SLOPE_STEP,
    lowestHeight: (place) => this.lowest[place] * HEIGHT_STEP + MIN_HEIGHT,
    highestHeight: (place) => this.highest[place] * HEIGHT_STEP + MIN_HEIGHT,
  }
  /** The same for paths. Apart, because not every sensor that sees a cell can tell. */
  private readonly pathSeenAt = new Float64Array(MAP_SIDE * MAP_SIDE).fill(-Infinity)
  private readonly paths = new Uint8Array(MAP_SIDE * MAP_SIDE)

  /** Takes the position of its unit in meters. */
  constructor(x: number, z: number) {
    this.originX = originFor(x)
    this.originZ = originFor(z)
  }

  /** The corner with the lowest coordinates, in meters. */
  get corner(): { x: number; z: number } {
    return { x: this.originX * CELL_SIZE, z: this.originZ * CELL_SIZE }
  }

  /** Follows the unit. Forgets the ground that is out of reach. */
  moveTo(x: number, z: number): void {
    const originX = originFor(x)
    const originZ = originFor(z)
    if (originX === this.originX && originZ === this.originZ) return
    const isOnBoth = (cell: number, before: number) => cell >= before && cell < before + MAP_SIDE
    for (let row = originZ; row < originZ + MAP_SIDE; row++) {
      const isOldRow = isOnBoth(row, this.originZ)
      for (let column = originX; column < originX + MAP_SIDE; column++) {
        if (isOldRow && isOnBoth(column, this.originX)) continue
        const place = placeOf(column, row)
        this.seenAt[place] = this.pathSeenAt[place] = -Infinity
      }
    }
    this.originX = originX
    this.originZ = originZ
  }

  /** Records the cell at a position in meters, by copying one from the facts. */
  seeGround(x: number, z: number, facts: GroundFacts, cell: number, seenAt: number): void {
    const place = this.find(x, z)
    if (place === undefined || seenAt < this.seenAt[place]) return
    this.seenAt[place] = seenAt
    this.obstacles[place] = facts.obstacles[cell]
    this.slopes[place] = facts.slopes[cell]
    this.lowest[place] = facts.lowest[cell]
    this.highest[place] = facts.highest[cell]
  }

  /** What is known of the cell at a position in meters, or undefined if nothing is. */
  groundAt(x: number, z: number): { isObstacle: boolean; seenAt: number } | undefined {
    const place = this.find(x, z)
    if (place === undefined || this.seenAt[place] === -Infinity) return undefined
    return { isObstacle: this.obstacles[place] === 1, seenAt: this.seenAt[place] }
  }

  /** Why units of a type can't cross the ground at a position in meters, as far as is known. */
  problemAt(x: number, z: number, type: UnitType): GroundProblem | undefined {
    const place = this.find(x, z)
    if (place === undefined || this.seenAt[place] === -Infinity) return undefined
    return groundProblem(type, this.shape, place)
  }

  /**
   * What stops units of a type at a position in meters, as far as is known and
   * still trusted. Obstacles stop any part of a unit, and ground only its center.
   */
  barrierAt(x: number, z: number, type: UnitType, now: number): 'obstacle' | 'ground' | undefined {
    const place = this.find(x, z)
    if (place === undefined || now - this.seenAt[place] >= GROUND_LASTS) return undefined
    if (this.obstacles[place] === 1) return 'obstacle'
    return groundProblem(type, this.shape, place) && 'ground'
  }

  /** The average height of the cell at a position in meters, if it is known and still trusted. */
  heightAt(x: number, z: number, now: number): number | undefined {
    const place = this.find(x, z)
    if (place === undefined || now - this.seenAt[place] >= GROUND_LASTS) return undefined
    return (this.shape.lowestHeight(place) + this.shape.highestHeight(place)) / 2
  }

  /** Whether a position in meters is known to be on a path, and that is still trusted. */
  isOnPath(x: number, z: number, now: number): boolean {
    const place = this.find(x, z)
    return place !== undefined && this.paths[place] === 1 && now - this.pathSeenAt[place] < GROUND_LASTS
  }

  /** Records whether the cell at a position in meters is on a path. */
  seePath(x: number, z: number, isPath: boolean, seenAt: number): void {
    const place = this.find(x, z)
    if (place === undefined || seenAt < this.pathSeenAt[place]) return
    this.pathSeenAt[place] = seenAt
    this.paths[place] = isPath ? 1 : 0
  }

  /** Whether the cell at a position in meters is on a path, or undefined if that isn't known. */
  pathAt(x: number, z: number): Fact<boolean> | undefined {
    const place = this.find(x, z)
    if (place === undefined || this.pathSeenAt[place] === -Infinity) return undefined
    return { value: this.paths[place] === 1, seenAt: this.pathSeenAt[place] }
  }

  /** Adds what was found out about another unit to what is known of it already. */
  seeUnit(id: number, { position, velocity, type, team, integrity }: Sighting, seenAt: number): void {
    const known = this.contacts.get(id)
    this.contacts.set(id, {
      position: newer(known?.position, position, seenAt)!,
      velocity: newer(known?.velocity, velocity ?? velocityBetween(known?.position, position, seenAt), seenAt),
      type: newer(known?.type, type, seenAt),
      team: newer(known?.team, team, seenAt),
      integrity: newerIntegrity(known?.integrity, integrity, seenAt),
    })
  }

  /** Drops units that were last seen too long ago, or out of reach. */
  forgetContacts(now: number): void {
    for (const [id, { position }] of this.contacts) {
      const { x, z } = position.value
      const isLost = confidence(position.seenAt, now, CONTACT_LASTS) === 0
      if (isLost || this.find(x, z) === undefined) this.contacts.delete(id)
    }
  }

  /** Index of the cell at a position in meters, or undefined if it is out of reach. */
  private find(x: number, z: number): number | undefined {
    const column = Math.floor(x / CELL_SIZE)
    const row = Math.floor(z / CELL_SIZE)
    const isInside =
      column >= this.originX && column < this.originX + MAP_SIDE &&
      row >= this.originZ && row < this.originZ + MAP_SIDE
    return isInside ? placeOf(column, row) : undefined
  }
}

/** The maps of all units in a game. Not saved: units start without knowing anything. */
export class LocalMaps {
  private readonly units: UnitStore
  private readonly maps = new Map<number, LocalMap>()
  private turn = 0

  constructor(units: UnitStore) {
    this.units = units
  }

  /** The map of a unit, or undefined if there is no such unit. */
  of(id: number): LocalMap | undefined {
    const unit = this.units.get(id)
    if (!unit) return undefined
    let map = this.maps.get(id)
    if (!map) this.maps.set(id, (map = new LocalMap(unit.x, unit.z)))
    return map
  }

  /** Call every frame with the seconds of game time since the start. */
  update(now: number): void {
    this.turn = (this.turn + 1) % FORGETTING_TURNS
    for (const [id, map] of this.maps) {
      const unit = this.units.get(id)
      if (!unit) {
        this.maps.delete(id)
        continue
      }
      map.moveTo(unit.x, unit.z)
      if (id % FORGETTING_TURNS === this.turn) map.forgetContacts(now)
    }
  }
}

function originFor(position: number): number {
  return Math.floor(position / CELL_SIZE) - MAP_SIDE / 2
}

function placeOf(column: number, row: number): number {
  const wrap = (cell: number) => ((cell % MAP_SIDE) + MAP_SIDE) % MAP_SIDE
  return wrap(row) * MAP_SIDE + wrap(column)
}

function newer<T>(known: Fact<T> | undefined, value: T | undefined, seenAt: number): Fact<T> | undefined {
  if (value === undefined || (known && known.seenAt > seenAt)) return known
  return { value, seenAt }
}

/** The velocity of a unit that was seen twice, unless that is too close together or too far apart to tell. */
function velocityBetween(
  before: Fact<{ x: number; z: number }> | undefined,
  { x, z }: { x: number; z: number },
  seenAt: number,
): { x: number; z: number } | undefined {
  const time = before ? seenAt - before.seenAt : 0
  if (!before || time < SIGHTINGS_APART[0] || time > SIGHTINGS_APART[1]) return undefined
  return { x: (x - before.value.x) / time, z: (z - before.value.z) / time }
}

/** Like newer(), but keeps what is known more exactly for a while, if the new range fits it. */
function newerIntegrity(
  known: Fact<IntegrityRange> | undefined,
  range: IntegrityRange | undefined,
  seenAt: number,
): Fact<IntegrityRange> | undefined {
  const isRougher =
    known && range && range.low <= known.value.low && range.high >= known.value.high &&
    range.high - range.low > known.value.high - known.value.low
  return isRougher && seenAt - known.seenAt < INTEGRITY_LASTS ? known : newer(known, range, seenAt)
}
