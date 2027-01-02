/** Side length of a terrain chunk in meters. Height samples are 1m apart. */
export const CHUNK_SIZE = 64

/** Stored heights are 1/64m steps above MIN_HEIGHT, giving a range of 1024m. */
export const HEIGHT_STEP = 1 / 64
export const MIN_HEIGHT = -256
export const MAX_HEIGHT = MIN_HEIGHT + 0xffff * HEIGHT_STEP

/** Height of the sea surface in meters. Ground heights are relative to it. */
export const SEA_LEVEL = 0

const MAX_RAW_HEIGHT = 0xffff

/** A rectangle of height samples, including both ends. */
export interface Region {
  x0: number
  z0: number
  x1: number
  z1: number
}

/** The smallest region containing both. */
export function unionRegions(a: Region, b: Region): Region {
  return {
    x0: Math.min(a.x0, b.x0),
    z0: Math.min(a.z0, b.z0),
    x1: Math.max(a.x1, b.x1),
    z1: Math.max(a.z1, b.z1),
  }
}

/** Converts meters to the stored form, limited to the range it can hold. */
export function encodeHeight(height: number): number {
  return Math.min(Math.max(Math.round((height - MIN_HEIGHT) / HEIGHT_STEP), 0), MAX_RAW_HEIGHT)
}

/**
 * Terrain heights for one map, in meters. The map spans x in [0, width] and
 * z in [0, depth], with y up.
 *
 * Samples live in one array covering the bounding rectangle, so chunks share
 * their edge samples and can never disagree along a seam. Non-rectangular maps
 * are described by which chunks are present.
 */
export class Heightmap {
  readonly chunksX: number
  readonly chunksZ: number
  readonly width: number
  readonly depth: number
  /** Samples per row: one more than the width, to close the far edge. */
  readonly stride: number
  readonly rows: number
  /** Encoded samples, row by row along z. Call commit() after changing them. */
  readonly raw: Uint16Array<ArrayBuffer>
  /** Lowest and highest point of each chunk, in meters. */
  readonly chunkMin: Float32Array
  readonly chunkMax: Float32Array
  /** Increases with every change to the heights, so saving knows when to run. */
  revision = 0
  private readonly present: Uint8Array

  constructor(chunksX: number, chunksZ: number, isPresent: (cx: number, cz: number) => boolean) {
    this.chunksX = chunksX
    this.chunksZ = chunksZ
    this.width = chunksX * CHUNK_SIZE
    this.depth = chunksZ * CHUNK_SIZE
    this.stride = this.width + 1
    this.rows = this.depth + 1
    this.raw = new Uint16Array(this.stride * this.rows)
    this.chunkMin = new Float32Array(chunksX * chunksZ)
    this.chunkMax = new Float32Array(chunksX * chunksZ)
    this.present = new Uint8Array(chunksX * chunksZ)
    for (let cz = 0; cz < chunksZ; cz++) {
      for (let cx = 0; cx < chunksX; cx++) {
        this.present[cz * chunksX + cx] = isPresent(cx, cz) ? 1 : 0
      }
    }
  }

  hasChunk(cx: number, cz: number): boolean {
    return (
      cx >= 0 && cz >= 0 && cx < this.chunksX && cz < this.chunksZ &&
      this.present[cz * this.chunksX + cx] === 1
    )
  }

  /** The lowest and highest ground on the map, in meters. */
  heightRange(): { lowest: number; highest: number } {
    let lowest = Infinity
    let highest = -Infinity
    for (const height of this.chunkMin) lowest = Math.min(lowest, height)
    for (const height of this.chunkMax) highest = Math.max(highest, height)
    return { lowest, highest }
  }

  /** Whether a position in meters lies on the map. */
  contains(x: number, z: number): boolean {
    return this.hasChunk(Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE))
  }

  /** Sets every sample, then refreshes the chunk bounds. */
  fill(height: (x: number, z: number) => number): void {
    for (let z = 0, i = 0; z < this.rows; z++) {
      for (let x = 0; x < this.stride; x++, i++) {
        this.raw[i] = encodeHeight(height(x, z))
      }
    }
    this.commit({ x0: 0, z0: 0, x1: this.stride - 1, z1: this.rows - 1 })
  }

  /** Replaces every sample with previously stored ones. */
  load(raw: Uint16Array): void {
    if (raw.length !== this.raw.length) {
      throw new Error(`Expected ${this.raw.length} height samples, got ${raw.length}`)
    }
    this.raw.set(raw)
    this.commit({ x0: 0, z0: 0, x1: this.stride - 1, z1: this.rows - 1 })
  }

  /**
   * Ground height in meters at any position, clamped to the map's bounding
   * rectangle. Interpolates across the same triangles the renderer draws, so
   * objects placed at this height sit exactly on the visible surface.
   */
  heightAt(x: number, z: number): number {
    x = Math.min(Math.max(x, 0), this.width)
    z = Math.min(Math.max(z, 0), this.depth)
    const ix = Math.min(Math.floor(x), this.width - 1)
    const iz = Math.min(Math.floor(z), this.depth - 1)
    const fx = x - ix
    const fz = z - iz
    const i = iz * this.stride + ix
    const h10 = this.raw[i + 1]
    const h01 = this.raw[i + this.stride]
    let raw: number
    if (fx + fz <= 1) {
      const h00 = this.raw[i]
      raw = h00 + fx * (h10 - h00) + fz * (h01 - h00)
    } else {
      const h11 = this.raw[i + this.stride + 1]
      raw = h11 + (1 - fx) * (h01 - h11) + (1 - fz) * (h10 - h11)
    }
    return raw * HEIGHT_STEP + MIN_HEIGHT
  }

  /** Records that samples in a region changed, refreshing everything derived. */
  commit({ x0, z0, x1, z1 }: Region): void {
    // Samples on a chunk's edge also belong to the chunk before it.
    const first = (start: number) => Math.max(Math.ceil(start / CHUNK_SIZE) - 1, 0)
    const last = (end: number, count: number) => Math.min(Math.floor(end / CHUNK_SIZE), count - 1)
    for (let cz = first(z0); cz <= last(z1, this.chunksZ); cz++) {
      for (let cx = first(x0); cx <= last(x1, this.chunksX); cx++) this.updateChunkBounds(cx, cz)
    }
    this.revision++
  }

  /**
   * The most that a chunk is off in meters, if only every so many samples are
   * drawn. Triangles are split as in heightAt().
   */
  coarseError(cx: number, cz: number, spacing: number): number {
    const { raw, stride } = this
    let most = 0
    for (let z = 0; z < CHUNK_SIZE; z += spacing) {
      for (let x = 0; x < CHUNK_SIZE; x += spacing) {
        const i = (cz * CHUNK_SIZE + z) * stride + cx * CHUNK_SIZE + x
        const h00 = raw[i]
        const h10 = raw[i + spacing]
        const h01 = raw[i + spacing * stride]
        const h11 = raw[i + spacing * stride + spacing]
        for (let dz = 0; dz <= spacing; dz++) {
          for (let dx = 0; dx <= spacing; dx++) {
            const drawn = dx + dz <= spacing
              ? h00 + (dx * (h10 - h00) + dz * (h01 - h00)) / spacing
              : h11 + ((spacing - dx) * (h01 - h11) + (spacing - dz) * (h10 - h11)) / spacing
            most = Math.max(most, Math.abs(drawn - raw[i + dz * stride + dx]))
          }
        }
      }
    }
    return most * HEIGHT_STEP
  }

  private updateChunkBounds(cx: number, cz: number): void {
    let min = MAX_RAW_HEIGHT
    let max = 0
    for (let z = 0; z <= CHUNK_SIZE; z++) {
      const row = (cz * CHUNK_SIZE + z) * this.stride + cx * CHUNK_SIZE
      for (let x = 0; x <= CHUNK_SIZE; x++) {
        const h = this.raw[row + x]
        if (h < min) min = h
        if (h > max) max = h
      }
    }
    const c = cz * this.chunksX + cx
    this.chunkMin[c] = min * HEIGHT_STEP + MIN_HEIGHT
    this.chunkMax[c] = max * HEIGHT_STEP + MIN_HEIGHT
  }
}
