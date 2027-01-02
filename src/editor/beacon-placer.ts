import type { BeaconStore } from '../world/beacons.ts'
import type { History } from './history.ts'
import type { Point } from './sculptor.ts'

export interface BeaconSettings {
  /** Name of the beacon type to place. */
  type: string
  team: string
}

const BYTES_PER_BEACON = 200

/** Places single beacons, which can go anywhere on the map. */
export class BeaconPlacer {
  private readonly beacons: BeaconStore
  private readonly history: History
  /** The beacon being placed, until the pointer is released. */
  private placing: number | undefined

  constructor({ beacons }: { beacons: BeaconStore }, history: History) {
    this.beacons = beacons
    this.history = history
  }

  /** Places a beacon, which can still be moved. */
  place({ type, team }: BeaconSettings, { x, z }: Point): void {
    this.placing = this.beacons.add({ type, team, x, z })
  }

  /** Moves the beacon being placed. */
  moveTo({ x, z }: Point): void {
    const id = this.placing
    const beacon = id && this.beacons.get(id)
    if (!id || !beacon || (beacon.x === x && beacon.z === z)) return
    this.beacons.remove(id)
    this.beacons.restore(id, { ...beacon, x, z })
  }

  /** Finishes placing and makes it undoable. */
  finish(): void {
    const { beacons, placing: id } = this
    const beacon = id && beacons.get(id)
    this.placing = undefined
    if (!id || !beacon) return
    const placed = { ...beacon }
    this.history.push({
      bytes: BYTES_PER_BEACON,
      undo: () => {
        beacons.remove(id)
        return undefined // No heights change.
      },
      redo: () => {
        beacons.restore(id, placed)
        return undefined
      },
    })
  }
}
