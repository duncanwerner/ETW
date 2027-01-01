import { burnDuration, burnHeat, groundBurn } from '../effects/burn.ts'
import { isBurning } from '../world/burning.ts'
import { STATUS, type EntityStore } from '../world/entities.ts'
import { entityType, type EntityType } from '../world/entity-types.ts'
import type { ScorchMap } from '../world/scorch.ts'

/** Each fire burns at a random speed in this range, as a factor of the usual one. */
const PACES = [0.6, 1.5] as const

/** The share of its integrity that something keeps when it burns out. */
export const INTEGRITY_LEFT = 0.1

/**
 * How often a tree in full flames would set fire to something right next to it,
 * in times per second. Raise it for fires that spread more.
 */
export const SPREAD_RATE = 0.3
/**
 * How far fire jumps, in meters: the standard deviation of a bell curve. With
 * the rate above, in simulated forests, nearly everything burns with trees 8m
 * apart, patches burn at 10m, and fires die out at 12m.
 */
export const SPREAD_DISTANCE = 7
/**
 * As above, for fire that comes from things that burn away, like grass. In simulated
 * fields, fire crosses grass 2m apart at about 2 m/s, and dies out at 3m.
 */
export const GRASS_SPREAD_DISTANCE = 2
/** Beyond this many meters the chance is too small to matter. */
const REACH = SPREAD_DISTANCE * 3
/** Radius of the ground that a tree burns, as a share of its size. About as wide as its crown. */
const SCORCH_RADIUS = 0.5
/** How dark the ground under a tree gets, from 0 to 1. Leaves room for darker marks, as from explosions. */
const SCORCH_AMOUNT = 0.55
/** The ground darkens in this many steps, since each one has to be sent to the graphics card. */
const SCORCH_STEPS = 16
/** Seconds of game time between attempts to spread. Doesn't affect how likely it is. */
const SPREAD_INTERVAL = 0.25

/** Sets fire to everything combustible that is centered within a radius of a line. */
export function igniteAlong(
  entities: EntityStore,
  radius: number,
  from: { x: number; z: number },
  to: { x: number; z: number },
  random: () => number = Math.random,
): void {
  const { x, z } = entities.fields
  const lineX = to.x - from.x
  const lineZ = to.z - from.z
  const lengthSquared = lineX * lineX + lineZ * lineZ
  for (let slot = 0; slot < entities.count; slot++) {
    if (!canIgnite(entities, slot)) continue
    const dx = x[slot] - from.x
    const dz = z[slot] - from.z
    const along = lengthSquared && Math.min(Math.max((dx * lineX + dz * lineZ) / lengthSquared, 0), 1)
    if (Math.hypot(dx - lineX * along, dz - lineZ * along) > radius) continue
    ignite(entities, slot, random)
  }
}

/**
 * Gives everything combustible around a point one chance to catch fire. The
 * spread is how far that reaches, like SPREAD_DISTANCE.
 */
export function igniteAround(
  entities: EntityStore,
  point: { x: number; z: number },
  spread: number,
  heat: number,
  random: () => number = Math.random,
): void {
  const { x, z } = entities.fields
  for (let slot = 0; slot < entities.count; slot++) {
    if (!canIgnite(entities, slot)) continue
    const distance = Math.hypot(x[slot] - point.x, z[slot] - point.z)
    if (distance > spread * 3) continue
    if (random() < ignitionChance(distance, spread, heat)) ignite(entities, slot, random)
  }
}

/** Advances the fires on a map, spreads them, and burns the ground under them. */
export class Fires {
  private readonly entities: EntityStore
  private readonly scorch: ScorchMap
  private readonly random: () => number
  private sinceSpread = 0

  constructor(
    { entities, scorch }: { entities: EntityStore; scorch: ScorchMap },
    random: () => number = Math.random,
  ) {
    this.entities = entities
    this.scorch = scorch
    this.random = random
  }

  /** Takes the seconds of game time that passed. */
  update(seconds: number): void {
    if (seconds <= 0) return
    this.sinceSpread += seconds
    if (this.sinceSpread >= SPREAD_INTERVAL) {
      this.spread(this.sinceSpread)
      this.sinceSpread = 0
    }
    this.burn(seconds)
  }

  private burn(seconds: number): void {
    const { entities } = this
    const { x, z, scale, status, integrity, burnTime, burnPace } = entities.fields
    const gone: number[] = []
    for (let slot = 0; slot < entities.count; slot++) {
      if (!isBurning(entities, slot)) continue
      const id = entities.idAt(slot)
      const { model: { size }, burnsAway } = typeOf(entities, slot)
      const duration = burnDuration(size, burnsAway)
      const before = burnTime[slot]
      const time = before + seconds * burnPace[slot]
      // A factor, so that it adds to any other damage and never goes below 0.
      const loss = integrityAfter(Math.min(time / duration, 1)) / integrityAfter(before / duration)
      entities.set(id, 'integrity', integrity[slot] * loss)
      entities.set(id, 'burnTime', Math.min(time, duration))
      const scorched = Math.floor(groundBurn(size, time, burnsAway) * SCORCH_STEPS)
      if (scorched > Math.floor(groundBurn(size, before, burnsAway) * SCORCH_STEPS)) {
        const radius = size * scale[slot] * SCORCH_RADIUS
        this.scorch.burn(x[slot], z[slot], radius, (SCORCH_AMOUNT * scorched) / SCORCH_STEPS)
      }
      if (time < duration) continue
      if (burnsAway) {
        gone.push(id)
        continue
      }
      entities.set(id, 'status', status[slot] & ~STATUS.burning)
      entities.set(id, 'combustible', 0)
    }
    // Not before, since removing things moves others to different slots.
    for (const id of gone) entities.remove(id)
  }

  private spread(seconds: number): void {
    const { entities, random } = this
    const { x, z, burnTime } = entities.fields
    const sources: { slot: number; heat: number; reach: number }[] = []
    for (let slot = 0; slot < entities.count; slot++) {
      if (!isBurning(entities, slot)) continue
      const { model, burnsAway } = typeOf(entities, slot)
      const heat = burnHeat(model.size, burnTime[slot], burnsAway)
      const reach = burnsAway ? GRASS_SPREAD_DISTANCE : SPREAD_DISTANCE
      if (heat > 0) sources.push({ slot, heat, reach })
    }
    if (sources.length === 0) return

    // What can catch fire, by squares as wide as the reach, so that each fire
    // only has to look at the squares around it.
    const columns = Math.ceil((entities.cellsX * 2) / REACH) + 2
    const squareAt = (x: number, z: number) => (Math.floor(z / REACH) + 1) * columns + Math.floor(x / REACH) + 1
    const squares = new Map<number, number[]>()
    for (let slot = 0; slot < entities.count; slot++) {
      if (!canIgnite(entities, slot)) continue
      const square = squareAt(x[slot], z[slot])
      const others = squares.get(square)
      if (others) others.push(slot)
      else squares.set(square, [slot])
    }

    for (const { slot, heat, reach } of sources) {
      const center = squareAt(x[slot], z[slot])
      for (const row of [-columns, 0, columns]) {
        for (const column of [-1, 0, 1]) {
          for (const other of squares.get(center + row + column) ?? []) {
            const distance = Math.hypot(x[other] - x[slot], z[other] - z[slot])
            if (distance > reach * 3 || isBurning(entities, other)) continue
            const chance = ignitionChance(distance, reach, SPREAD_RATE * heat * seconds)
            if (random() < chance) ignite(entities, other, random)
          }
        }
      }
    }
  }
}

/** The share of integrity left after part of a burn, from 0 to 1. Falls evenly. */
function integrityAfter(burned: number): number {
  return 1 - (1 - INTEGRITY_LEFT) * burned
}

/**
 * The chance that heat sets fire to something at a distance, which falls off
 * along a bell curve. Heat adds up: twice as much has the same chance as being
 * exposed to it two times.
 */
function ignitionChance(distance: number, spread: number, heat: number): number {
  return 1 - Math.exp(-heat * Math.exp(-(distance ** 2) / (2 * spread ** 2)))
}

function canIgnite(entities: EntityStore, slot: number): boolean {
  return entities.fields.combustible[slot] !== 0 && !isBurning(entities, slot)
}

function ignite(entities: EntityStore, slot: number, random: () => number): void {
  const id = entities.idAt(slot)
  entities.set(id, 'burnPace', PACES[0] + (PACES[1] - PACES[0]) * random())
  entities.set(id, 'status', entities.fields.status[slot] | STATUS.burning)
}

function typeOf(entities: EntityStore, slot: number): EntityType {
  return entityType(entities.types[entities.typeIndex[slot]])
}

/** A number from 0 to 1 that looks random, and is always the same for a position. */
export function variationAt(x: number, z: number): number {
  const value = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return value - Math.floor(value)
}
