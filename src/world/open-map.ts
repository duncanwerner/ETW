import type { BeaconStore } from './beacons.ts'
import type { EntityStore } from './entities.ts'
import type { Heightmap } from './heightmap.ts'
import {
  DEFAULT_HEMISPHERE,
  readCurrentMap,
  writeCurrentMap,
  type GameMap,
  type Hemisphere,
} from './map-store.ts'
import type { PathMap } from './paths.ts'
import type { UnitStore } from './units.ts'
import type { ZoneStore } from './zones.ts'

/** The map being viewed or edited, together with what is known of its saved copy. */
export class OpenMap implements GameMap {
  readonly heightmap: Heightmap
  readonly entities: EntityStore
  readonly paths: PathMap
  readonly units: UnitStore
  readonly beacons: BeaconStore
  readonly zones: ZoneStore
  readonly seed: number | undefined
  private currentHemisphere: Hemisphere
  /** Counts changes to the map's own settings. */
  private settingsRevision = 0
  private savedRevision: number | undefined

  /** Takes a new map, which replaces the saved one when it is first saved. */
  constructor({ heightmap, entities, paths, units, beacons, zones, seed, hemisphere }: GameMap) {
    this.heightmap = heightmap
    this.entities = entities
    this.paths = paths
    this.units = units
    this.beacons = beacons
    this.zones = zones
    this.seed = seed
    this.currentHemisphere = hemisphere ?? DEFAULT_HEMISPHERE
  }

  get hemisphere(): Hemisphere {
    return this.currentHemisphere
  }

  set hemisphere(hemisphere: Hemisphere) {
    this.currentHemisphere = hemisphere
    this.settingsRevision++
  }

  /** Loads the saved map, if there is one. Rejects if it can't be read. */
  static async load(): Promise<OpenMap | undefined> {
    const saved = await readCurrentMap()
    return saved && new OpenMap(saved)
  }

  /** Stores the map if it changed since it was last saved. */
  async save(): Promise<void> {
    // These only ever increase, so the sum changes whenever any of them does.
    const revision =
      this.heightmap.revision + this.entities.revision + this.paths.revision + this.units.revision +
      this.beacons.revision + this.zones.revision + this.settingsRevision
    if (revision === this.savedRevision) return
    const previous = this.savedRevision
    this.savedRevision = revision
    try {
      await writeCurrentMap(this)
    } catch (error) {
      this.savedRevision = previous
      throw error
    }
  }
}
