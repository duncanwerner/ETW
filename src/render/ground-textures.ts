import * as THREE from 'three'

const SIZE = 256

export interface GroundTextures {
  /** Patterns from 0 to 1: soil, rock, fine grain, and broad patches. */
  noise: THREE.DataTexture
  /** Slopes of the soil pattern (red, green) and the rock pattern (blue, alpha). */
  bumps: THREE.DataTexture
}

let textures: GroundTextures | undefined

/** Generates seamlessly repeating detail for the ground, the first time it is needed. */
export function groundTextures(): GroundTextures {
  textures ??= generate()
  return textures
}

function generate(): GroundTextures {
  const soil = pattern((x, y) => fractal(x, y, 12, 5, 1))
  // Ridges between rounded blocks, roughened by noise.
  const rock = pattern(
    (x, y) => 1.4 * cells(x, y, 9, 2) + 0.7 * cells(x, y, 23, 3) + 0.9 * fractal(x, y, 8, 5, 4),
  )
  const grain = pattern((x, y) => fractal(x, y, 100, 2, 5))
  const patches = pattern((x, y) => fractal(x, y, 4, 4, 6))

  const noise = new Uint8Array(SIZE * SIZE * 4)
  const bumps = new Uint8Array(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x
      const channels = [soil, rock, grain, patches]
      channels.forEach((values, channel) => (noise[i * 4 + channel] = values[i] * 255))
      const right = y * SIZE + ((x + 1) % SIZE)
      const below = ((y + 1) % SIZE) * SIZE + x
      const slopes = [
        soil[i] - soil[right], soil[i] - soil[below],
        rock[i] - rock[right], rock[i] - rock[below],
      ]
      slopes.forEach((slope, channel) => (bumps[i * 4 + channel] = 127.5 + slope * 2 * 127.5))
    }
  }
  return { noise: createTexture(noise), bumps: createTexture(bumps) }
}

function createTexture(data: Uint8Array<ArrayBuffer>): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, SIZE, SIZE)
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.LinearFilter
  // Averages detail away in the distance, where it would otherwise shimmer.
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 8
  texture.needsUpdate = true
  return texture
}

/** Samples a function over the unit square and evens out its contrast. */
function pattern(height: (x: number, y: number) => number): Float32Array {
  const values = new Float32Array(SIZE * SIZE)
  let sum = 0
  let sumOfSquares = 0
  for (let i = 0; i < values.length; i++) {
    const value = height((i % SIZE) / SIZE, Math.floor(i / SIZE) / SIZE)
    values[i] = value
    sum += value
    sumOfSquares += value * value
  }
  const mean = sum / values.length
  const deviation = Math.sqrt(sumOfSquares / values.length - mean * mean)
  return values.map((value) => Math.min(Math.max(0.5 + ((value - mean) / deviation) * 0.2, 0), 1))
}

/** Smooth noise of several sizes, starting at the given number of bumps across. */
function fractal(x: number, y: number, across: number, octaves: number, seed: number): number {
  let total = 0
  let amplitude = 1
  for (let octave = 0; octave < octaves; octave++) {
    total += amplitude * smoothNoise(x * across, y * across, across, seed + octave * 17)
    amplitude *= 0.55
    across *= 2
  }
  return total
}

function smoothNoise(x: number, y: number, period: number, seed: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const u = (x - ix) * (x - ix) * (3 - 2 * (x - ix))
  const v = (y - iy) * (y - iy) * (3 - 2 * (y - iy))
  const at = (dx: number, dy: number) => hash((ix + dx) % period, (iy + dy) % period, seed)
  const top = at(0, 0) + u * (at(1, 0) - at(0, 0))
  const bottom = at(0, 1) + u * (at(1, 1) - at(0, 1))
  return top + v * (bottom - top)
}

/** Distance to the boundary between the nearest of randomly placed points. */
function cells(x: number, y: number, across: number, seed: number): number {
  const ix = Math.floor(x * across)
  const iy = Math.floor(y * across)
  let nearest = Infinity
  let second = Infinity
  for (let cy = iy - 1; cy <= iy + 1; cy++) {
    for (let cx = ix - 1; cx <= ix + 1; cx++) {
      const wx = (cx + across) % across
      const wy = (cy + across) % across
      const dx = cx + hash(wx, wy, seed) - x * across
      const dy = cy + hash(wx, wy, seed + 50) - y * across
      const distance = Math.hypot(dx, dy)
      if (distance < nearest) {
        second = nearest
        nearest = distance
      } else if (distance < second) second = distance
    }
  }
  return Math.min(second - nearest, 0.5)
}

/** A repeatable random number from 0 to 1 for a grid position. */
function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
