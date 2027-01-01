import type { EntityField } from './entities.ts'

/** What all entities with the same name have in common. */
export interface EntityType {
  /** Identifies the type in saved maps. Renaming one orphans saved entities. */
  name: string
  model: {
    /** A glTF file in the public directory. */
    file: string
    /** Largest dimension at scale 1, in meters. */
    size: number
  }
  /** Radius of the ground it occupies at scale 1, in meters. 0 occupies nothing. */
  footprint: number
  /** Starting values where they differ from ENTITY_FIELDS. */
  defaults: Partial<Record<EntityField, number>>
  /** Where the scatter tool may put it. */
  scatter: {
    /** In degrees. */
    maxSlope: number
    /** Lowest ground height, in meters above sea level. */
    minHeight: number
    /** Highest, on average. The limit wanders, for a natural tree line. */
    maxHeight: number
  }
}

/** All models are placeholders. See README.md for how to get them. */
export const ENTITY_TYPES: readonly EntityType[] = [
  {
    name: 'tree',
    model: { file: 'placeholder/tree_oak.glb', size: 8 },
    footprint: 1,
    defaults: { strength: 0.3, combustible: 1 },
    scatter: { maxSlope: 35, minHeight: 1, maxHeight: 55 },
  },
  {
    name: 'tree2',
    model: { file: 'placeholder/tree_pineDefaultA.glb', size: 11 },
    footprint: 1,
    defaults: { strength: 0.4, combustible: 1 },
    scatter: { maxSlope: 35, minHeight: 1, maxHeight: 70 },
  },
  {
    name: 'common tree',
    model: { file: 'placeholder/stylized-nature/CommonTree_1.gltf', size: 9 },
    footprint: 1,
    defaults: { strength: 0.3, combustible: 1 },
    scatter: { maxSlope: 35, minHeight: 1, maxHeight: 55 },
  },
  {
    name: 'dead tree',
    model: { file: 'placeholder/stylized-nature/DeadTree_1.gltf', size: 9 },
    footprint: 1,
    defaults: { strength: 0.2, combustible: 1 },
    scatter: { maxSlope: 35, minHeight: 1, maxHeight: 70 },
  },
  {
    name: 'rock',
    model: { file: 'placeholder/stone_largeA.glb', size: 4 },
    footprint: 1.5,
    defaults: { strength: 0.9 },
    scatter: { maxSlope: 50, minHeight: -Infinity, maxHeight: Infinity },
  },
  {
    name: 'rock2',
    model: { file: 'placeholder/stone_tallB.glb', size: 5 },
    footprint: 2,
    defaults: { strength: 0.95 },
    scatter: { maxSlope: 50, minHeight: -Infinity, maxHeight: Infinity },
  },
]

/**
 * Stands in for types that a map uses but the game no longer has, so that
 * opening and saving the map doesn't lose them.
 */
const UNKNOWN_TYPE: Omit<EntityType, 'name'> = {
  model: { file: '', size: 4 },
  footprint: 1,
  defaults: {},
  scatter: { maxSlope: 90, minHeight: -Infinity, maxHeight: Infinity },
}

export function entityType(name: string): EntityType {
  return ENTITY_TYPES.find((type) => type.name === name) ?? { ...UNKNOWN_TYPE, name }
}
