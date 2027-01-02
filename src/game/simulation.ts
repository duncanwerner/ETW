import { CELL_SIZE, GroundGrid } from '../world/ground-grid.ts'
import { SQUARE_SIZE } from '../world/ground-layer.ts'
import type { Region } from '../world/heightmap.ts'
import type { GameMap } from '../world/map-store.ts'
import { createRandom } from '../world/noise.ts'
import { ScorchMap } from '../world/scorch.ts'
import { lightAt } from '../world/sun.ts'
import type { Unit } from '../world/units.ts'
import { Craters } from './craters.ts'
import { explode } from './explosions.ts'
import { Fires, igniteAlong } from './fires.ts'
import { LightMap } from './light-map.ts'
import { LocalMaps } from './local-map.ts'
import { Movement, STEP } from './movement.ts'
import { Sensing } from './sensing.ts'
import { SightGrid } from './sight-grid.ts'
import { seekGoal } from './strategies.ts'

/** Ticks in which units move once. What takes long is spread over them. */
const TICKS_PER_STEP = 3
/** Everything in a game happens in steps of this many seconds of game time, whatever the frame rate. */
export const TICK = STEP / TICKS_PER_STEP

/** What changed, in cells of the ground grid, or in squares of the layer for paths. */
export type MapChange = 'entities' | 'towers' | 'paths'

/** The time of day, in hours, after some seconds of game time. */
export type HourAt = (seconds: number) => number

/**
 * Everything that happens in a game on one map. Two games on copies of a map with
 * the same seed are exactly the same, if the player does the same things at the
 * same ticks. So nothing in here may depend on frames, real time or Math.random.
 */
export class Simulation {
  readonly seed: number
  readonly ground: GroundGrid
  readonly sight: SightGrid
  readonly maps: LocalMaps
  readonly lights: LightMap
  /** Burnt ground. It isn't part of the map, so each game starts without any. */
  readonly scorch: ScorchMap
  readonly movement: Movement
  private readonly map: GameMap
  private readonly onChange: (what: MapChange, region: Region) => void
  private readonly random: () => number
  private readonly sensing: Sensing
  private readonly fires: Fires
  private readonly craters: Craters
  private ticks = 0
  /** Game time that is too short for a tick yet. */
  private due = 0
  /** Whether lamps were only worked out in ticks since the game last continued. */
  private isLightSettled = false

  constructor(map: GameMap, seed: number, onChange: (what: MapChange, region: Region) => void = () => {}) {
    const { heightmap, entities, units, beacons } = map
    this.map = map
    this.seed = seed
    this.onChange = onChange
    // Apart from each other, so that a fire doesn't change what units do elsewhere.
    this.random = createRandom(seed)
    const unitRandom = createRandom(Math.floor(this.random() * 2 ** 32))
    this.ground = new GroundGrid(heightmap)
    this.sight = new SightGrid({ ...map, ground: this.ground })
    this.sight.sweepSeed = Math.floor(unitRandom() * 2 ** 32)
    this.maps = new LocalMaps(units)
    this.lights = new LightMap(this.sight)
    this.movement = new Movement({ grid: this.sight, beacons, maps: this.maps }, seekGoal)
    this.sensing = new Sensing(this.sight, this.maps, unitRandom)
    this.craters = new Craters(heightmap)
    this.scorch = new ScorchMap(heightmap)
    this.fires = new Fires({ entities, scorch: this.scorch }, this.random)
  }

  /** Seconds of game time that were simulated. */
  get now(): number {
    return this.ticks * TICK
  }

  /**
   * Call every frame while playing, with the seconds of game time that passed. A
   * unit that the player holds stays where it is.
   */
  update(seconds: number, hourAt: HourAt, held?: number): void {
    this.due += seconds
    // Sums of fractions are slightly off.
    while (this.due >= TICK - 1e-9) {
      this.due = Math.max(this.due - TICK, 0)
      this.tick(hourAt, held)
    }
    this.sync()
  }

  /** Call every frame while not playing, to show what the player changes. */
  idle(hourAt: HourAt): void {
    this.sight.light = lightAt(hourAt(this.now))
    this.sync()
    this.lights.update()
    this.isLightSettled = false
  }

  /** Where to draw a unit, which is in between steps. */
  poseOf(id: number, unit: Readonly<Unit>): { x: number; z: number; heading: number } {
    return this.movement.poseOf(id, unit, Math.min(((this.ticks % TICKS_PER_STEP) * TICK + this.due) / STEP, 1))
  }

  /** Brings everything up to date with height samples that changed. Returns their cells. */
  updateGround(region: Region): Region | undefined {
    const cells = this.ground.update(region)
    if (cells) this.sight.update(cells)
    return cells
  }

  /** Returns the height samples that changed. Pass them to updateGround. */
  explode(at: { x: number; z: number }, radius: number): Region | undefined {
    const { entities, units } = this.map
    return explode({ entities, units, scorch: this.scorch, craters: this.craters }, at, radius, this.random)
  }

  ignite(radius: number, from: { x: number; z: number }, to: { x: number; z: number }): void {
    igniteAlong(this.map.entities, radius, from, to, this.random)
  }

  private tick(hourAt: HourAt, held: number | undefined): void {
    this.ticks++
    const { now } = this
    this.sight.light = lightAt(hourAt(now))
    this.sync()
    const turn = this.ticks % TICKS_PER_STEP
    if (turn === 0) this.movement.step(now, held)
    else if (turn === 1) {
      this.fires.update(STEP)
      this.sync()
    }
    // How many lamps were worked out while idle depends on the number of frames.
    // So do them all at first.
    this.lights.update(this.isLightSettled ? undefined : Infinity)
    this.isLightSettled = true
    this.maps.update(now)
    this.sensing.update(now)
  }

  /** Lets units see and run into what is on the map now. Can be called at any time. */
  private sync(): void {
    const { entities, units, paths } = this.map
    const blocked = entities.takeChanges()
    if (blocked) {
      this.sight.update(blocked)
      this.onChange('entities', blocked)
    }
    const towers = units.takeChanges()
    if (towers) {
      this.sight.update(towers)
      this.onChange('towers', towers)
    }
    for (const region of paths.takeChanges()) {
      // Two squares of the layer along each side of a cell.
      const cell = (square: number) => Math.floor((square * SQUARE_SIZE) / CELL_SIZE)
      this.sight.update({ x0: cell(region.x0), z0: cell(region.z0), x1: cell(region.x1), z1: cell(region.z1) })
      this.onChange('paths', region)
    }
  }
}
