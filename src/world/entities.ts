import { DROPPED_TYPES, entityType, type EntityType } from './entity-types.ts'
import { CELL_SIZE } from './ground-grid.ts'
import { unionRegions, type Region } from './heightmap.ts'

/**
 * The values stored for every entity, with their defaults. To add one, add it
 * here: entities in maps saved earlier get the default.
 */
export const ENTITY_FIELDS = {
  /** Position in meters. Height isn't stored: entities stand on the ground. */
  x: 0,
  z: 0,
  /** About the vertical axis, in radians. */
  rotation: 0,
  scale: 1,
  /** How well it resists being damaged, from 0 to 1. */
  strength: 1,
  /** Its condition, from 1 when intact to 0 when destroyed. */
  integrity: 1,
  /** Whether it can burn: 1 if so, otherwise 0. Burning out sets it to 0. */
  combustible: 0,
  /** What is happening to it: any of the STATUS flags, added together. */
  status: 0,
  /** Seconds that it has burned, at the usual speed. Stays when the fire is out. */
  burnTime: 0,
  /** How fast it burns, as a factor of the usual speed. Chosen when it catches fire. */
  burnPace: 1,
}

/** Each is a separate bit. There is room for 24. */
export const STATUS = {
  burning: 1,
} as const

export type EntityField = keyof typeof ENTITY_FIELDS
export type Entity = { type: string } & Record<EntityField, number>
/** Anything left out takes the default of the type, or else of the field. */
export type NewEntity = { type: string; x: number; z: number } & Partial<Entity>

/** Fields that decide which cells an entity covers, and so can't change. */
type PlacementField = 'x' | 'z' | 'scale'

/**
 * Fields that don't decide how the map is drawn. Some change every frame during
 * a fire, which would be slow if each change redrew the area.
 */
const UNDRAWN_FIELDS: readonly EntityField[] = ['strength', 'integrity', 'burnTime', 'burnPace']

/** Side length in meters of the squares that entities are looked up by. */
const SQUARE_SIZE = 8

/** Entities as they are written to storage. Entity ids are not kept. */
export interface SavedEntities {
  types: string[]
  /** Index into types, for each entity. */
  type: Uint16Array<ArrayBuffer>
  /** One value per entity, by field name. */
  fields: Record<string, Float32Array<ArrayBuffer>>
}

const FIELD_NAMES = Object.keys(ENTITY_FIELDS) as EntityField[]

/**
 * Trees, rocks and other static things on a map, and which grid cells they
 * occupy. Each field is one array with a slot per entity. Slots are kept
 * contiguous by moving the last entity into any gap, so refer to entities by
 * id, which never changes and is never reused.
 */
export class EntityStore {
  readonly cellsX: number
  readonly cellsZ: number
  /**
   * The id of the entity covering each cell, row by row along z, or 0. That alone
   * doesn't stop units: see isBlocked().
   */
  readonly occupants: Uint32Array<ArrayBuffer>
  /** Increases with every change, so saving knows when to run. */
  revision = 0
  /** Type names, as indexed by typeIndex. */
  readonly types: string[] = []
  typeIndex = new Uint16Array(64)
  fields = Object.fromEntries(
    FIELD_NAMES.map((name) => [name, new Float32Array(64)]),
  ) as Record<EntityField, Float32Array<ArrayBuffer>>
  private ids = new Uint32Array(64)
  private readonly slots = new Map<number, number>()
  /** Ids of the entities centered in each square, including those that occupy no cells. */
  private readonly squares = new Map<number, number[]>()
  private nextId = 1
  private changed: Region | undefined

  /** Takes the size of the map in meters. */
  constructor({ width, depth }: { width: number; depth: number }) {
    this.cellsX = width / CELL_SIZE
    this.cellsZ = depth / CELL_SIZE
    this.occupants = new Uint32Array(this.cellsX * this.cellsZ)
  }

  /** Entities are in slots from 0 up to this. */
  get count(): number {
    return this.slots.size
  }

  has(id: number): boolean {
    return this.slots.has(id)
  }

  /** The id of the entity in a slot. */
  idAt(slot: number): number {
    return this.ids[slot]
  }

  get(id: number): Entity | undefined {
    const slot = this.slots.get(id)
    if (slot === undefined) return undefined
    const entity = { type: this.types[this.typeIndex[slot]] } as Entity
    for (const name of FIELD_NAMES) entity[name] = this.fields[name][slot]
    return entity
  }

  /** Whether something in a cell stops units. Traversible things don't. */
  isBlocked(cell: number): boolean {
    const id = this.occupants[cell]
    return id !== 0 && !this.entityType(id)?.traversible
  }

  entityType(id: number): EntityType | undefined {
    const slot = this.slots.get(id)
    return slot === undefined ? undefined : entityType(this.types[this.typeIndex[slot]])
  }

  /**
   * Whether every cell the entity would cover is on the map and free. Things that
   * cover none, like grass, still need the cell they are in to be free.
   */
  canPlace({ type, x, z, scale = 1 }: NewEntity): boolean {
    if (x < 0 || z < 0 || x >= this.cellsX * CELL_SIZE || z >= this.cellsZ * CELL_SIZE) return false
    const { footprint } = entityType(type)
    if (footprint === 0) {
      return this.occupants[Math.floor(z / CELL_SIZE) * this.cellsX + Math.floor(x / CELL_SIZE)] === 0
    }
    let free = true
    this.forEachCell(x, z, footprint * scale, (cell) => {
      if (this.occupants[cell] !== 0) free = false
    })
    return free
  }

  /**
   * Adds an entity and returns its id. Doesn't check for overlap: cells that
   * are already taken stay with their current occupant. See canPlace().
   */
  add(entity: NewEntity): number {
    const id = this.nextId++
    this.insert(id, entity)
    return id
  }

  /** Puts back a removed entity under the id it had. */
  restore(id: number, entity: Entity): void {
    if (id >= this.nextId || this.slots.has(id)) throw new Error(`Cannot restore entity ${id}`)
    this.insert(id, entity)
  }

  remove(id: number): Entity | undefined {
    const entity = this.get(id)
    const slot = this.slots.get(id)
    if (!entity || slot === undefined) return undefined
    const footprint = entityType(entity.type).footprint * entity.scale
    this.forEachCell(entity.x, entity.z, footprint, (cell) => {
      if (this.occupants[cell] === id) this.occupants[cell] = 0
    })
    this.markChanged(entity.x, entity.z, footprint)
    const square = this.squares.get(this.squareAt(entity.x, entity.z))!
    square[square.indexOf(id)] = square[square.length - 1]
    square.pop()

    const last = this.count - 1
    if (slot !== last) {
      const moved = this.ids[last]
      this.ids[slot] = moved
      this.typeIndex[slot] = this.typeIndex[last]
      for (const name of FIELD_NAMES) this.fields[name][slot] = this.fields[name][last]
      this.slots.set(moved, slot)
    }
    this.slots.delete(id)
    return entity
  }

  /** Removes everything. */
  clear(): void {
    if (this.count === 0) return
    this.slots.clear()
    this.squares.clear()
    this.occupants.fill(0)
    this.changed = { x0: 0, z0: 0, x1: this.cellsX - 1, z1: this.cellsZ - 1 }
    this.revision++
  }

  /** Changes one value of an entity, such as its integrity. */
  set(id: number, field: Exclude<EntityField, PlacementField>, value: number): void {
    const slot = this.slots.get(id)
    if (slot === undefined) return
    this.fields[field][slot] = value
    if (UNDRAWN_FIELDS.includes(field)) this.revision++
    else this.markChanged(this.fields.x[slot], this.fields.z[slot], 0)
  }

  /** The id of an entity with this type and position, such as the same one in a copy of a map. */
  findMatch({ type, x, z }: { type: string; x: number; z: number }): number | undefined {
    for (let slot = 0; slot < this.count; slot++) {
      if (this.fields.x[slot] !== x || this.fields.z[slot] !== z) continue
      if (this.types[this.typeIndex[slot]] === type) return this.ids[slot]
    }
    return undefined
  }

  /** Ids of the entities centered within a radius of a point. */
  findWithin(x: number, z: number, radius: number): number[] {
    const found: number[] = []
    const first = this.squareAt(x - radius, z - radius)
    const columns = this.squareAt(x + radius, z - radius) - first
    const last = this.squareAt(x - radius, z + radius)
    for (let row = first; row <= last; row += this.cellsX) {
      for (let square = row; square <= row + columns; square++) {
        for (const id of this.squares.get(square) ?? []) {
          const slot = this.slots.get(id)!
          const dx = this.fields.x[slot] - x
          const dz = this.fields.z[slot] - z
          if (dx * dx + dz * dz <= radius * radius) found.push(id)
        }
      }
    }
    return found
  }

  /** Returns the cells around everything that changed since the last call. */
  takeChanges(): Region | undefined {
    const { changed } = this
    this.changed = undefined
    return changed
  }

  toSaved(): SavedEntities {
    const fields: SavedEntities['fields'] = {}
    for (const name of FIELD_NAMES) fields[name] = this.fields[name].slice(0, this.count)
    return { types: [...this.types], type: this.typeIndex.slice(0, this.count), fields }
  }

  static fromSaved(size: { width: number; depth: number }, saved: SavedEntities): EntityStore {
    const store = new EntityStore(size)
    for (let i = 0; i < saved.type.length; i++) {
      if (DROPPED_TYPES.includes(saved.types[saved.type[i]])) continue
      const entity: NewEntity = { type: saved.types[saved.type[i]], x: 0, z: 0 }
      for (const name of FIELD_NAMES) {
        const values = saved.fields[name]
        if (values) entity[name] = values[i]
      }
      store.add(entity)
    }
    return store
  }

  private insert(id: number, entity: NewEntity): void {
    const type = entityType(entity.type)
    const slot = this.count
    if (slot === this.ids.length) this.grow()
    let index = this.types.indexOf(entity.type)
    if (index < 0) index = this.types.push(entity.type) - 1
    this.typeIndex[slot] = index
    for (const name of FIELD_NAMES) {
      this.fields[name][slot] = entity[name] ?? type.defaults[name] ?? ENTITY_FIELDS[name]
    }
    this.ids[slot] = id
    this.slots.set(id, slot)

    // Read back the stored values: they were rounded to 32 bits, and remove()
    // must arrive at exactly the same cells.
    const x = this.fields.x[slot]
    const z = this.fields.z[slot]
    const footprint = type.footprint * this.fields.scale[slot]
    this.forEachCell(x, z, footprint, (cell) => {
      if (this.occupants[cell] === 0) this.occupants[cell] = id
    })
    const square = this.squareAt(x, z)
    const others = this.squares.get(square)
    if (others) others.push(id)
    else this.squares.set(square, [id])
    this.markChanged(x, z, footprint)
  }

  /** The square at a position, or the nearest one on the map. They are numbered row by row, cellsX apart. */
  private squareAt(x: number, z: number): number {
    const square = (position: number, cells: number) =>
      Math.floor(Math.min(Math.max(position, 0), cells * CELL_SIZE - 1) / SQUARE_SIZE)
    return square(z, this.cellsZ) * this.cellsX + square(x, this.cellsX)
  }

  private grow(): void {
    const capacity = this.ids.length * 2
    const ids = new Uint32Array(capacity)
    ids.set(this.ids)
    this.ids = ids
    const typeIndex = new Uint16Array(capacity)
    typeIndex.set(this.typeIndex)
    this.typeIndex = typeIndex
    for (const name of FIELD_NAMES) {
      const values = new Float32Array(capacity)
      values.set(this.fields[name])
      this.fields[name] = values
    }
  }

  /** Visits every cell that a circle overlaps, even slightly. */
  private forEachCell(x: number, z: number, radius: number, visit: (cell: number) => void): void {
    if (radius <= 0) return
    const { x0, z0, x1, z1 } = this.cellsAround(x, z, radius)
    // Distance along one axis from a position to the nearest part of a cell.
    const gap = (position: number, cell: number) =>
      Math.max(cell * CELL_SIZE - position, position - (cell + 1) * CELL_SIZE, 0)
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        if (Math.hypot(gap(x, cx), gap(z, cz)) < radius) visit(cz * this.cellsX + cx)
      }
    }
  }

  private cellsAround(x: number, z: number, radius: number): Region {
    const cell = (position: number, count: number) =>
      Math.min(Math.max(Math.floor(position / CELL_SIZE), 0), count - 1)
    return {
      x0: cell(x - radius, this.cellsX),
      z0: cell(z - radius, this.cellsZ),
      x1: cell(x + radius, this.cellsX),
      z1: cell(z + radius, this.cellsZ),
    }
  }

  private markChanged(x: number, z: number, radius: number): void {
    const cells = this.cellsAround(x, z, radius)
    this.changed = this.changed ? unionRegions(this.changed, cells) : cells
    this.revision++
  }
}
