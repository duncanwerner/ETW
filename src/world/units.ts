import { cellsAround, forEachCell } from './cells.ts'
import { CELL_SIZE } from './ground-grid.ts'
import { unionRegions, type Region } from './heightmap.ts'
import { isMobile, unitType } from './unit-types.ts'

export interface Unit {
  /** Name of its type. */
  type: string
  /** Whose side it is on. Has no meaning beyond being the same as others, or not. */
  team: string
  /** Position in meters. Height isn't stored: it follows from the type and the ground. */
  x: number
  z: number
  /** Where it faces, in radians clockwise from north. */
  heading: number
  /** In meters per second, toward its heading. Below 0 when it backs up. */
  speed: number
  /** Its condition, from 1 when intact to 0 when destroyed. */
  integrity: number
  /** What is happening to it: any of the STATUS flags of entities, added together. */
  status: number
  /** Whether its lamp is on, if its type has one. */
  lamp: boolean
}

export type NewUnit = Pick<Unit, 'type' | 'team' | 'x' | 'z'> & Partial<Unit>

/** Values that can change without the unit moving. */
type ChangeableField = 'heading' | 'integrity' | 'status'

/**
 * The units on a map, and which grid cells the immobile ones occupy. Unlike
 * entities, most of them move, and there are hundreds and not many thousands.
 */
export class UnitStore {
  readonly cellsX: number
  readonly cellsZ: number
  /** Increases with every change, so saving and drawing know when to run. */
  revision = 0
  private readonly units = new Map<number, Unit>()
  /** The id of the tower covering each cell, row by row along z, or 0. */
  private readonly occupants: Uint32Array
  private nextId = 1
  private changed: Region | undefined

  /** Takes the size of the map in meters. */
  constructor({ width, depth }: { width: number; depth: number }) {
    this.cellsX = width / CELL_SIZE
    this.cellsZ = depth / CELL_SIZE
    this.occupants = new Uint32Array(this.cellsX * this.cellsZ)
  }

  get count(): number {
    return this.units.size
  }

  get(id: number): Readonly<Unit> | undefined {
    return this.units.get(id)
  }

  /** All units with their ids. Removing units while going through them is fine. */
  entries(): IterableIterator<[number, Readonly<Unit>]> {
    return this.units.entries()
  }

  /** Whether a tower stands in a cell. */
  isBlocked(cell: number): boolean {
    return this.occupants[cell] !== 0
  }

  /** The id of the tower in a cell, or 0. */
  towerAt(cell: number): number {
    return this.occupants[cell]
  }

  /** Whether a tower stands in any cell that a circle overlaps. With a radius of 0, looks at one cell. */
  isBlockedWithin(x: number, z: number, radius: number): boolean {
    let isBlocked = false
    forEachCell(this, x, z, Math.max(radius, 1e-6), (cell) => (isBlocked ||= this.isBlocked(cell)))
    return isBlocked
  }

  /** Adds a unit and returns its id. Doesn't check that it fits: see placementProblem(). */
  add(unit: NewUnit): number {
    const id = this.nextId++
    this.insert(id, { heading: 0, speed: 0, integrity: 1, status: 0, lamp: false, ...unit })
    return id
  }

  /** Puts back a removed unit under the id it had. */
  restore(id: number, unit: Readonly<Unit>): void {
    if (id >= this.nextId || this.units.has(id)) throw new Error(`Cannot restore unit ${id}`)
    this.insert(id, { ...unit })
  }

  remove(id: number): Unit | undefined {
    const unit = this.units.get(id)
    if (!unit) return undefined
    this.units.delete(id)
    this.forEachOccupied(unit, (cell) => {
      if (this.occupants[cell] === id) this.occupants[cell] = 0
    })
    this.revision++
    return unit
  }

  set(id: number, field: ChangeableField, value: number): void {
    const unit = this.units.get(id)
    if (!unit || unit[field] === value) return
    unit[field] = value
    this.revision++
  }

  /** Changes where a unit is and how it moves. Not for towers, which occupy cells. */
  move(id: number, to: Pick<Unit, 'x' | 'z' | 'heading' | 'speed'>): void {
    const unit = this.units.get(id)
    if (!unit || !isMobile(unitType(unit.type))) return
    const { x, z, heading, speed } = to
    if (unit.x === x && unit.z === z && unit.heading === heading && unit.speed === speed) return
    unit.x = x
    unit.z = z
    unit.heading = heading
    unit.speed = speed
    this.revision++
  }

  /** The id of a unit like this one, such as the same one in a copy of a map. */
  findMatch({ type, team, x, z }: Unit): number | undefined {
    for (const [id, unit] of this.units) {
      if (unit.x === x && unit.z === z && unit.type === type && unit.team === team) return id
    }
    return undefined
  }

  /** Returns the cells around every tower that came or went since the last call. */
  takeChanges(): Region | undefined {
    const { changed } = this
    this.changed = undefined
    return changed
  }

  /** Copies of all units. Ids are not kept. */
  toSaved(): Unit[] {
    return Array.from(this.units.values(), (unit) => ({ ...unit }))
  }

  static fromSaved(size: { width: number; depth: number }, saved: readonly Unit[]): UnitStore {
    const store = new UnitStore(size)
    for (const unit of saved) store.add(unit)
    return store
  }

  private insert(id: number, unit: Unit): void {
    this.units.set(id, unit)
    this.forEachOccupied(unit, (cell) => {
      if (this.occupants[cell] === 0) this.occupants[cell] = id
    })
    this.revision++
  }

  private forEachOccupied({ type: name, x, z }: Unit, visit: (cell: number) => void): void {
    const type = unitType(name)
    if (isMobile(type)) return
    forEachCell(this, x, z, type.footprint, visit)
    const cells = cellsAround(this, x, z, type.footprint)
    this.changed = this.changed ? unionRegions(this.changed, cells) : cells
  }
}
