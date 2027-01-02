import type { Beacon, BeaconStore } from '../world/beacons.ts'
import type { Entity } from '../world/entities.ts'
import {
  entityPlacementProblem,
  placementPoint,
  placementProblem,
  type PlacementMap,
  type PlacementProblem,
} from '../world/unit-placement.ts'
import type { Unit } from '../world/units.ts'
import type { History } from './history.ts'
import type { SelectedId } from './selection.ts'

export type EntityChange = Partial<Omit<Entity, 'type'>>
export type UnitChange = Partial<Omit<Unit, 'type'>>
export type BeaconChange = Partial<Omit<Beacon, 'type'>>
/** A change to whichever kind of thing is selected. */
export type Change = EntityChange | UnitChange | BeaconChange

type Thing = Entity | Unit | Beacon
type AdjustableMap = PlacementMap & { beacons: BeaconStore }

/** What the adjuster needs from the stores, which are otherwise different. */
interface Store<T> {
  get(id: number): T | undefined
  remove(id: number): T | undefined
  restore(id: number, thing: Readonly<T>): void
}

const BYTES_PER_EDIT = 400

/**
 * Moves, changes and removes single entities, units and beacons. Changes show at once,
 * and all until finish() are undone together, such as those of one drag.
 */
export class Adjuster {
  private readonly map: AdjustableMap
  private readonly history: History
  private edit: { which: SelectedId; before: Thing } | undefined

  constructor(map: AdjustableMap, history: History) {
    this.map = map
    this.history = history
  }

  /** Whether there are changes to finish. */
  get isActive(): boolean {
    return this.edit !== undefined
  }

  /** What is being changed. */
  get adjusting(): SelectedId | undefined {
    return this.edit?.which
  }

  /** Moves something as near to a position as it can stand, or returns why it can't. */
  move(which: SelectedId, to: { x: number; z: number }): PlacementProblem | undefined {
    if (which.kind !== 'unit') return this.change(which, { x: to.x, z: to.z })
    const unit = this.map.units.get(which.id)
    return unit && this.change(which, placementPoint(unit.type, to))
  }

  /** Changes some values, or returns why they can't be, and leaves them all as they were. */
  change(which: SelectedId, change: Change): PlacementProblem | undefined {
    const { map } = this
    switch (which.kind) {
      case 'unit':
        return this.apply(which, map.units, change as UnitChange, (unit) => placementProblem(map, unit.type, unit))
      case 'entity':
        return this.apply(which, map.entities, change as EntityChange, (entity) => entityPlacementProblem(map, entity))
      case 'beacon':
        return this.apply(which, map.beacons, change as BeaconChange, ({ x, z }) =>
          map.ground.cellAt(x, z) < 0 ? 'off the map' : undefined)
    }
  }

  /** Makes the changes undoable. */
  finish(): void {
    const { edit } = this
    this.edit = undefined
    const after = edit && this.read(edit.which)
    if (edit && after) this.record(edit.which, edit.before, after)
  }

  /** Returns whether there was something to remove. */
  remove(which: SelectedId): boolean {
    this.finish()
    const removed = this.storeOf(which).remove(which.id)
    if (removed) this.record(which, removed, undefined)
    return removed !== undefined
  }

  private apply<T extends Thing>(
    which: SelectedId,
    store: Store<T>,
    change: Partial<T>,
    findProblem: (thing: T) => PlacementProblem | undefined,
  ): PlacementProblem | undefined {
    const current = store.get(which.id)
    if (!current) return undefined
    const names = Object.keys(change) as (keyof T)[]
    if (names.every((name) => current[name] === change[name])) return undefined
    if (this.edit && (this.edit.which.kind !== which.kind || this.edit.which.id !== which.id)) this.finish()
    const before = { ...current }
    const after = { ...before, ...change }
    // Out of the way while checking, or it would be in its own.
    store.remove(which.id)
    const needsRoom = names.some((name) => name === 'x' || name === 'z' || name === 'scale')
    const problem = needsRoom ? findProblem(after) : undefined
    store.restore(which.id, problem ? before : after)
    if (!problem) this.edit ??= { which: { kind: which.kind, id: which.id }, before }
    return problem
  }

  private record(which: SelectedId, before: Thing, after: Thing | undefined): void {
    const store = this.storeOf(which)
    const replace = (thing: Thing | undefined) => {
      store.remove(which.id)
      if (thing) store.restore(which.id, thing)
      return undefined // No heights change.
    }
    this.history.push({
      bytes: BYTES_PER_EDIT,
      undo: () => replace(before),
      redo: () => replace(after),
    })
  }

  private read(which: SelectedId): Thing | undefined {
    const thing = this.storeOf(which).get(which.id)
    return thing && { ...thing }
  }

  private storeOf({ kind }: SelectedId): Store<Thing> {
    const { entities, units, beacons } = this.map
    return { entity: entities, unit: units, beacon: beacons }[kind] as Store<Thing>
  }
}
