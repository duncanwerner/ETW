import type { EntityStore } from './entities.ts'
import type { Heightmap } from './heightmap.ts'
import { readCurrentMap, writeCurrentMap, type GameMap } from './map-store.ts'

/** The map being viewed or edited, together with what is known of its saved copy. */
export class OpenMap implements GameMap {
  readonly heightmap: Heightmap
  readonly entities: EntityStore
  readonly seed: number | undefined
  private savedRevision: number | undefined

  /** Takes a new map, which replaces the saved one when it is first saved. */
  constructor({ heightmap, entities, seed }: GameMap) {
    this.heightmap = heightmap
    this.entities = entities
    this.seed = seed
  }

  /** Loads the saved map, if there is one. Rejects if it can't be read. */
  static async load(): Promise<OpenMap | undefined> {
    const saved = await readCurrentMap()
    return saved && new OpenMap(saved)
  }

  /** Stores the map if it changed since it was last saved. */
  async save(): Promise<void> {
    // Both only ever increase, so the sum changes whenever either does.
    const revision = this.heightmap.revision + this.entities.revision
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
