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
  /** Whether it lies along the ground, like a rock. Others stand upright, like trees. */
  tilts: boolean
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

const commonTree = (name: string, model: string, size: number): EntityType => ({
  name,
  model: { file: `placeholder/stylized-nature/${model}.gltf`, size },
  footprint: 1,
  tilts: false,
  defaults: { strength: 0.3, combustible: 1 },
  scatter: { maxSlope: 35, minHeight: 1, maxHeight: 55 },
})

const deadTree = (name: string, model: string, size: number): EntityType => ({
  name,
  model: { file: `placeholder/stylized-nature/${model}.gltf`, size },
  footprint: 1,
  tilts: false,
  defaults: { strength: 0.2, combustible: 1 },
  scatter: { maxSlope: 35, minHeight: 1, maxHeight: 70 },
})

const mediumRock = (name: string, model: string, size: number): EntityType => ({
  name,
  model: { file: `placeholder/stylized-nature/${model}.gltf`, size },
  footprint: 1.5,
  tilts: true,
  defaults: { strength: 0.9 },
  scatter: { maxSlope: 50, minHeight: -Infinity, maxHeight: Infinity },
})

/**
 * All models are placeholders. See README.md for how to get them. Sizes keep the
 * proportions that the variants have to each other in the kit.
 */
export const ENTITY_TYPES: readonly EntityType[] = [
  commonTree('common tree', 'CommonTree_1', 9),
  commonTree('common tree 2', 'CommonTree_2', 9.5),
  commonTree('common tree 3', 'CommonTree_3', 11.7),
  commonTree('common tree 4', 'CommonTree_4', 11.7),
  commonTree('common tree 5', 'CommonTree_5', 8.7),
  deadTree('dead tree', 'DeadTree_1', 9),
  deadTree('dead tree 2', 'DeadTree_2', 10.9),
  deadTree('dead tree 3', 'DeadTree_3', 12.6),
  deadTree('dead tree 4', 'DeadTree_4', 12.1),
  deadTree('dead tree 5', 'DeadTree_5', 15.6),
  mediumRock('medium rock', 'Rock_Medium_1', 4),
  mediumRock('medium rock 2', 'Rock_Medium_2', 3.8),
  mediumRock('medium rock 3', 'Rock_Medium_3', 4.3),
]

/**
 * Stands in for types that a map uses but the game no longer has, so that
 * opening and saving the map doesn't lose them.
 */
const UNKNOWN_TYPE: Omit<EntityType, 'name'> = {
  model: { file: '', size: 4 },
  footprint: 1,
  tilts: false,
  defaults: {},
  scatter: { maxSlope: 90, minHeight: -Infinity, maxHeight: Infinity },
}

export function entityType(name: string): EntityType {
  return ENTITY_TYPES.find((type) => type.name === name) ?? { ...UNKNOWN_TYPE, name }
}
