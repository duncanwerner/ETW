import type { Heightmap } from './heightmap.ts'

interface Vector {
  x: number
  y: number
  z: number
}

/** Finds where a ray first meets the ground, ignoring areas off the map. */
export function raycastGround(
  heightmap: Heightmap,
  origin: Vector,
  direction: Vector,
): Vector | undefined {
  let lowest = Infinity
  let highest = -Infinity
  for (const height of heightmap.chunkMin) lowest = Math.min(lowest, height)
  for (const height of heightmap.chunkMax) highest = Math.max(highest, height)

  // Only search where the ray is inside the box that holds the terrain.
  let start = 0
  let end = Infinity
  const clip = (from: number, step: number, min: number, max: number) => {
    if (step === 0) {
      if (from < min || from > max) end = -1
      return
    }
    const a = (min - from) / step
    const b = (max - from) / step
    start = Math.max(start, Math.min(a, b))
    end = Math.min(end, Math.max(a, b))
  }
  clip(origin.x, direction.x, 0, heightmap.width)
  clip(origin.y, direction.y, lowest - 1, highest + 1)
  clip(origin.z, direction.z, 0, heightmap.depth)

  const isBelowGround = (t: number) => {
    const x = origin.x + direction.x * t
    const z = origin.z + direction.z * t
    return heightmap.contains(x, z) && origin.y + direction.y * t <= heightmap.heightAt(x, z)
  }

  let above = start
  for (let t = start; t <= end; ) {
    if (isBelowGround(t)) {
      let below = t
      for (let i = 0; i < 20; i++) {
        const middle = (above + below) / 2
        if (isBelowGround(middle)) below = middle
        else above = middle
      }
      return {
        x: origin.x + direction.x * below,
        y: origin.y + direction.y * below,
        z: origin.z + direction.z * below,
      }
    }
    above = t
    // Distant ground covers fewer pixels, so it can be searched more coarsely.
    t += Math.max(0.25, t * 0.001)
  }
  return undefined
}
