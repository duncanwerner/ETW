import { BeaconStore, type Beacon } from './beacons.ts'
import { EntityStore, type SavedEntities } from './entities.ts'
import { Heightmap } from './heightmap.ts'
import { PathMap } from './paths.ts'
import { UnitStore, type Unit } from './units.ts'
import { ZoneStore, type Zone } from './zones.ts'

/** Decides whether the sun passes through the south or the north at noon. */
export type Hemisphere = 'northern' | 'southern'

export const DEFAULT_HEMISPHERE: Hemisphere = 'southern'

/** A map with the details that belong to it. */
export interface GameMap {
  heightmap: Heightmap
  entities: EntityStore
  paths: PathMap
  units: UnitStore
  beacons: BeaconStore
  zones: ZoneStore
  /** The seed of the original terrain, before any edits. Unknown for older maps. */
  seed?: number
  /** Missing means DEFAULT_HEMISPHERE. */
  hemisphere?: Hemisphere
}

/**
 * A complete map as stored in IndexedDB. Self-contained, so changing the map
 * shapes or the generator never affects terrain that is already saved.
 */
export interface SavedMap {
  /** Bump when the layout or the height encoding changes. */
  format: 1
  chunksX: number
  chunksZ: number
  /** One byte per chunk, row by row: 1 where the chunk exists. */
  present: Uint8Array<ArrayBuffer>
  raw: Uint16Array<ArrayBuffer>
  seed?: number
  hemisphere?: Hemisphere
  /** Missing from maps saved before entities existed. */
  entities?: SavedEntities
  /** Amounts of a PathMap. Missing if there are no paths. */
  paths?: Uint8Array<ArrayBuffer>
  /** Missing if there are none. */
  units?: Unit[]
  /** Missing if there are none. */
  beacons?: Beacon[]
  /** Missing if there are none. */
  zones?: Zone[]
}

const DATABASE = 'tower-defense'
const STORE = 'maps'
const CURRENT = 'current'

export function toSavedMap({ heightmap, entities, paths, units, beacons, zones, seed, hemisphere }: GameMap): SavedMap {
  const { chunksX, chunksZ, raw } = heightmap
  const present = new Uint8Array(chunksX * chunksZ)
  for (let i = 0; i < present.length; i++) {
    present[i] = heightmap.hasChunk(i % chunksX, Math.floor(i / chunksX)) ? 1 : 0
  }
  return {
    format: 1, chunksX, chunksZ, present, raw, seed, hemisphere,
    entities: entities.toSaved(),
    ...(paths.isEmpty ? {} : { paths: paths.amounts }),
    ...(units.count ? { units: units.toSaved() } : {}),
    ...(beacons.count ? { beacons: beacons.toSaved() } : {}),
    ...(zones.count ? { zones: zones.toSaved() } : {}),
  }
}

export function fromSavedMap(saved: SavedMap): GameMap {
  if (saved.format !== 1) throw new Error(`Unsupported saved map format: ${saved.format}`)
  const { chunksX, chunksZ, present, raw, seed, hemisphere } = saved
  const heightmap = new Heightmap(chunksX, chunksZ, (cx, cz) => present[cz * chunksX + cx] === 1)
  heightmap.load(raw)
  const entities = saved.entities
    ? EntityStore.fromSaved(heightmap, saved.entities)
    : new EntityStore(heightmap)
  const paths = new PathMap(heightmap)
  if (saved.paths) paths.load(saved.paths)
  const units = UnitStore.fromSaved(heightmap, saved.units ?? [])
  const beacons = BeaconStore.fromSaved(saved.beacons ?? [])
  const zones = ZoneStore.fromSaved(saved.zones ?? [])
  return { heightmap, entities, paths, units, beacons, zones, seed, hemisphere }
}

/** Makes a separate copy of a map, so that changing either leaves the other alone. */
export function copyMap(map: GameMap): GameMap {
  // One step or the other copies whatever can change.
  return fromSavedMap(toSavedMap(map))
}

/** Reads the current map, or undefined if none was ever saved. */
export async function readCurrentMap(): Promise<GameMap | undefined> {
  const saved = await read(CURRENT)
  return saved && fromSavedMap(saved)
}

export async function writeCurrentMap(map: GameMap): Promise<void> {
  const database = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE, 'readwrite')
    const store = transaction.objectStore(STORE)
    // Removes maps left by earlier versions, which kept one per shape. If the
    // write fails, this is rolled back with it.
    store.clear()
    store.put(toSavedMap(map), CURRENT)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error)
    transaction.commit() // Improves the odds of finishing if the page is closing.
  })
}

async function read(key: string): Promise<SavedMap | undefined> {
  const database = await openDatabase()
  return new Promise((resolve, reject) => {
    const request = database.transaction(STORE).objectStore(STORE).get(key)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

let connection: Promise<IDBDatabase> | undefined

function openDatabase(): Promise<IDBDatabase> {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      connection = undefined // Allow a retry.
      reject(request.error)
    }
  })
  return connection
}
