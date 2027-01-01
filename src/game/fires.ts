import { burnDuration } from '../effects/burn.ts'
import { isBurning } from '../world/burning.ts'
import { STATUS, type EntityStore } from '../world/entities.ts'
import { entityType } from '../world/entity-types.ts'

/** How much entities differ in how fast they burn, as factors of the usual speed. */
const PACES = [0.6, 1.5] as const

/** Sets fire to everything combustible that is centered within a radius of a line. */
export function igniteAlong(
  entities: EntityStore,
  radius: number,
  from: { x: number; z: number },
  to: { x: number; z: number },
): void {
  const { x, z, combustible, status } = entities.fields
  const lineX = to.x - from.x
  const lineZ = to.z - from.z
  const lengthSquared = lineX * lineX + lineZ * lineZ
  for (let slot = 0; slot < entities.count; slot++) {
    if (!combustible[slot] || isBurning(entities, slot)) continue
    const dx = x[slot] - from.x
    const dz = z[slot] - from.z
    const along = lengthSquared && Math.min(Math.max((dx * lineX + dz * lineZ) / lengthSquared, 0), 1)
    if (Math.hypot(dx - lineX * along, dz - lineZ * along) > radius) continue
    entities.set(entities.idAt(slot), 'status', status[slot] | STATUS.burning)
  }
}

/** Advances all fires by some seconds of game time. */
export function updateFires(entities: EntityStore, seconds: number): void {
  if (seconds <= 0) return
  const { x, z, status, burnTime } = entities.fields
  for (let slot = 0; slot < entities.count; slot++) {
    if (!isBurning(entities, slot)) continue
    const id = entities.idAt(slot)
    const { size } = entityType(entities.types[entities.typeIndex[slot]]).model
    const pace = PACES[0] + (PACES[1] - PACES[0]) * variationAt(x[slot], z[slot])
    const duration = burnDuration(size)
    const time = burnTime[slot] + seconds * pace
    entities.set(id, 'burnTime', Math.min(time, duration))
    if (time < duration) continue
    entities.set(id, 'status', status[slot] & ~STATUS.burning)
    entities.set(id, 'combustible', 0)
  }
}

/** A number from 0 to 1 that looks random, and is always the same for a position. */
export function variationAt(x: number, z: number): number {
  const value = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return value - Math.floor(value)
}
