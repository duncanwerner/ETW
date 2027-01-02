import { CHUNK_SIZE, type Heightmap, type Region } from '../world/heightmap.ts'

/** Meters between the corners of the ground mesh, from fine to coarse. Each must divide a chunk. */
export const TERRAIN_SPACINGS = [1, 2, 4] as const
export type TerrainSpacing = (typeof TERRAIN_SPACINGS)[number]

/** Coarser ground may be off by this many pixels on the screen. */
const TOLERANCE = 1

/** Chooses how finely to draw each chunk: as coarse as it can be without showing. */
export class TerrainLevels {
  private readonly heightmap: Heightmap
  /** For each chunk, how far off each spacing is in meters. */
  private readonly errors: Float32Array
  private readonly spacings: Uint8Array

  constructor(heightmap: Heightmap) {
    this.heightmap = heightmap
    const count = heightmap.chunksX * heightmap.chunksZ
    this.errors = new Float32Array(count * TERRAIN_SPACINGS.length)
    this.spacings = new Uint8Array(count).fill(1)
    this.updateGround({ x0: 0, z0: 0, x1: heightmap.width, z1: heightmap.depth })
  }

  /** Call when height samples changed. */
  updateGround({ x0, z0, x1, z1 }: Region): void {
    const { heightmap, errors } = this
    // Samples on a chunk's edge also belong to the chunk before it.
    const first = (start: number) => Math.max(Math.ceil(start / CHUNK_SIZE) - 1, 0)
    const last = (end: number, count: number) => Math.min(Math.floor(end / CHUNK_SIZE), count - 1)
    for (let cz = first(z0); cz <= last(z1, heightmap.chunksZ); cz++) {
      for (let cx = first(x0); cx <= last(x1, heightmap.chunksX); cx++) {
        if (!heightmap.hasChunk(cx, cz)) continue
        const at = (cz * heightmap.chunksX + cx) * TERRAIN_SPACINGS.length
        TERRAIN_SPACINGS.forEach((spacing, i) => (errors[at + i] = heightmap.coarseError(cx, cz, spacing)))
      }
    }
  }

  /** Call when the view changed. Takes the height of a pixel as a share of its distance. */
  choose(eye: { x: number; y: number; z: number }, pixelSize: number): void {
    const { chunksX, chunksZ, chunkMin, chunkMax } = this.heightmap
    const outside = (at: number, min: number, max: number) => Math.max(min - at, at - max, 0)
    for (let cz = 0, index = 0; cz < chunksZ; cz++) {
      for (let cx = 0; cx < chunksX; cx++, index++) {
        // To the nearest part of the chunk.
        const distance = Math.hypot(
          outside(eye.x, cx * CHUNK_SIZE, (cx + 1) * CHUNK_SIZE),
          outside(eye.y, chunkMin[index], chunkMax[index]),
          outside(eye.z, cz * CHUNK_SIZE, (cz + 1) * CHUNK_SIZE),
        )
        this.spacings[index] = this.coarsest(index, distance * pixelSize * TOLERANCE)
      }
    }
  }

  spacingAt(cx: number, cz: number): TerrainSpacing {
    return this.spacings[cz * this.heightmap.chunksX + cx] as TerrainSpacing
  }

  /**
   * The spacing along the west, east, north and south edges of a chunk. Where
   * two chunks meet, both use the coarser one, so that there are no gaps.
   */
  edgesOf(cx: number, cz: number): [number, number, number, number] {
    const own = this.spacingAt(cx, cz)
    const shared = (x: number, z: number) =>
      this.heightmap.hasChunk(x, z) ? Math.max(own, this.spacingAt(x, z)) : own
    return [shared(cx - 1, cz), shared(cx + 1, cz), shared(cx, cz - 1), shared(cx, cz + 1)]
  }

  private coarsest(index: number, allowed: number): TerrainSpacing {
    for (let i = TERRAIN_SPACINGS.length - 1; i > 0; i--) {
      if (this.errors[index * TERRAIN_SPACINGS.length + i] <= allowed) return TERRAIN_SPACINGS[i]
    }
    return TERRAIN_SPACINGS[0]
  }
}
