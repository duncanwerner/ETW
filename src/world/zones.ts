export interface Point {
  x: number
  z: number
}

/**
 * An area where only its team may build. Like a beacon it isn't a thing: it
 * blocks nothing, and units know nothing of it.
 */
export interface Zone {
  team: string
  /** Position of the middle in meters. Moving a zone only changes this. */
  x: number
  z: number
  /** Corners of a polygon in order, relative to the middle. */
  corners: readonly Readonly<Point>[]
}

/** The fewest corners that enclose an area. */
export const MIN_CORNERS = 3

/** Makes a zone from corners in meters on the map. */
export function zoneFrom(team: string, corners: readonly Point[]): Zone {
  const middle = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2
  const x = middle(corners.map((corner) => corner.x))
  const z = middle(corners.map((corner) => corner.z))
  return { team, x, z, corners: corners.map((corner) => ({ x: corner.x - x, z: corner.z - z })) }
}

/** The corners of a zone in meters on the map. */
export function cornersOf({ x, z, corners }: Readonly<Zone>): Point[] {
  return corners.map((corner) => ({ x: corner.x + x, z: corner.z + z }))
}

/** The zone with one of its corners elsewhere. The others stay where they are. */
export function withCornerAt(zone: Readonly<Zone>, corner: number, { x, z }: Point): Zone {
  return zoneFrom(zone.team, cornersOf(zone).with(corner, { x, z }))
}

/** The zone without one of its corners, or undefined if too few would be left. */
export function withoutCorner(zone: Readonly<Zone>, corner: number): Zone | undefined {
  return zone.corners.length > MIN_CORNERS ? zoneFrom(zone.team, cornersOf(zone).toSpliced(corner, 1)) : undefined
}

/** Where sides cross, areas that are enclosed twice are outside, as they are drawn. */
export function isInZone({ x, z, corners }: Readonly<Zone>, at: Point): boolean {
  const [px, pz] = [at.x - x, at.z - z]
  let isInside = false
  corners.forEach((b, i) => {
    const a = corners.at(i - 1)!
    // Counts the sides to the east of the point.
    if (a.z > pz !== b.z > pz && px < a.x + ((pz - a.z) / (b.z - a.z)) * (b.x - a.x)) isInside = !isInside
  })
  return isInside
}

/** In square meters, for zones whose sides don't cross. */
export function zoneArea({ corners }: Readonly<Zone>): number {
  const doubled = corners.reduce((sum, b, i) => {
    const a = corners.at(i - 1)!
    return sum + a.x * b.z - b.x * a.z
  }, 0)
  return Math.abs(doubled) / 2
}

/** The zones on a map. They may overlap. */
export class ZoneStore {
  /** Increases with every change, so saving and drawing know when to run. */
  revision = 0
  private readonly zones = new Map<number, Zone>()
  private nextId = 1

  get count(): number {
    return this.zones.size
  }

  get(id: number): Readonly<Zone> | undefined {
    return this.zones.get(id)
  }

  entries(): IterableIterator<[number, Readonly<Zone>]> {
    return this.zones.entries()
  }

  /** Adds a zone and returns its id. */
  add(zone: Readonly<Zone>): number {
    const id = this.nextId++
    this.zones.set(id, copy(zone))
    this.revision++
    return id
  }

  /** Puts back a removed zone under the id it had. */
  restore(id: number, zone: Readonly<Zone>): void {
    if (id >= this.nextId || this.zones.has(id)) throw new Error(`Cannot restore zone ${id}`)
    this.zones.set(id, copy(zone))
    this.revision++
  }

  remove(id: number): Zone | undefined {
    const zone = this.zones.get(id)
    if (this.zones.delete(id)) this.revision++
    return zone
  }

  /** The id of the smallest zone around a place, so that one inside another can be found. */
  findAt(at: Point): number | undefined {
    let found: { id: number; area: number } | undefined
    for (const [id, zone] of this.zones) {
      const area = zoneArea(zone)
      if (isInZone(zone, at) && (!found || area < found.area)) found = { id, area }
    }
    return found?.id
  }

  /** The id of a zone like this one, such as the same one in a copy of a map. */
  findMatch({ team, x, z, corners }: Readonly<Zone>): number | undefined {
    for (const [id, zone] of this.zones) {
      if (
        zone.team === team && zone.x === x && zone.z === z && zone.corners.length === corners.length &&
        zone.corners.every((corner, i) => corner.x === corners[i].x && corner.z === corners[i].z)
      ) return id
    }
    return undefined
  }

  /** Copies of all zones. Ids are not kept. */
  toSaved(): Zone[] {
    return Array.from(this.zones.values(), copy)
  }

  static fromSaved(saved: readonly Zone[]): ZoneStore {
    const store = new ZoneStore()
    for (const zone of saved) store.add(zone)
    return store
  }
}

function copy({ team, x, z, corners }: Readonly<Zone>): Zone {
  return { team, x, z, corners: corners.map((corner) => ({ x: corner.x, z: corner.z })) }
}
