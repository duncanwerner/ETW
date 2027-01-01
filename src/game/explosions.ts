import type { EntityStore } from '../world/entities.ts'
import type { ScorchMap } from '../world/scorch.ts'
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
 * fire to some of the rest, and burns the ground.
 */
export function explode(
  { entities, scorch }: { entities: EntityStore; scorch: ScorchMap },
  { x, z }: { x: number; z: number },
  radius: number,
  random: () => number = Math.random,
): void {
  for (const id of entities.findWithin(x, z, radius)) {
    const entity = entities.get(id)!
    const distance = Math.hypot(entity.x - x, entity.z - z)
    const damage = POWER * blastForce(distance / radius) * (1 - entity.strength)
    if (damage >= entity.integrity) entities.remove(id)
    else entities.set(id, 'integrity', entity.integrity - damage)
  }
  // Reaches past the blast, but with little chance.
  igniteAround(entities, { x, z }, radius / 2, HEAT, random)
  scorch.burn(x, z, radius * SCORCH_RADIUS, 1)
}

/** From 1 at the center to 0 at the edge, where the distance is 1. */
function blastForce(distance: number): number {
  return Math.max(1 - distance * distance, 0) ** 2
}
