import type { EntityStore } from '../world/entities.ts'
import type { Region } from '../world/heightmap.ts'
import type { ScorchMap } from '../world/scorch.ts'
import { unitType } from '../world/unit-types.ts'
import type { UnitStore } from '../world/units.ts'
import type { Craters } from './craters.ts'
import { igniteAround } from './fires.ts'

/**
 * How much integrity something without any strength loses at the center. Above 1,
 * so that weak things are destroyed some way out too.
 */
const POWER = 2.5
/** How likely things are to catch fire. At the center, 1 makes it 63%, and 2 makes it 86%. */
const HEAT = 1.5
/** Radius of the burnt ground, as a share of the blast's. */
const SCORCH_RADIUS = 0.6

/**
 * Damages everything within a radius, destroys what has no integrity left, sets
 * fire to some of the rest, burns the ground and digs a crater. Returns the height
 * samples that changed.
 */
export function explode(
  { entities, units, scorch, craters }: {
    entities: EntityStore
    units: UnitStore
    scorch: ScorchMap
    craters: Craters
  },
  { x, z }: { x: number; z: number },
  radius: number,
  random: () => number = Math.random,
): Region | undefined {
  for (const id of entities.findWithin(x, z, radius)) {
    const entity = entities.get(id)!
    const distance = Math.hypot(entity.x - x, entity.z - z)
    const damage = blastDamage(distance / radius, entity.strength)
    if (damage >= entity.integrity) entities.remove(id)
    else entities.set(id, 'integrity', entity.integrity - damage)
  }
  for (const [id, unit] of units.entries()) {
    const { strength, altitude } = unitType(unit.type)
    const damage = blastDamage(Math.hypot(unit.x - x, unit.z - z, altitude) / radius, strength)
    if (damage === 0) continue
    if (damage >= unit.integrity) units.remove(id)
    else units.set(id, 'integrity', unit.integrity - damage)
  }
  // Reaches past the blast, but with little chance.
  igniteAround(entities, { x, z }, radius / 2, HEAT, random)
  scorch.burn(x, z, radius * SCORCH_RADIUS, 1)
  return craters.dig(x, z, radius)
}

/** The integrity that something loses, where the distance is a share of the radius. */
function blastDamage(distance: number, strength: number): number {
  return POWER * blastForce(distance) * (1 - strength)
}

/** From 1 at the center to 0 at the edge, where the distance is 1. */
function blastForce(distance: number): number {
  return Math.max(1 - distance * distance, 0) ** 2
}
