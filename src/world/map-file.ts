import type { SavedEntities } from './entities.ts'
import { CHUNK_SIZE } from './heightmap.ts'
import { fromSavedMap, toSavedMap, type GameMap, type Hemisphere } from './map-store.ts'
import { MAX_SEED } from './maps.ts'
import type { Beacon } from './beacons.ts'
import type { Unit } from './units.ts'
import { MIN_CORNERS, type Zone } from './zones.ts'

// A map file is gzip data holding one line of JSON (the header), followed by
// the raw height samples as 16-bit integers. If there are entities, the type
// index of each follows as 16-bit integers, then one array of 32-bit floats per
// field. If there are paths, one byte per square meter follows. Everything is little-endian. All platforms that run browsers are too,
// so the numbers are copied as they are.

const FILE_TYPE = 'tower-defense-map'
const MAX_CHUNKS_PER_SIDE = 64
const MAX_ENTITIES = 1_000_000

interface Header {
  type: typeof FILE_TYPE
  format: 1
  chunksX: number
  chunksZ: number
  /** One character per chunk, row by row: 1 where the chunk exists. */
  present: string
  seed?: number
  hemisphere?: Hemisphere
  /** Missing from files exported before entities existed. */
  entities?: EntityHeader
  /** Whether the file has paths. */
  paths?: boolean
  units?: Unit[]
  beacons?: Beacon[]
  zones?: Zone[]
}

interface EntityHeader {
  count: number
  types: string[]
  /** Names of the fields, in the order their values are stored. */
  fields: string[]
}

export async function encodeMapFile(map: GameMap): Promise<Blob> {
  const { format, chunksX, chunksZ, present, raw, seed, hemisphere, entities, paths, units, beacons, zones } = toSavedMap(map)
  const header: Header = {
    type: FILE_TYPE,
    format,
    chunksX,
    chunksZ,
    present: present.join(''),
    seed,
    hemisphere,
    entities: entities && {
      count: entities.type.length,
      types: entities.types,
      fields: Object.keys(entities.fields),
    },
    paths: paths && true,
    units,
    beacons,
    zones,
  }
  const entityData = entities ? [entities.type, ...Object.values(entities.fields)] : []
  const content = new Blob([JSON.stringify(header), '\n', raw, ...entityData, ...(paths ? [paths] : [])])
  return new Response(content.stream().pipeThrough(new CompressionStream('gzip'))).blob()
}

/** Reads an exported map. Throws a readable error if the file isn't valid. */
export async function decodeMapFile(file: Blob): Promise<GameMap> {
  let bytes: Uint8Array<ArrayBuffer>
  let header: unknown
  let headerEnd: number
  try {
    const stream = file.stream().pipeThrough(new DecompressionStream('gzip'))
    bytes = new Uint8Array(await new Response(stream).arrayBuffer())
    headerEnd = bytes.indexOf(0x0a)
    header = JSON.parse(new TextDecoder().decode(bytes.subarray(0, Math.max(headerEnd, 0))))
  } catch {
    throw new Error('This is not a map file, or it is damaged')
  }
  if (!isHeader(header)) throw new Error('This map file has an unsupported format')

  let position = headerEnd + 1
  /** Copies the next part of the file, which also aligns it for typed arrays. */
  const take = (length: number) => {
    const part = bytes.slice(position, (position += length))
    if (part.byteLength !== length) throw new Error('This map file is incomplete')
    return part.buffer
  }
  const samples = (header.chunksX * CHUNK_SIZE + 1) * (header.chunksZ * CHUNK_SIZE + 1)
  const raw = new Uint16Array(take(samples * 2))
  const entities = header.entities && readEntities(header.entities, take)
  const squares = header.chunksX * CHUNK_SIZE * header.chunksZ * CHUNK_SIZE
  const paths = header.paths ? new Uint8Array(take(squares)) : undefined
  if (position !== bytes.length) throw new Error('This map file has unexpected data at the end')
  return fromSavedMap({
    format: header.format,
    chunksX: header.chunksX,
    chunksZ: header.chunksZ,
    present: Uint8Array.from(header.present, Number),
    raw,
    seed: header.seed,
    hemisphere: header.hemisphere,
    entities,
    paths,
    units: header.units,
    beacons: header.beacons,
    zones: header.zones,
  })
}

function readEntities(
  { count, types, fields }: EntityHeader,
  take: (length: number) => ArrayBuffer,
): SavedEntities {
  const type = new Uint16Array(take(count * 2))
  const values = fields.map((name) => [name, new Float32Array(take(count * 4))] as const)
  const isValid =
    type.every((index) => index < types.length) &&
    values.every(([, numbers]) => numbers.every(Number.isFinite))
  if (!isValid) throw new Error('This map file has damaged entities')
  return { types, type, fields: Object.fromEntries(values) }
}

function isHeader(value: unknown): value is Header {
  if (typeof value !== 'object' || value === null) return false
  const { type, format, chunksX, chunksZ, present, seed, hemisphere, entities, paths, units, beacons, zones } =
    value as Record<string, unknown>
  const isSide = (side: unknown): side is number =>
    Number.isInteger(side) && Number(side) >= 1 && Number(side) <= MAX_CHUNKS_PER_SIDE
  const isSeed = (seed: unknown) =>
    Number.isInteger(seed) && Number(seed) >= 0 && Number(seed) <= MAX_SEED
  return (
    type === FILE_TYPE && format === 1 &&
    isSide(chunksX) && isSide(chunksZ) &&
    typeof present === 'string' && /^[01]*$/.test(present) && present.length === chunksX * chunksZ &&
    (seed === undefined || isSeed(seed)) &&
    (hemisphere === undefined || hemisphere === 'northern' || hemisphere === 'southern') &&
    (entities === undefined || isEntityHeader(entities)) &&
    (paths === undefined || typeof paths === 'boolean') &&
    (units === undefined || (Array.isArray(units) && units.every(isUnit))) &&
    (beacons === undefined || (Array.isArray(beacons) && beacons.every(isBeacon))) &&
    (zones === undefined || (Array.isArray(zones) && zones.every(isZone)))
  )
}

function isUnit(value: unknown): value is Unit {
  if (typeof value !== 'object' || value === null) return false
  const { type, team, x, z, heading, integrity, status, lamp, speed } = value as Record<string, unknown>
  return (
    typeof type === 'string' && typeof team === 'string' &&
    [x, z, heading, integrity, status].every(Number.isFinite) &&
    // Missing in older files.
    (lamp === undefined || typeof lamp === 'boolean') &&
    (speed === undefined || Number.isFinite(speed))
  )
}

function isBeacon(value: unknown): value is Beacon {
  if (typeof value !== 'object' || value === null) return false
  const { type, team, x, z } = value as Record<string, unknown>
  return typeof type === 'string' && typeof team === 'string' && Number.isFinite(x) && Number.isFinite(z)
}

function isZone(value: unknown): value is Zone {
  if (typeof value !== 'object' || value === null) return false
  const { team, x, z, corners } = value as Record<string, unknown>
  const isPoint = (point: unknown) =>
    typeof point === 'object' && point !== null &&
    Number.isFinite((point as Record<string, unknown>).x) && Number.isFinite((point as Record<string, unknown>).z)
  return (
    typeof team === 'string' && isPoint({ x, z }) &&
    Array.isArray(corners) && corners.length >= MIN_CORNERS && corners.every(isPoint)
  )
}

function isEntityHeader(value: unknown): value is EntityHeader {
  if (typeof value !== 'object' || value === null) return false
  const { count, types, fields } = value as Record<string, unknown>
  const isNames = (names: unknown) =>
    Array.isArray(names) && names.length <= 1000 && names.every((name) => typeof name === 'string')
  return (
    Number.isInteger(count) && Number(count) >= 0 && Number(count) <= MAX_ENTITIES &&
    isNames(types) && isNames(fields)
  )
}
