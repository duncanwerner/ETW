import { CELL_SIZE } from '../world/ground-grid.ts'
import { beamOf, covers, minAhead, SENSOR_KINDS, type Beam } from '../world/sensors.ts'
import { unitHeight, unitType } from '../world/unit-types.ts'
import type { Unit } from '../world/units.ts'
import { MAP_REACH } from './local-map.ts'
import type { SightGrid } from './sight-grid.ts'

/**
 * There are two ways to work out what sensors see. sensorCoverage() checks every
 * cell for one sensor by itself. It is exact and slow, for looking at a single
 * unit. sweep() and sightBetween() answer for all sensors involved at once, and
 * are for the game, where every unit looks around all the time.
 */

/** Something that looks around, and that others can see. */
export interface Observer {
  id: number
  x: number
  z: number
  /** Heights of its sensors and of its highest point, in meters above the sea. */
  eye: number
  top: number
  /** What its sensors cover. */
  beams: readonly Beam[]
  /** Whether it is in the light of a lamp, and whether it has one on itself. */
  isLit: boolean
  hasLampOn: boolean
}

interface Point {
  x: number
  y: number
  z: number
}

/** The ground counts as seen if this far above it is, in meters. Otherwise small bumps would hide much of it. */
const TOLERANCE = 0.5

/** A unit with what its sensors cover between two times, in seconds of game time. */
export function observerFor(
  grid: SightGrid,
  id: number,
  unit: Readonly<Unit>,
  from: number,
  to: number,
): Observer {
  const type = unitType(unit.type)
  const { x, z, heading } = unit
  const base = unitHeight(type, grid.heightmap, x, z)
  const ahead = grid.sweepAhead(id)
  const beams = type.sensors.map((sensor) => beamOf(sensor, heading, from + ahead, to + ahead, grid.light))
  return {
    id, x, z, beams,
    eye: base + type.eyeHeight,
    top: base + type.height,
    isLit: grid.lit[grid.cellAt(x, z)] > 0,
    hasLampOn: unit.lamp && type.lamp !== undefined,
  }
}

/** Visits every cell in the beam of one sensor, with whether it sees it. */
export function sensorCoverage(
  grid: SightGrid,
  observer: Observer,
  beam: Beam,
  visit: (cell: number, isSeen: boolean) => void,
): void {
  const { x, z, eye, id } = observer
  const { sensor, reach } = beam
  const { seesThroughTrees } = SENSOR_KINDS[sensor.kind]
  const own = grid.cellAt(x, z)
  const first = (position: number) => Math.max(Math.floor((position - sensor.range) / CELL_SIZE), 0)
  const last = (position: number, count: number) =>
    Math.min(Math.floor((position + sensor.range) / CELL_SIZE), count - 1)
  for (let row = first(z); row <= last(z, grid.cellsZ); row++) {
    for (let column = first(x); column <= last(x, grid.cellsX); column++) {
      const cell = row * grid.cellsX + column
      const target = { x: (column + 0.5) * CELL_SIZE, y: 0, z: (row + 0.5) * CELL_SIZE }
      if (grid.surface[cell] === -Infinity) continue
      if (cell !== own && !covers(beam, target.x - x, target.z - z)) continue
      const isDark = grid.lit[cell] === 0 && Math.hypot(target.x - x, target.z - z) > reach
      if (isDark && cell !== own) {
        visit(cell, false)
        continue
      }
      target.y = Math.max(grid.surface[cell] + TOLERANCE, grid.solid[cell])
      if (!seesThroughTrees) target.y = Math.max(target.y, grid.trees[cell])
      visit(cell, cell === own || hasLineOfSight(grid, { x, y: eye, z }, target, seesThroughTrees, id))
    }
  }
}

/** Whether nothing is between two points. Ignores what is in the cells of the points, and two towers. */
export function hasLineOfSight(
  grid: SightGrid,
  from: Point,
  to: Point,
  seesThroughTrees: boolean,
  ...ignoredTowers: number[]
): boolean {
  const start = grid.cellAt(from.x, from.z)
  const end = grid.cellAt(to.x, to.z)
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z))
  for (let step = 1; step < steps; step++) {
    const t = step / steps
    const x = from.x + (to.x - from.x) * t
    const z = from.z + (to.z - from.z) * t
    const cell = grid.cellAt(x, z)
    if (cell < 0 || cell === start || cell === end || grid.surface[cell] === -Infinity) continue
    const y = from.y + (to.y - from.y) * t
    if (grid.surfaceAt(x, z) > y) return false
    if (!seesThroughTrees && grid.trees[cell] > y) return false
    if (grid.solid[cell] > y && !ignoredTowers.includes(grid.units.towerAt(cell))) return false
  }
  return true
}

/**
 * Straight lines from a unit to everywhere along the edge of its reach, as the
 * cells they pass one after another. Near the unit several lines pass the same
 * cell. Only the one that passes nearest to its middle decides whether it is seen.
 */
const LINES = (() => {
  const reach = MAP_REACH / CELL_SIZE
  const ends: [number, number][] = []
  for (let i = -reach; i < reach; i++) ends.push([i, -reach], [reach, i], [-i, reach], [-reach, -i])
  const steps: { column: number; row: number; distance: number; decides: boolean }[] = []
  const starts = [0]
  const nearest = new Map<string, { miss: number; step: number }>()
  for (const [endColumn, endRow] of ends) {
    for (let i = 1; i <= reach; i++) {
      const exactColumn = (endColumn * i) / reach
      const exactRow = (endRow * i) / reach
      const column = Math.round(exactColumn)
      const row = Math.round(exactRow)
      const distance = Math.hypot(column, row)
      if (distance > reach) break
      const miss = Math.hypot(exactColumn - column, exactRow - row)
      const key = `${column},${row}`
      const rival = nearest.get(key)
      const decides = !rival || miss < rival.miss
      if (decides) {
        if (rival) steps[rival.step].decides = false
        nearest.set(key, { miss, step: steps.length })
      }
      steps.push({ column, row, distance: distance * CELL_SIZE, decides })
    }
    starts.push(steps.length)
  }
  return {
    /** Where each line starts among the steps, and where the last one ends. */
    starts,
    columns: Int8Array.from(steps, (step) => step.column),
    rows: Int8Array.from(steps, (step) => step.row),
    distances: Float32Array.from(steps, (step) => step.distance),
    decides: Uint8Array.from(steps, (step) => (step.decides ? 1 : 0)),
  }
})()

/**
 * Visits every cell that any sensor of a unit sees, with whether any would notice a
 * path there. Goes over its surroundings once for all of them. Takes the unit to be in the middle of its cell.
 */
export function sweep(grid: SightGrid, observer: Observer, visit: (cell: number, seesPaths: boolean) => void): void {
  const { id, eye, beams } = observer
  const own = grid.cellAt(observer.x, observer.z)
  if (own < 0 || beams.length === 0) return
  const { surface, solid, trees, lit, units, cellsX, cellsZ } = grid
  const ownColumn = own % cellsX
  const ownRow = (own - ownColumn) / cellsX
  const range = Math.max(...beams.map(({ sensor }) => sensor.range))
  const cones = beams.map(({ sensor, reach, direction, width }) => ({
    ...SENSOR_KINDS[sensor.kind],
    range: sensor.range,
    reach,
    aheadX: Math.sin(direction) * CELL_SIZE,
    aheadZ: -Math.cos(direction) * CELL_SIZE,
    minAhead: minAhead(width),
  }))
  visit(own, cones.some((cone) => cone.seesPaths))
  for (let line = 0; line < LINES.starts.length - 1; line++) {
    // The steepest view that is blocked so far, for sensors that trees stop and for others.
    let horizon = -Infinity
    let horizonThroughTrees = -Infinity
    for (let i = LINES.starts[line]; i < LINES.starts[line + 1]; i++) {
      const distance = LINES.distances[i]
      const column = ownColumn + LINES.columns[i]
      const row = ownRow + LINES.rows[i]
      if (distance > range || column < 0 || row < 0 || column >= cellsX || row >= cellsZ) break
      const cell = row * cellsX + column
      const ground = surface[cell]
      if (ground === -Infinity) continue
      // Towers don't stand in their own way.
      const solidTop = distance < 10 && units.towerAt(cell) === id ? -Infinity : solid[cell]
      const top = Math.max(ground, solidTop)
      const topWithTrees = Math.max(top, trees[cell])
      if (LINES.decides[i] === 1) {
        const isSeen = (Math.max(ground + TOLERANCE, topWithTrees) - eye) / distance >= horizon
        const isSeenThroughTrees = (Math.max(ground + TOLERANCE, top) - eye) / distance >= horizonThroughTrees
        if (isSeen || isSeenThroughTrees) {
          let isCovered = false
          let seesPaths = false
          for (const cone of cones) {
            if (distance > cone.range || (distance > cone.reach && lit[cell] === 0)) continue
            if (!(cone.seesThroughTrees ? isSeenThroughTrees : isSeen)) continue
            const ahead = LINES.columns[i] * cone.aheadX + LINES.rows[i] * cone.aheadZ
            if (ahead < distance * cone.minAhead) continue
            isCovered = true
            seesPaths ||= cone.seesPaths
          }
          if (isCovered) visit(cell, seesPaths)
        }
      }
      horizon = Math.max(horizon, (topWithTrees - eye) / distance)
      horizonThroughTrees = Math.max(horizonThroughTrees, (top - eye) / distance)
    }
  }
}

/** The beams in which two units see each other. */
export interface MutualSight {
  aSeesB: readonly Beam[]
  bSeesA: readonly Beam[]
}

/** Lamps are seen in the dark, from any side. */
function isBrightEnough({ reach }: Beam, { isLit, hasLampOn }: Observer, distance: number): boolean {
  return distance <= reach || isLit || hasLampOn
}

const NOTHING: MutualSight = { aSeesB: [], bSeesA: [] }

/** Works out whether two units see each other, in both directions and for all sensors by one line between them. */
export function sightBetween(grid: SightGrid, a: Observer, b: Observer): MutualSight {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const distance = Math.hypot(dx, dz)
  const fromA = a.beams.filter((beam) => covers(beam, dx, dz) && isBrightEnough(beam, b, distance))
  const fromB = b.beams.filter((beam) => covers(beam, -dx, -dz) && isBrightEnough(beam, a, distance))
  if (fromA.length === 0 && fromB.length === 0) return NOTHING

  // Whether the view is still open, from each side, for sensors that trees stop and for others.
  let aSees = fromA.length > 0
  let bSees = fromB.length > 0
  let aSeesThroughTrees = aSees
  let bSeesThroughTrees = bSees
  const start = grid.cellAt(a.x, a.z)
  const end = grid.cellAt(b.x, b.z)
  const steps = Math.ceil(distance)
  for (let step = 1; step < steps && (aSeesThroughTrees || bSeesThroughTrees); step++) {
    const t = step / steps
    const x = a.x + dx * t
    const z = a.z + dz * t
    const cell = grid.cellAt(x, z)
    if (cell < 0 || cell === start || cell === end || grid.surface[cell] === -Infinity) continue
    let top = grid.surfaceAt(x, z)
    if (grid.solid[cell] > top) {
      const tower = grid.units.towerAt(cell)
      if (tower !== a.id && tower !== b.id) top = grid.solid[cell]
    }
    const fromEyeOfA = a.eye + (b.top - a.eye) * t
    const fromEyeOfB = a.top + (b.eye - a.top) * t
    if (top > fromEyeOfA) aSees = aSeesThroughTrees = false
    if (top > fromEyeOfB) bSees = bSeesThroughTrees = false
    if (grid.trees[cell] > fromEyeOfA) aSees = false
    if (grid.trees[cell] > fromEyeOfB) bSees = false
  }
  const working = (beams: Beam[], isOpen: boolean, isOpenThroughTrees: boolean) =>
    beams.filter(({ sensor }) => (SENSOR_KINDS[sensor.kind].seesThroughTrees ? isOpenThroughTrees : isOpen))
  return {
    aSeesB: working(fromA, aSees, aSeesThroughTrees),
    bSeesA: working(fromB, bSees, bSeesThroughTrees),
  }
}
