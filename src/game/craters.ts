import { HEIGHT_STEP, type Heightmap, type Region } from '../world/heightmap.ts'

/** These are shares of the blast's radius. */
const BOWL_RADIUS = 0.4
const DEPTH = 0.1
/** Height of the earth thrown up around the bowl. */
const RIM = 0.015
/** Where the rim ends, as a multiple of the bowl's radius. */
const RIM_END = 1.6
/**
 * Blasts in the same place dig deeper, until the ground is this many times the
 * depth of one below where it was at first. The rim is limited in the same way.
 */
const MAX_REPEATS = 2

const MAX_RAW_HEIGHT = 0xffff

/** Digs craters into a map, and remembers how the ground was before. */
export class Craters {
  private readonly heightmap: Heightmap
  /** Heights before the first crater. */
  private original: Uint16Array | undefined

  constructor(heightmap: Heightmap) {
    this.heightmap = heightmap
  }

  /** Digs a crater for a blast with a radius in meters. Returns the samples that it may have changed. */
  dig(x: number, z: number, radius: number): Region | undefined {
    const { heightmap } = this
    const { raw, stride, rows } = heightmap
    this.original ??= raw.slice()
    const bowl = radius * BOWL_RADIUS
    const reach = bowl * RIM_END
    const region: Region = {
      x0: Math.max(Math.ceil(x - reach), 0),
      z0: Math.max(Math.ceil(z - reach), 0),
      x1: Math.min(Math.floor(x + reach), stride - 1),
      z1: Math.min(Math.floor(z + reach), rows - 1),
    }
    if (region.x0 > region.x1 || region.z0 > region.z1) return undefined
    const deepest = (radius * DEPTH * MAX_REPEATS) / HEIGHT_STEP
    const highest = (radius * RIM * MAX_REPEATS) / HEIGHT_STEP
    for (let row = region.z0; row <= region.z1; row++) {
      for (let column = region.x0; column <= region.x1; column++) {
        const index = row * stride + column
        const now = raw[index]
        const before = this.original[index]
        const change = (radius * profile(Math.hypot(column - x, row - z) / bowl)) / HEIGHT_STEP
        // Ground that is past the limit already, as from a larger blast, stays.
        const next = change < 0
          ? Math.max(now + change, Math.min(now, before - deepest))
          : Math.min(now + change, Math.max(now, before + highest))
        raw[index] = Math.min(Math.max(Math.round(next), 0), MAX_RAW_HEIGHT)
      }
    }
    heightmap.commit(region)
    return region
  }
}

/** Change in height for a blast of radius 1, at a distance where the bowl ends at 1. */
function profile(distance: number): number {
  if (distance < 1) return -DEPTH + (DEPTH + RIM) * distance * distance
  const outward = (distance - 1) / (RIM_END - 1)
  return outward < 1 ? RIM * (1 - outward) ** 2 : 0
}
