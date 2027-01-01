import { fromSavedMap, toSavedMap, type GameMap } from './map-store.ts'
import { MAX_SEED } from './maps.ts'

// A map file is gzip data holding one line of JSON (the header), followed by
// the raw height samples as little-endian 16-bit integers. All platforms that
// run browsers are little-endian, so the samples are copied as they are.

const FILE_TYPE = 'tower-defense-map'
const MAX_CHUNKS_PER_SIDE = 64

interface Header {
  type: typeof FILE_TYPE
  format: 1
  chunksX: number
  chunksZ: number
  /** One character per chunk, row by row: 1 where the chunk exists. */
  present: string
  seed?: number
}

export async function encodeMapFile(map: GameMap): Promise<Blob> {
  const { format, chunksX, chunksZ, present, raw, seed } = toSavedMap(map)
  const header: Header = {
    type: FILE_TYPE,
    format,
    chunksX,
    chunksZ,
    present: present.join(''),
    seed,
  }
  const content = new Blob([JSON.stringify(header), '\n', raw])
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

  const samples = bytes.slice(headerEnd + 1)
  if (samples.byteLength % 2 !== 0) throw new Error('This map file is incomplete')
  return fromSavedMap({
    format: header.format,
    chunksX: header.chunksX,
    chunksZ: header.chunksZ,
    present: Uint8Array.from(header.present, Number),
    raw: new Uint16Array(samples.buffer),
    seed: header.seed,
  })
}

function isHeader(value: unknown): value is Header {
  if (typeof value !== 'object' || value === null) return false
  const { type, format, chunksX, chunksZ, present, seed } = value as Record<string, unknown>
  const isSide = (side: unknown): side is number =>
    Number.isInteger(side) && Number(side) >= 1 && Number(side) <= MAX_CHUNKS_PER_SIDE
  const isSeed = (seed: unknown) =>
    Number.isInteger(seed) && Number(seed) >= 0 && Number(seed) <= MAX_SEED
  return (
    type === FILE_TYPE && format === 1 &&
    isSide(chunksX) && isSide(chunksZ) &&
    typeof present === 'string' && /^[01]*$/.test(present) && present.length === chunksX * chunksZ &&
    (seed === undefined || isSeed(seed))
  )
}
