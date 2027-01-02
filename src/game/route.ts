import { CELL_SIZE } from '../world/ground-grid.ts'
import { SEA_LEVEL } from '../world/heightmap.ts'
import { isMobile, unitType, type Medium, type UnitType } from '../world/unit-types.ts'
import { MAP_SIDE, type LocalMap } from './local-map.ts'
import { paceOn, PATH_BOOST } from './pace.ts'

export interface Point {
  x: number
  z: number
}

/** Where a route should lead. */
export interface Target extends Point {
  /** How near is near enough, in meters. */
  within: number
}

export interface Route {
  /** To drive to one after the other in straight lines. Without where the unit is. */
  points: Point[]
  /** There is no way to the target as far as the unit knows, so this only leads closer. */
  isPartial: boolean
}

/** What a unit plans by. All of it is what it believes, except for its type and where the world ends. */
export interface Surroundings {
  type: UnitType
  map: LocalMap
  /** Seconds of game time since the start. */
  now: number
  /** Size of the world in meters. */
  width: number
  depth: number
  /** Other units to stay clear of. */
  others: readonly Obstruction[]
}

/** Another unit, and how far the centers have to stay apart. */
export interface Obstruction extends Point {
  room: number
}

/** Units seen longer ago than this have probably moved on, in seconds. */
const UNITS_LAST = 3
/** Radius to assume for units of unknown type, in meters. */
const USUAL_FOOTPRINT = 2.5
/** Space to leave on straight lines that skip parts of the route, in meters. */
const MARGIN = 0.25
/** The longest of those lines, in meters. */
const LONGEST_LINE = 40
/** Distance between the places checked along a line, in meters. */
const CHECK_EVERY = 0.5
/** And closer ones at its start, because a unit there may be touching something. */
const CHECK_FIRST = [0.02, 0.08, 0.2]
/** Cells in each direction in which a unit looks for a start, as it is rarely in the middle of one. */
const START_REACH = 3

const CELLS = MAP_SIDE * MAP_SIDE
const DIAGONAL = Math.SQRT2
const NEIGHBORS = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
] as const

// Only used within a search, and kept to not allocate them each time.
const costs = new Float64Array(CELLS)
const cameFrom = new Int32Array(CELLS)
const isDone = new Uint8Array(CELLS)
/** Whether a unit can be in the middle of a cell: 0 if not worked out yet, 1 if it can, 2 if not. */
const openness = new Uint8Array(CELLS)
/** What stops a unit in each cell: 0 if not looked up yet, then one of those below. */
const barriers = new Uint8Array(CELLS)
const NOTHING = 1
const GROUND = 2
const OBSTACLE = 3
/** Average heights, NaN if unknown, or Infinity if not looked up yet. */
const heights = new Float64Array(CELLS)
/** By footprint, the other cells that reach into a unit in the middle of a cell, as columns and rows from it. */
const reached = new Map<number, (readonly [number, number])[]>()

/** Units that a unit knows to be near, and that would be in its way. */
export function unitsNear({ x, z }: Point, type: UnitType, map: LocalMap, now: number, reach: number): Obstruction[] {
  const near: Obstruction[] = []
  for (const { position, type: known } of map.contacts.values()) {
    if (now - position.seenAt > UNITS_LAST) continue
    const other = known && unitType(known.value)
    // Towers are among the obstacles, and aircraft above them.
    if (other && (other.operatesOn.air || !isMobile(other))) continue
    const { value } = position
    if (Math.hypot(value.x - x, value.z - z) > reach) continue
    near.push({ x: value.x, z: value.z, room: type.footprint + (other ? other.footprint : USUAL_FOOTPRINT) })
  }
  return near
}

/**
 * Finds the quickest route, as far as the unit knows. Unknown ground counts as
 * level and passable. Where the target is off the unit's map, the route ends at
 * the edge, and the rest counts as a straight line. Also tells how many cells
 * it took, which is a measure of work that is the same on any computer.
 */
export function findRoute(from: Point, target: Target, surroundings: Surroundings): { route: Route; work: number } {
  const { type, map, others, now, width, depth } = surroundings
  const { corner } = map
  costs.fill(Infinity)
  isDone.fill(0)
  openness.fill(0)
  barriers.fill(0)
  heights.fill(Infinity)
  const nearby = cellsReachedBy(type.footprint)
  const xOf = (cell: number) => corner.x + ((cell % MAP_SIDE) + 0.5) * CELL_SIZE
  const zOf = (cell: number) => corner.z + (Math.floor(cell / MAP_SIDE) + 0.5) * CELL_SIZE
  const barrierOf = (cell: number): number => {
    if (barriers[cell] === 0) {
      const barrier = map.barrierAt(xOf(cell), zOf(cell), type, now)
      barriers[cell] = barrier === undefined ? NOTHING : barrier === 'ground' ? GROUND : OBSTACLE
    }
    return barriers[cell]
  }
  // The same as isClear() in the middle of a cell, but remembers what it looked up.
  const checkOpen = (cell: number): boolean => {
    const x = xOf(cell)
    const z = zOf(cell)
    if (x < 0 || z < 0 || x >= width || z >= depth || barrierOf(cell) !== NOTHING) return false
    for (const other of others) if (Math.hypot(other.x - x, other.z - z) < other.room) return false
    const column = cell % MAP_SIDE
    const row = (cell - column) / MAP_SIDE
    for (const [dx, dz] of nearby) {
      const [x, z] = [column + dx, row + dz]
      if (x < 0 || z < 0 || x >= MAP_SIDE || z >= MAP_SIDE) continue
      if (barrierOf(z * MAP_SIDE + x) === OBSTACLE) return false
    }
    return true
  }
  const isOpen = (cell: number): boolean => {
    if (openness[cell] === 0) openness[cell] = checkOpen(cell) ? 1 : 2
    return openness[cell] === 1
  }
  const heightOf = (cell: number): number => {
    if (heights[cell] === Infinity) heights[cell] = map.heightAt(xOf(cell), zOf(cell), now) ?? NaN
    return heights[cell]
  }
  const middle = (cell: number): Point => ({ x: xOf(cell), z: zOf(cell) })
  const usual = usualPace(type)
  const best = Math.max(type.maxSpeed.land, type.maxSpeed.water) * PATH_BOOST
  const distanceLeft = (x: number, z: number) => {
    const [dx, dz] = [target.x - x, target.z - z]
    return Math.max(Math.sqrt(dx * dx + dz * dz) - target.within, 0)
  }

  const queue = new Queue()
  const reach = (cell: number, cost: number, before: number) => {
    if (cost >= costs[cell]) return
    costs[cell] = cost
    cameFrom[cell] = before
    queue.add(cell, cost + distanceLeft(xOf(cell), zOf(cell)) / best)
  }
  const column = Math.floor((from.x - corner.x) / CELL_SIZE)
  const row = Math.floor((from.z - corner.z) / CELL_SIZE)
  const start = (isReachable: (to: Point) => boolean) => {
    for (let z = Math.max(row - START_REACH, 0); z <= Math.min(row + START_REACH, MAP_SIDE - 1); z++) {
      for (let x = Math.max(column - START_REACH, 0); x <= Math.min(column + START_REACH, MAP_SIDE - 1); x++) {
        const cell = z * MAP_SIDE + x
        if (isOpen(cell) && isReachable(middle(cell))) reach(cell, timeAlong(from, middle(cell), surroundings), -1)
      }
    }
  }
  start((to) => isLineClear(from, to, 0, surroundings))
  // It is in the middle of something, and can only get out.
  if (queue.size === 0) start(() => true)

  let end = -1
  let endCost = Infinity
  let nearest = -1
  let nearestDistance = distanceLeft(from.x, from.z)
  let work = 0
  for (let cell = queue.take(); cell >= 0 && queue.lastKey < endCost; cell = queue.take()) {
    if (isDone[cell]) continue
    isDone[cell] = 1
    work++
    const left = distanceLeft(xOf(cell), zOf(cell))
    if (left < nearestDistance) {
      nearest = cell
      nearestDistance = left
    }
    const x = cell % MAP_SIDE
    const z = (cell - x) / MAP_SIDE
    const isAtEdge = x === 0 || z === 0 || x === MAP_SIDE - 1 || z === MAP_SIDE - 1
    if (left === 0 || isAtEdge) {
      const cost = costs[cell] + left / usual
      if (cost < endCost) {
        end = cell
        endCost = cost
      }
      continue
    }
    const height = heightOf(cell)
    for (const [dx, dz] of NEIGHBORS) {
      const next = cell + dz * MAP_SIDE + dx
      if (isDone[next] || !isOpen(next)) continue
      const isDiagonal = dx !== 0 && dz !== 0
      // Not between two corners that touch, or around one.
      if (isDiagonal && !(isOpen(cell + dx) && isOpen(cell + dz * MAP_SIDE))) continue
      const length = CELL_SIZE * (isDiagonal ? DIAGONAL : 1)
      const there = heightOf(next)
      const pace = paceAt(xOf(next), zOf(next), there, (there - height) / length, surroundings)
      reach(next, costs[cell] + length / pace, cell)
    }
  }

  const isPartial = end < 0
  if (isPartial && others.length > 0) {
    // Perhaps they make way, or are waiting at the target themselves.
    const without = findRoute(from, target, { ...surroundings, others: [] })
    return { route: without.route, work: work + without.work }
  }
  const cells: number[] = []
  for (let cell = isPartial ? nearest : end; cell >= 0; cell = cameFrom[cell]) cells.push(cell)
  cells.reverse()
  return { route: { points: straighten(from, cells, middle, surroundings), isPartial }, work }
}

function cellsReachedBy(footprint: number): (readonly [number, number])[] {
  let cells = reached.get(footprint)
  if (!cells) {
    reached.set(footprint, (cells = []))
    const most = Math.ceil(footprint / CELL_SIZE)
    const gap = (away: number) => Math.max(Math.abs(away) - 0.5, 0) * CELL_SIZE
    for (let dz = -most; dz <= most; dz++) {
      for (let dx = -most; dx <= most; dx++) {
        if ((dx !== 0 || dz !== 0) && Math.hypot(gap(dx), gap(dz)) < footprint) cells.push([dx, dz])
      }
    }
  }
  return cells
}

/** Skips the cells of a route that straight lines can replace without taking longer. */
function straighten(
  from: Point,
  cells: readonly number[],
  middle: (cell: number) => Point,
  surroundings: Surroundings,
): Point[] {
  const points: Point[] = []
  let at = from
  let cost = 0
  for (let i = 0; i < cells.length; i++) {
    // Units are often closer to something than they would choose to be.
    const margin = i === 0 ? 0 : MARGIN
    for (let j = i + 1; j < cells.length; j++) {
      const to = middle(cells[j])
      if (Math.hypot(to.x - at.x, to.z - at.z) > LONGEST_LINE || !isLineClear(at, to, margin, surroundings)) break
      if (timeAlong(at, to, surroundings) <= (costs[cells[j]] - cost) * 1.01) i = j
    }
    at = middle(cells[i])
    cost = costs[cells[i]]
    points.push(at)
  }
  return points
}

/** Seconds to drive a route and then straight on to the target, or Infinity if something is in the way. */
export function timeFor(from: Point, points: readonly Point[], target: Target, surroundings: Surroundings): number {
  let time = 0
  let at = from
  for (const point of points) {
    if (!isLineClear(at, point, 0, surroundings)) return Infinity
    time += timeAlong(at, point, surroundings)
    at = point
  }
  const left = Math.hypot(target.x - at.x, target.z - at.z) - target.within
  return time + Math.max(left, 0) / usualPace(surroundings.type)
}

/** Whether nothing known is in the way within some meters of a route. */
export function isRouteClear(from: Point, points: readonly Point[], reach: number, surroundings: Surroundings): boolean {
  let left = reach
  let at = from
  for (const point of points) {
    const length = Math.hypot(point.x - at.x, point.z - at.z)
    const share = Math.min(left / Math.max(length, 1e-6), 1)
    const to = { x: at.x + (point.x - at.x) * share, z: at.z + (point.z - at.z) * share }
    if (!isLineClear(at, to, 0, surroundings)) return false
    left -= length
    if (left <= 0) return true
    at = point
  }
  return true
}

/** How much space there is around a point besides what the unit needs, in meters, up to a limit. */
export function spaceAround(point: Point, limit: number, surroundings: Surroundings): number {
  let space = 0
  while (space < limit && isClear(point, space + CHECK_EVERY, surroundings)) space += CHECK_EVERY
  return Math.min(space, limit)
}

function isLineClear(from: Point, to: Point, margin: number, surroundings: Surroundings): boolean {
  const length = Math.hypot(to.x - from.x, to.z - from.z)
  const isClearAt = (t: number) =>
    isClear({ x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t }, margin, surroundings)
  for (const away of CHECK_FIRST) if (away < length && !isClearAt(away / length)) return false
  const steps = Math.ceil(length / CHECK_EVERY)
  for (let i = 1; i <= steps; i++) if (!isClearAt(i / steps)) return false
  return true
}

/**
 * Whether a unit could be at a point with a margin around it. The same rules as
 * for real collisions: no part of it can be in an obstacle, and its center has
 * to be on ground that it can cross.
 */
function isClear({ x, z }: Point, margin: number, { type, map, now, width, depth, others }: Surroundings): boolean {
  if (x < 0 || z < 0 || x >= width || z >= depth) return false
  for (const other of others) {
    if (Math.hypot(other.x - x, other.z - z) < other.room + margin) return false
  }
  const radius = type.footprint + margin
  const first = (position: number) => Math.floor((position - radius) / CELL_SIZE)
  const last = (position: number) => Math.floor((position + radius) / CELL_SIZE)
  for (let row = first(z); row <= last(z); row++) {
    const gapZ = Math.max(row * CELL_SIZE - z, z - (row + 1) * CELL_SIZE, 0)
    for (let column = first(x); column <= last(x); column++) {
      const gap = Math.hypot(Math.max(column * CELL_SIZE - x, x - (column + 1) * CELL_SIZE, 0), gapZ)
      if (gap >= radius) continue
      const barrier = map.barrierAt((column + 0.5) * CELL_SIZE, (row + 0.5) * CELL_SIZE, type, now)
      if (barrier === 'obstacle' || (barrier === 'ground' && (gap === 0 || gap < margin))) return false
    }
  }
  return true
}

/** Seconds to drive along a line. */
function timeAlong(from: Point, to: Point, surroundings: Surroundings): number {
  const length = Math.hypot(to.x - from.x, to.z - from.z)
  const steps = Math.ceil(length / CELL_SIZE)
  let time = 0
  let height = heightAt(from, surroundings)
  for (let i = 1; i <= steps; i++) {
    const at = { x: from.x + ((to.x - from.x) * i) / steps, z: from.z + ((to.z - from.z) * i) / steps }
    const next = heightAt(at, surroundings)
    time += length / steps / paceAt(at.x, at.z, next, ((next - height) * steps) / length, surroundings)
    height = next
  }
  return time
}

function paceAt(x: number, z: number, height: number, climb: number, { type, map, now }: Surroundings): number {
  // The climb is unknown if either end is.
  if (Number.isNaN(height)) return usualPace(type)
  const depth = SEA_LEVEL - height
  const { operatesOn, minDepth } = type
  const medium: Medium = operatesOn.water && depth > 0 && depth >= minDepth ? 'water' : operatesOn.land ? 'land' : 'water'
  return paceOn(type, medium, Number.isNaN(climb) ? 0 : climb, map.isOnPath(x, z, now))
}

/** NaN if it isn't known. */
function heightAt({ x, z }: Point, { map, now }: Surroundings): number {
  return map.heightAt(x, z, now) ?? NaN
}

/** What to expect of unknown ground, in meters per second. */
function usualPace({ operatesOn, maxSpeed }: UnitType): number {
  return operatesOn.land ? maxSpeed.land : maxSpeed.water
}

/** Cells by the time that a route through them takes at least, lowest first. */
class Queue {
  /** Of the cell taken last. */
  lastKey = -Infinity
  private readonly cells: number[] = []
  private readonly keys: number[] = []

  get size(): number {
    return this.cells.length
  }

  add(cell: number, key: number): void {
    const { cells, keys } = this
    let i = cells.length
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (keys[parent] <= key) break
      cells[i] = cells[parent]
      keys[i] = keys[parent]
      i = parent
    }
    cells[i] = cell
    keys[i] = key
  }

  /** Removes the first cell, or returns -1 if there is none. */
  take(): number {
    const { cells, keys } = this
    if (cells.length === 0) return -1
    const first = cells[0]
    this.lastKey = keys[0]
    const cell = cells.pop()!
    const key = keys.pop()!
    const { length } = cells
    if (length === 0) return first
    let i = 0
    for (;;) {
      let child = 2 * i + 1
      if (child >= length) break
      if (child + 1 < length && keys[child + 1] < keys[child]) child++
      if (keys[child] >= key) break
      cells[i] = cells[child]
      keys[i] = keys[child]
      i = child
    }
    cells[i] = cell
    keys[i] = key
    return first
  }
}
