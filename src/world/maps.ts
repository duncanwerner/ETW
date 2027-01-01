import { EntityStore } from './entities.ts'
import { Heightmap } from './heightmap.ts'
import type { GameMap } from './map-store.ts'
import { createNoise } from './noise.ts'

export interface MapShape {
  name: string
  chunksX: number
  chunksZ: number
  /** Which chunks exist. Omit for a full rectangle. */
  isPresent?: (cx: number, cz: number) => boolean
}

// 16 chunks of 64m = 1024m.
export const MAP_SHAPES: readonly MapShape[] = [
  { name: '2km x 2km', chunksX: 32, chunksZ: 32 },
  { name: '1km x 2km', chunksX: 16, chunksZ: 32 },
  { name: '1km x 1km', chunksX: 16, chunksZ: 16 },
  { name: 'L-shape, 2km', chunksX: 32, chunksZ: 32, isPresent: (cx, cz) => cx < 16 || cz >= 16 },
]

/** Seeds are whole numbers from 0 to this. */
export const MAX_SEED = 2 ** 32 - 1

/** Builds a map with generated terrain: broad hills plus detail. */
export function generateMap(shape: MapShape, seed: number): GameMap {
  const heightmap = new Heightmap(shape.chunksX, shape.chunksZ, shape.isPresent ?? (() => true))
  const noise = createNoise(seed)
  heightmap.fill((x, z) => {
    let height = 0
    let amplitude = 45
    let frequency = 1 / 350
    for (let octave = 0; octave < 6; octave++) {
      height += amplitude * noise(x * frequency, z * frequency)
      amplitude *= 0.42
      frequency *= 2.1
    }
    return height
  })
  return { heightmap, entities: new EntityStore(heightmap), seed }
}
