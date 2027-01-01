import type { Heightmap } from './heightmap.ts'

/** How something lies on uneven ground. */
export interface Resting {
  /** Height of its base at the center. */
  y: number
  /** How much its base rises per meter toward +x and +z. */
  slopeX: number
  slopeZ: number
}

/** Points to measure around the edge. */
const POINTS = 8
/** How deep it may go into the ground at the center, as a share of its radius. Keeps it in sight. */
const MAX_DEPTH = 0.6

/**
 * Lays a flat round base on the ground at a position: tilted to match the ground
 * under all of it, and low enough that no part of its edge is in the air.
 */
export function restOnGround(heightmap: Heightmap, x: number, z: number, radius: number): Resting {
  const center = heightmap.heightAt(x, z)
  const edge = Array.from({ length: POINTS }, (_, i) => {
    const angle = (i / POINTS) * 2 * Math.PI
    const dx = Math.cos(angle) * radius
    const dz = Math.sin(angle) * radius
    return { dx, dz, height: heightmap.heightAt(x + dx, z + dz) }
  })
  // The plane that fits the edge best, by least squares.
  let slopeX = 0
  let slopeZ = 0
  for (const { dx, dz, height } of edge) {
    slopeX += (2 * height * dx) / (POINTS * radius * radius)
    slopeZ += (2 * height * dz) / (POINTS * radius * radius)
  }
  const lowest = Math.min(center, ...edge.map(({ dx, dz, height }) => height - dx * slopeX - dz * slopeZ))
  return { y: Math.max(lowest, center - radius * MAX_DEPTH), slopeX, slopeZ }
}
