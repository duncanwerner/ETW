import { MIN_CORNERS, zoneFrom, type Point, type ZoneStore } from '../world/zones.ts'
import type { History } from './history.ts'

export interface ZoneSettings {
  team: string
}

const BYTES_PER_ZONE = 400

/** Draws the outline of a zone corner by corner. It is only on the map once it is finished. */
export class ZoneDrawer {
  /** The corners so far, in meters. */
  corners: readonly Point[] = []
  private readonly zones: ZoneStore
  private readonly history: History

  constructor({ zones }: { zones: ZoneStore }, history: History) {
    this.zones = zones
    this.history = history
  }

  get canFinish(): boolean {
    return this.corners.length >= MIN_CORNERS
  }

  add({ x, z }: Point): void {
    this.corners = [...this.corners, { x, z }]
  }

  /** Takes back the last corner. */
  removeLast(): void {
    this.corners = this.corners.slice(0, -1)
  }

  cancel(): void {
    this.corners = []
  }

  /** Puts the zone on the map, if there are enough corners. */
  finish({ team }: ZoneSettings): void {
    if (!this.canFinish) return
    const { zones } = this
    const zone = zoneFrom(team, this.corners)
    this.corners = []
    const id = zones.add(zone)
    this.history.push({
      bytes: BYTES_PER_ZONE,
      undo: () => {
        zones.remove(id)
        return undefined // No heights change.
      },
      redo: () => {
        zones.restore(id, zone)
        return undefined
      },
    })
  }
}
