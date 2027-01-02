import { estimateIntegrity, type Beam, type IntegrityRange } from '../world/sensors.ts'
import { CELL_SIZE } from '../world/ground-grid.ts'
import type { Unit, UnitStore } from '../world/units.ts'
import { MAP_REACH, type LocalMaps } from './local-map.ts'
import { observerFor, sightBetween, sweep } from './sight.ts'
import type { SightGrid } from './sight-grid.ts'

/** Seconds of game time in which every unit looks around once. */
export const LOOK_INTERVAL = 0.5
/** Most units that look around in one tick. With more, they do it less often. */
const MAX_TURNS = 20

/**
 * Fills in the maps of units with what their sensors find out. Units take turns,
 * to spread the work over ticks. In each round every unit goes over the ground
 * around it once, and every pair of units is checked once for both. Sensors can
 * turn far in between, so each look covers all that they passed since the last.
 */
export class Sensing {
  private readonly grid: SightGrid
  private readonly units: UnitStore
  private readonly maps: LocalMaps
  /** The units of this round, and whose turn it is. */
  private round: number[] = []
  private next = 0
  /** Turns that are due. Fractions add up over ticks. */
  private due: number
  private lastUpdate = 0
  /** What units are sorted by in each round. Stays the same, so that a round has passed between two turns. */
  private readonly places = new Map<number, number>()
  private readonly random: () => number
  /** When each unit had its last turn and the one before. */
  private readonly turns = new Map<number, { last: number; before: number }>()

  /** What is random is when units take their turns. */
  constructor(grid: SightGrid, maps: LocalMaps, random: () => number = () => 0) {
    this.random = random
    this.due = 1 - random()
    this.grid = grid
    this.units = grid.units
    this.maps = maps
  }

  /** Call every tick with the seconds of game time since the start. */
  update(now: number): void {
    if (now <= this.lastUpdate) return
    this.due += ((now - this.lastUpdate) / LOOK_INTERVAL) * this.units.count
    this.lastUpdate = now
    // Nobody needs to look twice at the same moment.
    this.due = Math.min(this.due, MAX_TURNS, this.units.count)
    for (; this.due >= 1; this.due--) {
      if (this.next >= this.round.length) this.startRound()
      const id = this.round[this.next]
      const unit = this.units.get(id)
      if (unit) this.takeTurn(id, unit, now)
      this.next++
    }
  }

  private startRound(): void {
    const { places } = this
    for (const id of places.keys()) if (!this.units.get(id)) places.delete(id)
    for (const [id] of this.units.entries()) if (!places.has(id)) places.set(id, this.random())
    this.round = [...places.keys()].sort((a, b) => places.get(a)! - places.get(b)!)
    this.next = 0
    for (const id of this.turns.keys()) if (!this.units.get(id)) this.turns.delete(id)
  }

  private takeTurn(id: number, unit: Readonly<Unit>, now: number): void {
    const { grid, units, round, next } = this
    const since = this.turns.get(id)?.last ?? now
    const observer = observerFor(grid, id, unit, since, now)
    this.lookAtGround(id, observer, now)
    // Half of the others, and they look at the rest in their turns.
    const count = round.length
    for (let step = 1; step <= count / 2; step++) {
      // With an even number, the one opposite is reached from both sides.
      if (step === count / 2 && next >= step) break
      const otherId = round[(next + step) % count]
      const other = units.get(otherId)
      if (!other) continue
      // Nothing reaches farther than the maps.
      const distance = Math.hypot(other.x - unit.x, other.z - unit.z)
      if (distance > MAP_REACH) continue
      const otherObserver = observerFor(grid, otherId, other, since, now)
      const { aSeesB, bSeesA } = sightBetween(grid, observer, otherObserver)
      this.report(id, aSeesB, otherId, other, distance, otherObserver.isLit, now)
      this.report(otherId, bSeesA, id, unit, distance, observer.isLit, now)
    }
  }

  private lookAtGround(id: number, observer: ReturnType<typeof observerFor>, now: number): void {
    const { grid } = this
    const map = this.maps.of(id)
    if (!map) return
    const { last, before } = this.turns.get(id) ?? { last: -Infinity, before: -Infinity }
    // If the place where another should be was looked at in the last turn, the
    // whole round since then would have shown it. If it didn't, it has left.
    for (const [other, { position }] of map.contacts) {
      const { x, z } = position.value
      if (position.seenAt < before && map.groundAt(x, z)?.seenAt === last) map.contacts.delete(other)
    }
    sweep(grid, observer, (cell, seesPaths) => {
      const column = cell % grid.cellsX
      const row = (cell - column) / grid.cellsX
      const x = (column + 0.5) * CELL_SIZE
      const z = (row + 0.5) * CELL_SIZE
      map.seeGround(x, z, grid, cell, now)
      if (seesPaths) map.seePath(x, z, grid.paved[cell] === 1, now)
    })
    this.turns.set(id, { last: now, before: last })
  }

  private report(
    id: number,
    beams: readonly Beam[],
    otherId: number,
    { x, z, type, team, integrity }: Readonly<Unit>,
    distance: number,
    isLit: boolean,
    now: number,
  ): void {
    if (beams.length === 0) return
    // Details are as hard to tell in the dark as anything else. A lamp only gives away that it is there.
    type Detail = 'typeRange' | 'teamRange' | 'integrityRange'
    const reachFor = ({ sensor, reach }: Beam, detail: Detail) => sensor[detail] * (isLit ? 1 : reach / sensor.range)
    const isWithin = (detail: Detail) => beams.some((beam) => distance <= reachFor(beam, detail))
    // The sensor that can tell most exactly decides.
    let damage: IntegrityRange | undefined
    for (const beam of beams) {
      const farthest = reachFor(beam, 'integrityRange')
      if (distance > farthest) continue
      const estimate = estimateIntegrity(beam.sensor, integrity, distance, farthest)
      if (!damage || estimate.high - estimate.low < damage.high - damage.low) damage = estimate
    }
    const sighting = {
      position: { x, z },
      type: isWithin('typeRange') ? type : undefined,
      team: isWithin('teamRange') ? team : undefined,
      integrity: damage,
    }
    this.maps.of(id)?.seeUnit(otherId, sighting, now)
  }
}
