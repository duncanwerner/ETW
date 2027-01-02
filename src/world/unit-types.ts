import type { GroundShape } from './ground-grid.ts'
import { SEA_LEVEL, type Heightmap } from './heightmap.ts'
import type { Lamp, Sensor } from './sensors.ts'

/** Where units can be. A type can have several, such as land and water for a hovercraft. */
export type Medium = 'land' | 'water' | 'air'

/**
 * What all units with the same name have in common. Towers are units too: the
 * ones without any speed. These are base values. Anything that changes them for
 * a while, such as a path, is worked out when needed and never stored.
 */
export interface UnitType {
  /** Identifies the type in saved maps. Renaming one orphans saved units. */
  name: string
  operatesOn: Record<Medium, boolean>
  /** In meters per second. 0 where it doesn't operate, and everywhere for towers. */
  maxSpeed: Record<Medium, number>
  /** Slowest that it can go, in meters per second. Above 0 for what would fall from the sky. */
  minSpeed: number
  /** In meters per second, each second. */
  acceleration: number
  /** In degrees per second. */
  turnRate: number
  /** Whether it can turn on the spot. */
  pivots: boolean
  /** Steepest ground it can be on, in degrees. Doesn't matter while it floats or flies. */
  maxSlope: number
  /** Deepest water it can be in on land, in meters. */
  maxDepth: number
  /** Shallowest water it floats in, in meters. */
  minDepth: number
  /** Height that it flies at, in meters above the ground or the sea. */
  altitude: number
  /** How well it resists being damaged, from 0 to 1. Nothing harms it at 1. */
  strength: number
  combustible: boolean
  /** Radius of the ground it takes up, in meters. */
  footprint: number
  /** Of its highest point and of its sensors above its base, in meters. */
  height: number
  eyeHeight: number
  sensors: readonly Sensor[]
  lamp?: Lamp
  /** Whether it leans with the ground, like a vehicle. Others stand upright. */
  tilts: boolean
}

const NOWHERE = { land: false, water: false, air: false }
const STILL = { land: 0, water: 0, air: 0 }

const TANK_SENSORS: readonly Sensor[] = [
  { kind: 'vision', range: 80, fieldOfView: 50, direction: 0, typeRange: 50, teamRange: 35, integrityRange: 40 },
  {
    kind: 'lidar', range: 50, fieldOfView: 15, direction: 0,
    sweep: { angle: 360, period: 4 }, typeRange: 30, teamRange: 0, integrityRange: 30,
  },
]

/** Placeholders for trying things out, like their models. */
export const UNIT_TYPES: readonly UnitType[] = [
  {
    name: 'tower',
    operatesOn: { ...NOWHERE, land: true },
    maxSpeed: STILL,
    minSpeed: 0, acceleration: 0, turnRate: 0, pivots: false,
    maxSlope: 20, maxDepth: 0, minDepth: 0, altitude: 0,
    strength: 0.8, combustible: false, footprint: 2, tilts: false,
    height: 7.2, eyeHeight: 7,
    sensors: [
      {
        kind: 'vision', range: 100, fieldOfView: 60, direction: 0,
        sweep: { angle: 360, period: 8 }, typeRange: 60, teamRange: 40, integrityRange: 50,
      },
    ],
    lamp: { range: 50, fieldOfView: 360, direction: 0 },
  },
  {
    name: 'infantry',
    operatesOn: { ...NOWHERE, land: true },
    maxSpeed: { ...STILL, land: 2 },
    minSpeed: 0, acceleration: 4, turnRate: 360, pivots: true,
    maxSlope: 40, maxDepth: 1, minDepth: 0, altitude: 0,
    strength: 0.1, combustible: true, footprint: 0.5, tilts: false,
    height: 1.9, eyeHeight: 1.7,
    sensors: [
      {
        kind: 'vision', range: 60, fieldOfView: 60, direction: 0,
        sweep: { angle: 60, period: 4 }, typeRange: 40, teamRange: 25, integrityRange: 30,
      },
    ],
    lamp: { range: 25, fieldOfView: 40, direction: 0 },
  },
  {
    name: 'tank',
    operatesOn: { ...NOWHERE, land: true },
    maxSpeed: { ...STILL, land: 6 },
    minSpeed: 0, acceleration: 3, turnRate: 45, pivots: true,
    maxSlope: 30, maxDepth: 1.5, minDepth: 0, altitude: 0,
    strength: 0.7, combustible: false, footprint: 2.5, tilts: true,
    height: 2.4, eyeHeight: 2.4,
    sensors: TANK_SENSORS,
    lamp: { range: 60, fieldOfView: 50, direction: 0 },
  },
  {
    // A tank with a real model, at its real size.
    name: 'auroch',
    operatesOn: { ...NOWHERE, land: true },
    maxSpeed: { ...STILL, land: 6 },
    minSpeed: 0, acceleration: 3, turnRate: 45, pivots: true,
    maxSlope: 30, maxDepth: 1.5, minDepth: 0, altitude: 0,
    strength: 0.7, combustible: false, footprint: 4, tilts: true,
    height: 3.3, eyeHeight: 3.3,
    sensors: TANK_SENSORS,
    lamp: { range: 60, fieldOfView: 50, direction: 0 },
  },
  {
    name: 'hovercraft',
    operatesOn: { ...NOWHERE, land: true, water: true },
    maxSpeed: { ...STILL, land: 7, water: 10 },
    minSpeed: 0, acceleration: 3, turnRate: 60, pivots: true,
    maxSlope: 15, maxDepth: 0, minDepth: 0, altitude: 0,
    strength: 0.4, combustible: true, footprint: 2.5, tilts: true,
    height: 2.7, eyeHeight: 2.2,
    sensors: [
      { kind: 'vision', range: 80, fieldOfView: 60, direction: 0, typeRange: 50, teamRange: 35, integrityRange: 40 },
    ],
    lamp: { range: 60, fieldOfView: 50, direction: 0 },
  },
  {
    name: 'boat',
    operatesOn: { ...NOWHERE, water: true },
    maxSpeed: { ...STILL, water: 8 },
    minSpeed: 0, acceleration: 1.5, turnRate: 25, pivots: false,
    maxSlope: 0, maxDepth: 0, minDepth: 2, altitude: 0,
    strength: 0.5, combustible: true, footprint: 4, tilts: false,
    height: 2.4, eyeHeight: 2.4,
    sensors: [
      {
        kind: 'vision', range: 100, fieldOfView: 60, direction: 0,
        sweep: { angle: 120, period: 6 }, typeRange: 60, teamRange: 40, integrityRange: 50,
      },
    ],
    lamp: { range: 70, fieldOfView: 50, direction: 0 },
  },
  {
    name: 'aircraft',
    operatesOn: { ...NOWHERE, air: true },
    maxSpeed: { ...STILL, air: 25 },
    minSpeed: 12, acceleration: 6, turnRate: 50, pivots: false,
    maxSlope: 0, maxDepth: 0, minDepth: 0, altitude: 25,
    strength: 0.3, combustible: true, footprint: 3, tilts: false,
    height: 1.5, eyeHeight: 0,
    sensors: [
      { kind: 'vision', range: 100, fieldOfView: 60, direction: 0, typeRange: 60, teamRange: 40, integrityRange: 50 },
    ],
    lamp: { range: 70, fieldOfView: 40, direction: 0 },
  },
]

/** Stands in for types that a map uses but the game no longer has, so that saving keeps them. */
const UNKNOWN_TYPE: Omit<UnitType, 'name'> = {
  operatesOn: { ...NOWHERE, land: true },
  maxSpeed: STILL,
  minSpeed: 0, acceleration: 0, turnRate: 0, pivots: false,
  maxSlope: 90, maxDepth: Infinity, minDepth: 0, altitude: 0,
  strength: 0, combustible: false, footprint: 2, tilts: false,
  height: 3, eyeHeight: 3, sensors: [],
}

export function unitType(name: string): UnitType {
  return UNIT_TYPES.find((type) => type.name === name) ?? { ...UNKNOWN_TYPE, name }
}

/** Whether units of a type can move at all. Those that can't are towers, which occupy cells. */
export function isMobile({ maxSpeed }: UnitType): boolean {
  return maxSpeed.land > 0 || maxSpeed.water > 0 || maxSpeed.air > 0
}

export type GroundProblem = 'too steep' | 'too deep' | 'too shallow'

/** Why units of a type can't be in a cell because of its ground, or undefined if they can. */
export function groundProblem(type: UnitType, ground: GroundShape, cell: number): GroundProblem | undefined {
  const { operatesOn, maxSlope, maxDepth, minDepth } = type
  if (operatesOn.air) return undefined
  const deepest = SEA_LEVEL - ground.lowestHeight(cell)
  const shallowest = SEA_LEVEL - ground.highestHeight(cell)
  if (operatesOn.water && shallowest >= minDepth) return undefined
  if (!operatesOn.land) return 'too shallow'
  // Things that start to float before it gets too deep can cross the shore.
  const crossesShore = operatesOn.water && maxDepth >= minDepth
  if (deepest > maxDepth && deepest > 0 && !crossesShore) return 'too deep'
  return ground.slope(cell) > maxSlope ? 'too steep' : undefined
}

/** What a unit is in or on at a position in meters. */
export function mediumAt({ operatesOn, minDepth }: UnitType, heightmap: Heightmap, x: number, z: number): Medium {
  if (operatesOn.air) return 'air'
  const depth = SEA_LEVEL - heightmap.heightAt(x, z)
  return operatesOn.water && depth > 0 && depth >= minDepth ? 'water' : 'land'
}

/** The height of a unit's base at a position in meters. */
export function unitHeight(type: UnitType, heightmap: Heightmap, x: number, z: number): number {
  const medium = mediumAt(type, heightmap, x, z)
  if (medium === 'water') return SEA_LEVEL
  const height = heightmap.heightAt(x, z)
  return medium === 'air' ? Math.max(height, SEA_LEVEL) + type.altitude : height
}
