/** What all beacons with the same name have in common. */
export interface BeaconType {
  /** Identifies the type in saved maps. Renaming one orphans saved beacons. */
  name: string
  /** Stands for it in lists and on maps. */
  symbol: string
}

export const BEACON_TYPES: readonly BeaconType[] = [
  { name: 'goal', symbol: '★' },
  { name: 'spawn point', symbol: '▲' },
  { name: 'waypoint', symbol: '◆' },
  { name: 'gather point', symbol: '■' },
]

/** Includes types that a map uses but the game no longer has. */
export function beaconType(name: string): BeaconType {
  return BEACON_TYPES.find((type) => type.name === name) ?? { name, symbol: '?' }
}

/**
 * A place that means something to a team. Its members always know about it, and
 * nobody else ever does. It isn't a thing: it blocks nothing and can't be seen or
 * damaged. The flags on the map are only for the player.
 */
export interface Beacon {
  /** Name of its type. */
  type: string
  team: string
  /** Position in meters. */
  x: number
  z: number
}

/** The beacons on a map. Those that it starts with are saved, and games can add more. */
export class BeaconStore {
  /** Increases with every change, so saving and drawing know when to run. */
  revision = 0
  private readonly beacons = new Map<number, Beacon>()
  private nextId = 1

  get count(): number {
    return this.beacons.size
  }

  get(id: number): Readonly<Beacon> | undefined {
    return this.beacons.get(id)
  }

  entries(): IterableIterator<[number, Readonly<Beacon>]> {
    return this.beacons.entries()
  }

  /** Adds a beacon and returns its id. */
  add({ type, team, x, z }: Beacon): number {
    const id = this.nextId++
    this.beacons.set(id, { type, team, x, z })
    this.revision++
    return id
  }

  /** Puts back a removed beacon under the id it had. */
  restore(id: number, beacon: Readonly<Beacon>): void {
    if (id >= this.nextId || this.beacons.has(id)) throw new Error(`Cannot restore beacon ${id}`)
    this.beacons.set(id, { ...beacon })
    this.revision++
  }

  remove(id: number): Beacon | undefined {
    const beacon = this.beacons.get(id)
    if (this.beacons.delete(id)) this.revision++
    return beacon
  }

  /** The id of a beacon like this one, such as the same one in a copy of a map. */
  findMatch({ type, team, x, z }: Beacon): number | undefined {
    for (const [id, beacon] of this.beacons) {
      if (beacon.x === x && beacon.z === z && beacon.type === type && beacon.team === team) return id
    }
    return undefined
  }

  /** Copies of all beacons. Ids are not kept. */
  toSaved(): Beacon[] {
    return Array.from(this.beacons.values(), (beacon) => ({ ...beacon }))
  }

  static fromSaved(saved: readonly Beacon[]): BeaconStore {
    const store = new BeaconStore()
    for (const beacon of saved) store.add(beacon)
    return store
  }
}

/** A beacon as a member of its team knows it: which way and how far, at any distance. */
export interface KnownBeacon {
  id: number
  type: string
  /** In radians clockwise from north, from 0 up to a full turn. */
  heading: number
  /** In meters. */
  distance: number
}

/** All beacons that a unit knows, nearest first. */
export function beaconsKnownTo(
  beacons: BeaconStore,
  unit: { team: string; x: number; z: number },
): KnownBeacon[] {
  const known: KnownBeacon[] = []
  for (const [id, { type, team, x, z }] of beacons.entries()) {
    if (team !== unit.team) continue
    const dx = x - unit.x
    const dz = z - unit.z
    const heading = (Math.atan2(dx, -dz) + 2 * Math.PI) % (2 * Math.PI)
    known.push({ id, type, heading, distance: Math.hypot(dx, dz) })
  }
  return known.sort((a, b) => a.distance - b.distance)
}
