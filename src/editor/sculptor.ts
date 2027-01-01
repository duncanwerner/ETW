import { encodeHeight, HEIGHT_STEP, MIN_HEIGHT, type Heightmap, type Region } from '../world/heightmap.ts'

/** Tools that act continuously under the pointer. */
export type BrushTool = 'raise' | 'lower' | 'smooth' | 'flatten'

export interface Brush {
  tool: BrushTool
  /** In meters. */
  radius: number
  /** From 0 to 1. */
  strength: number
}

export interface Point {
  x: number
  z: number
}

/** Raise and lower speed at full strength, in meters per second. */
const MAX_RAISE_SPEED = 40
/** How quickly smooth and flatten close in on their goal at full strength. */
const MAX_BLEND_RATE = 10
/** Part of the radius that gets the full effect, before it starts to fall off. */
const CORE = 0.4

/** Undo data is kept in square tiles, so that a stroke stores only what it touched. */
const TILE_SIZE = 64
const MAX_HISTORY_BYTES = 128 * 1024 * 1024

interface TileChange {
  region: Region
  before: Uint16Array
  after: Uint16Array
}

interface Stroke {
  /** The height that flatten aims for. */
  level: number
  /** Original samples of every tile touched so far. */
  before: Map<number, Uint16Array>
}

/** Applies brush strokes to a heightmap and keeps their undo history. */
export class Sculptor {
  private readonly heightmap: Heightmap
  /**
   * Unrounded heights. A gentle stroke moves the ground by less than one
   * storage step per frame, which would otherwise be rounded away.
   */
  private readonly precise: Float32Array
  private stroke: Stroke | undefined
  private undoStack: TileChange[][] = []
  private redoStack: TileChange[][] = []
  private sums = new Float64Array(0)

  constructor(heightmap: Heightmap) {
    this.heightmap = heightmap
    this.precise = new Float32Array(heightmap.raw.length)
    for (let i = 0; i < this.precise.length; i++) {
      this.precise[i] = heightmap.raw[i] * HEIGHT_STEP + MIN_HEIGHT
    }
  }

  get canUndo(): boolean {
    return !this.stroke && this.undoStack.length > 0
  }

  get canRedo(): boolean {
    return !this.stroke && this.redoStack.length > 0
  }

  /** Starts a stroke. Flatten levels the ground to the height found here. */
  beginStroke(at: Point): Stroke {
    this.stroke = { level: this.heightmap.heightAt(at.x, at.z), before: new Map() }
    return this.stroke
  }

  /** Brushes along a line for dt seconds. Returns the samples that changed. */
  paint(brush: Brush, from: Point, to: Point, dt: number): Region | undefined {
    if (!this.stroke) throw new Error('paint() needs a stroke in progress')
    // Overlap the dabs, so that fast movement leaves a continuous line.
    const length = Math.hypot(to.x - from.x, to.z - from.z)
    const dabs = Math.min(Math.max(Math.ceil(length / (brush.radius * 0.25)), 1), 200)
    let changed: Region | undefined
    for (let i = 1; i <= dabs; i++) {
      const x = from.x + ((to.x - from.x) * i) / dabs
      const z = from.z + ((to.z - from.z) * i) / dabs
      const region = this.dab(brush, x, z, dt / dabs, this.stroke)
      if (region) changed = changed ? union(changed, region) : region
    }
    if (changed) this.heightmap.commit(changed)
    return changed
  }

  /**
   * Builds an even slope between two points on the ground, as one undoable
   * edit. Its edges blend into the surroundings like those of a brush.
   */
  ramp(from: Point, to: Point, radius: number): Region | undefined {
    if (this.stroke) return undefined
    const { heightmap, precise } = this
    const { stride, rows } = heightmap
    const region: Region = {
      x0: Math.max(Math.ceil(Math.min(from.x, to.x) - radius), 0),
      z0: Math.max(Math.ceil(Math.min(from.z, to.z) - radius), 0),
      x1: Math.min(Math.floor(Math.max(from.x, to.x) + radius), stride - 1),
      z1: Math.min(Math.floor(Math.max(from.z, to.z) + radius), rows - 1),
    }
    const dx = to.x - from.x
    const dz = to.z - from.z
    const lengthSquared = dx * dx + dz * dz
    if (lengthSquared === 0 || region.x0 > region.x1 || region.z0 > region.z1) return undefined
    const startHeight = heightmap.heightAt(from.x, from.z)
    const rise = heightmap.heightAt(to.x, to.z) - startHeight

    const stroke = this.beginStroke(from)
    this.rememberTiles(region, stroke.before)
    for (let iz = region.z0; iz <= region.z1; iz++) {
      for (let ix = region.x0; ix <= region.x1; ix++) {
        // The nearest point on the line, as a fraction of the way along it.
        const along = ((ix - from.x) * dx + (iz - from.z) * dz) / lengthSquared
        const t = Math.min(Math.max(along, 0), 1)
        const distance = Math.hypot(ix - from.x - dx * t, iz - from.z - dz * t)
        const weight = falloff(distance / radius)
        if (weight === 0) continue
        const i = iz * stride + ix
        precise[i] += (startHeight + rise * t - precise[i]) * weight
        heightmap.raw[i] = encodeHeight(precise[i])
      }
    }
    heightmap.commit(region)
    this.endStroke()
    return region
  }

  /** Finishes the stroke and makes it undoable. */
  endStroke(): void {
    if (!this.stroke) return
    const changes: TileChange[] = []
    for (const [tile, before] of this.stroke.before) {
      const region = this.tileRegion(tile)
      const after = this.copyRegion(region)
      if (after.some((value, i) => value !== before[i])) changes.push({ region, before, after })
    }
    this.stroke = undefined
    if (!changes.length) return
    this.undoStack.push(changes)
    this.redoStack = []
    let bytes = 0
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      for (const change of this.undoStack[i]) bytes += change.before.byteLength * 2
      if (bytes > MAX_HISTORY_BYTES && i < this.undoStack.length - 1) {
        this.undoStack.splice(0, i + 1)
        break
      }
    }
  }

  undo(): Region | undefined {
    return this.canUndo ? this.step(this.undoStack, this.redoStack, 'before') : undefined
  }

  redo(): Region | undefined {
    return this.canRedo ? this.step(this.redoStack, this.undoStack, 'after') : undefined
  }

  private step(
    source: TileChange[][],
    destination: TileChange[][],
    version: 'before' | 'after',
  ): Region | undefined {
    const changes = source.pop()
    if (!changes) return undefined
    destination.push(changes)
    for (const change of changes) this.restoreRegion(change.region, change[version])
    const changed = changes.map((change) => change.region).reduce(union)
    this.heightmap.commit(changed)
    return changed
  }

  private dab(
    brush: Brush,
    x: number,
    z: number,
    dt: number,
    stroke: Stroke,
  ): Region | undefined {
    const { raw, stride, rows } = this.heightmap
    const { precise } = this
    const { tool, radius, strength } = brush
    const region: Region = {
      x0: Math.max(Math.ceil(x - radius), 0),
      z0: Math.max(Math.ceil(z - radius), 0),
      x1: Math.min(Math.floor(x + radius), stride - 1),
      z1: Math.min(Math.floor(z + radius), rows - 1),
    }
    if (region.x0 > region.x1 || region.z0 > region.z1) return undefined
    this.rememberTiles(region, stroke.before)

    const rise = (tool === 'lower' ? -1 : 1) * strength * MAX_RAISE_SPEED * dt
    const blend = 1 - Math.exp(-strength * MAX_BLEND_RATE * dt)
    const average = tool === 'smooth' ? this.averager(region, radius) : undefined

    for (let iz = region.z0; iz <= region.z1; iz++) {
      for (let ix = region.x0; ix <= region.x1; ix++) {
        const weight = falloff(Math.hypot(ix - x, iz - z) / radius)
        if (weight === 0) continue
        const i = iz * stride + ix
        const height = precise[i]
        if (tool === 'raise' || tool === 'lower') {
          precise[i] = height + rise * weight
        } else {
          const goal = average ? average(ix, iz) : stroke.level
          precise[i] = height + (goal - height) * blend * weight
        }
        raw[i] = encodeHeight(precise[i])
      }
    }
    return region
  }

  /**
   * Returns a function giving the mean height around a sample, as it is now.
   * Uses running sums, so the cost doesn't depend on how wide the mean is.
   */
  private averager(region: Region, radius: number): (ix: number, iz: number) => number {
    const { stride, rows } = this.heightmap
    const reach = Math.min(Math.max(Math.round(radius / 5), 1), 12)
    const x0 = Math.max(region.x0 - reach, 0)
    const z0 = Math.max(region.z0 - reach, 0)
    const x1 = Math.min(region.x1 + reach, stride - 1)
    const z1 = Math.min(region.z1 + reach, rows - 1)
    const width = x1 - x0 + 2
    const size = width * (z1 - z0 + 2)
    if (this.sums.length < size) this.sums = new Float64Array(size)
    const { sums, precise } = this
    // sums[(z, x)] is the total of everything above and to the left.
    sums.fill(0, 0, width)
    for (let z = z0, row = width; z <= z1; z++, row += width) {
      sums[row] = 0
      let total = 0
      for (let x = x0; x <= x1; x++) {
        total += precise[z * stride + x]
        const i = row + x - x0 + 1
        sums[i] = sums[i - width] + total
      }
    }
    return (ix, iz) => {
      const left = Math.max(ix - reach, x0) - x0
      const right = Math.min(ix + reach, x1) - x0 + 1
      const top = Math.max(iz - reach, z0) - z0
      const bottom = Math.min(iz + reach, z1) - z0 + 1
      const total =
        sums[bottom * width + right] - sums[bottom * width + left] -
        sums[top * width + right] + sums[top * width + left]
      return total / ((right - left) * (bottom - top))
    }
  }

  private get tilesPerRow(): number {
    return Math.ceil(this.heightmap.stride / TILE_SIZE)
  }

  private rememberTiles(region: Region, before: Map<number, Uint16Array>): void {
    const last = (end: number) => Math.floor(end / TILE_SIZE)
    for (let tz = last(region.z0); tz <= last(region.z1); tz++) {
      for (let tx = last(region.x0); tx <= last(region.x1); tx++) {
        const tile = tz * this.tilesPerRow + tx
        if (!before.has(tile)) before.set(tile, this.copyRegion(this.tileRegion(tile)))
      }
    }
  }

  private tileRegion(tile: number): Region {
    const x0 = (tile % this.tilesPerRow) * TILE_SIZE
    const z0 = Math.floor(tile / this.tilesPerRow) * TILE_SIZE
    return {
      x0,
      z0,
      x1: Math.min(x0 + TILE_SIZE, this.heightmap.stride) - 1,
      z1: Math.min(z0 + TILE_SIZE, this.heightmap.rows) - 1,
    }
  }

  private copyRegion({ x0, z0, x1, z1 }: Region): Uint16Array {
    const { raw, stride } = this.heightmap
    const width = x1 - x0 + 1
    const copy = new Uint16Array(width * (z1 - z0 + 1))
    for (let z = z0; z <= z1; z++) {
      copy.set(raw.subarray(z * stride + x0, z * stride + x1 + 1), (z - z0) * width)
    }
    return copy
  }

  private restoreRegion({ x0, z0, x1, z1 }: Region, values: Uint16Array): void {
    const { raw, stride } = this.heightmap
    for (let z = z0, i = 0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++, i++) {
        raw[z * stride + x] = values[i]
        this.precise[z * stride + x] = values[i] * HEIGHT_STEP + MIN_HEIGHT
      }
    }
  }
}

/** Brush weight by distance from the center, where 1 is the brush's edge. */
function falloff(distance: number): number {
  if (distance >= 1) return 0
  if (distance <= CORE) return 1
  const t = (1 - distance) / (1 - CORE)
  return t * t * (3 - 2 * t)
}

function union(a: Region, b: Region): Region {
  return {
    x0: Math.min(a.x0, b.x0),
    z0: Math.min(a.z0, b.z0),
    x1: Math.max(a.x1, b.x1),
    z1: Math.max(a.z1, b.z1),
  }
}
