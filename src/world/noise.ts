/** Smooth 2D value noise in [-1, 1], repeating every 256 cells. */
export function createNoise(seed: number): (x: number, y: number) => number {
  const random = createRandom(seed)
  const perm = new Uint8Array(512)
  for (let i = 0; i < 256; i++) perm[i] = i
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const swap = perm[i]
    perm[i] = perm[j]
    perm[j] = swap
  }
  perm.copyWithin(256, 0, 256)
  const values = Float32Array.from({ length: 256 }, () => random() * 2 - 1)

  return (x, y) => {
    const ix = Math.floor(x)
    const iy = Math.floor(y)
    const u = fade(x - ix)
    const v = fade(y - iy)
    const x0 = perm[ix & 255]
    const x1 = perm[(ix + 1) & 255]
    const y0 = iy & 255
    const y1 = (iy + 1) & 255
    const a = values[perm[x0 + y0]]
    const b = values[perm[x1 + y0]]
    const c = values[perm[x0 + y1]]
    const d = values[perm[x1 + y1]]
    const top = a + u * (b - a)
    return top + v * (c + u * (d - c) - top)
  }
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10)
}

/** Numbers from 0 up to 1 that look random, and are always the same for a seed. */
export function createRandom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
