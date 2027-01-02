import * as THREE from 'three'
import type { CameraState, OverlaySettings } from '../settings.ts'
import { Selection, type Selected, type SelectedId } from '../editor/selection.ts'
import { TerrainEditor, type RampSize, type Tool, type ToolSettings } from '../editor/terrain-editor.ts'
import { Craters } from '../game/craters.ts'
import { explode } from '../game/explosions.ts'
import { Fires } from '../game/fires.ts'
import { GameClock } from '../game/game-clock.ts'
import { LightMap } from '../game/light-map.ts'
import { LocalMaps, type LocalMap } from '../game/local-map.ts'
import { Movement } from '../game/movement.ts'
import { Sensing } from '../game/sensing.ts'
import { SightGrid } from '../game/sight-grid.ts'
import { seekGoal } from '../game/strategies.ts'
import { beaconsKnownTo, type BeaconStore, type KnownBeacon } from '../world/beacons.ts'
import type { EntityStore } from '../world/entities.ts'
import { CELL_SIZE, GroundGrid } from '../world/ground-grid.ts'
import { SQUARE_SIZE } from '../world/ground-layer.ts'
import type { Heightmap, Region } from '../world/heightmap.ts'
import type { PathMap } from '../world/paths.ts'
import type { PlacementProblem } from '../world/unit-placement.ts'
import { unitType } from '../world/unit-types.ts'
import type { Unit, UnitStore } from '../world/units.ts'
import { raycastGround } from '../world/raycast.ts'
import { lightAt, skyBrightness } from '../world/sun.ts'
import { ScorchMap } from '../world/scorch.ts'
import { DEFAULT_HEMISPHERE, type GameMap, type Hemisphere } from '../world/map-store.ts'
import { BeaconRenderer } from './beacon-renderer.ts'
import { Daylight } from './daylight.ts'
import { EffectsRenderer } from './effects-renderer.ts'
import { EntityRenderer } from './entity-renderer.ts'
import { createGridTexture, createSmoothTexture, updateGridTexture } from './grid-texture.ts'
import { GroundOverlay } from './ground-overlay.ts'
import { RtsCamera } from './rts-camera.ts'
import { RouteLine } from './route-line.ts'
import { SelectionRing } from './selection-ring.ts'
import { Sea } from './sea.ts'
import { SunShadow } from './sun-shadow.ts'
import { Terrain } from './terrain.ts'
import { UnitRenderer, type PoseOf } from './unit-renderer.ts'

export interface GameViewEvents {
  onStats: (stats: RenderStats) => void
  /** Called every frame with the game's clock and the camera's rotation. */
  onFrame: (clock: GameClock, yaw: number) => void
  /** The terrain was edited, or its undo history changed. */
  onEdit: () => void
  /** The size of the ramp being dragged, or undefined when there is none. */
  onRamp: (size: RampSize | undefined) => void
  /** Why something can't be placed or moved under the pointer, or undefined if it can. */
  onPlacement: (problem: PlacementProblem | undefined) => void
  /** Something else was selected or nothing, or what is selected changed. */
  onSelect: (selected: Selected | undefined) => void
}

/** A unit's map, with what else it knows, the seconds of game time and the camera's rotation. */
export interface LocalMapState {
  map: LocalMap
  unit: Readonly<Unit>
  beacons: readonly KnownBeacon[]
  now: number
  yaw: number
  /** What the unit is doing, in words. Only during a game. */
  activity: string | undefined
  /** The points that it plans to go through. */
  route: readonly { x: number; z: number }[] | undefined
}

export interface RenderStats {
  fps: number
  /** Main-thread time spent per frame. Excludes time on the GPU. */
  cpuMs: number
  drawCalls: number
  triangles: number
  visibleChunks: number
  totalChunks: number
  entities: number
}

const STATS_INTERVAL_MS = 500
/** Clicking the ground this close to an entity selects it, in meters. Helps with thin trunks. */
const PICK_DISTANCE = 3

/** Owns the three.js scene and frame loop for one canvas. */
export class GameView {
  readonly editor: TerrainEditor
  readonly selection: Selection
  readonly clock = new GameClock()
  /** Keeps the sun where it is when a game starts. */
  sunLocked = false
  /** Shows what the sensors of the selected unit see. */
  sensorView = false
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly rtsCamera: RtsCamera
  private readonly resizeObserver: ResizeObserver
  private readonly onStats: GameViewEvents['onStats']
  private readonly onFrame: GameViewEvents['onFrame']
  private heightTexture: THREE.DataTexture | undefined
  /** Burnt ground. It isn't part of the map, so each game starts without any. */
  private scorch: ScorchMap | undefined
  private scorchTexture: THREE.DataTexture | undefined
  private paths: PathMap | undefined
  private pathTexture: THREE.DataTexture | undefined
  private ground: GroundGrid | undefined
  private readonly groundOverlay = new GroundOverlay()
  private entities: EntityStore | undefined
  private units: UnitStore | undefined
  private beacons: BeaconStore | undefined
  private beaconRenderer: BeaconRenderer | undefined
  private localMaps: LocalMaps | undefined
  private sight: SightGrid | undefined
  private sensing: Sensing | undefined
  private movement: Movement | undefined
  private lights: LightMap | undefined
  private unitRenderer: UnitRenderer | undefined
  private fires: Fires | undefined
  private craters: Craters | undefined
  private entityRenderer: EntityRenderer | undefined
  private readonly effectsRenderer = new EffectsRenderer()
  private readonly selectionRing = new SelectionRing()
  private readonly routeLine = new RouteLine()
  private terrain: Terrain | undefined
  private sea: Sea | undefined
  private showContours = false
  private readonly daylight = new Daylight()
  private readonly sunShadow = new SunShadow(this.daylight.direct)
  private heightmap: Heightmap | undefined
  private hemisphere = DEFAULT_HEMISPHERE
  private lastFrame = performance.now()
  private statsStart = this.lastFrame
  private frames = 0
  private cpuTotal = 0

  constructor(canvas: HTMLCanvasElement, events: GameViewEvents) {
    this.onStats = events.onStats
    this.onFrame = events.onFrame
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    })
    this.renderer.shadowMap.enabled = true
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.scene.background = new THREE.Color(0x10151c)

    this.scene.add(this.daylight.direct, this.daylight.ambient, this.effectsRenderer.group)
    this.scene.add(this.selectionRing.mesh, this.routeLine.mesh)

    this.rtsCamera = new RtsCamera(canvas)
    this.editor = new TerrainEditor(canvas, this.rtsCamera.camera, {
      onChange: this.updateGround,
      onEdit: events.onEdit,
      onRamp: events.onRamp,
      onPlacement: events.onPlacement,
      onExplode: this.explode,
    })
    this.selection = new Selection(canvas, this.rtsCamera.camera, {
      pick: this.pick,
      findGround: ({ ray }) => this.heightmap && raycastGround(this.heightmap, ray.origin, ray.direction),
      onMove: (which, to) => this.editor.move(which, to),
      onMoveEnd: () => this.editor.finishAdjusting(),
      onChange: events.onSelect,
    })
    this.resizeObserver = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = canvas
      if (!clientWidth || !clientHeight) return
      this.renderer.setSize(clientWidth, clientHeight, false)
      this.rtsCamera.setAspect(clientWidth / clientHeight)
    })
    this.resizeObserver.observe(canvas)
    this.renderer.setAnimationLoop(this.frame)
  }

  get cameraState(): CameraState {
    return this.rtsCamera.state
  }

  /** Shows a map, from the given camera position or else its center. */
  setMap(map: GameMap, camera?: CameraState): void {
    this.removeMap()
    const { heightmap, entities, paths, units, beacons, hemisphere = DEFAULT_HEMISPHERE } = map
    const { raw, stride, rows } = heightmap
    this.heightTexture = createGridTexture(raw, stride, rows)
    this.ground = new GroundGrid(heightmap)
    this.sight = new SightGrid({ ...map, ground: this.ground })
    this.groundOverlay.setMap(this.ground, this.sight)
    // Everything so far is about to be drawn anyway.
    entities.takeChanges()
    units.takeChanges()
    this.heightmap = heightmap
    this.hemisphere = hemisphere
    this.entities = entities
    this.units = units
    this.beacons = beacons
    this.localMaps = new LocalMaps(units)
    this.lights = new LightMap(this.sight)
    this.movement = new Movement({ grid: this.sight, beacons, maps: this.localMaps }, seekGoal)
    this.sensing = new Sensing(this.sight, this.localMaps)
    this.craters = new Craters(heightmap)
    this.scorch = new ScorchMap(heightmap)
    this.scorchTexture = createSmoothTexture(this.scorch.amounts, this.scorch.columns, this.scorch.rows)
    this.paths = paths
    this.pathTexture = createSmoothTexture(paths.amounts, paths.columns, paths.rows)
    paths.takeChanges() // The new texture has them already.
    this.fires = new Fires({ entities, scorch: this.scorch })
    this.entityRenderer = new EntityRenderer(heightmap, entities)
    this.unitRenderer = new UnitRenderer(heightmap, units)
    this.beaconRenderer = new BeaconRenderer(heightmap, beacons)
    this.scene.add(this.beaconRenderer.group)
    this.effectsRenderer.setMap({ heightmap, entities, modelOf: this.entityRenderer.modelOf })
    this.terrain = new Terrain(
      heightmap,
      { heights: this.heightTexture, scorch: this.scorchTexture, paths: this.pathTexture },
      this.editor.outline,
      this.groundOverlay,
    )
    this.sea = new Sea(heightmap, this.heightTexture, this.editor.outline, this.groundOverlay)
    this.terrain.showContours = this.showContours
    this.scene.add(this.terrain.mesh, this.sea.mesh, this.entityRenderer.group, this.unitRenderer.group)
    this.rtsCamera.setMap(heightmap, camera)
    this.editor.setMap({ ...map, ground: this.ground })
    this.selection.setMap(map)
  }

  /** Gives the left button a tool. Without one, or to select, dragging pans the camera. */
  setTool(settings: (Omit<ToolSettings, 'tool'> & { tool: Tool }) | undefined): void {
    this.selection.enabled = settings?.tool === 'select'
    const { tool, ...options } = settings ?? {}
    this.editor.settings =
      tool && tool !== 'select' ? { ...(options as Omit<ToolSettings, 'tool'>), tool } : undefined
    this.rtsCamera.leftButtonPans = this.editor.settings === undefined
  }

  /** What a unit believes about its surroundings, or undefined if there is no such unit. */
  localMapOf(id: number): LocalMapState | undefined {
    const unit = this.units?.get(id)
    const map = this.localMaps?.of(id)
    if (!unit || !map || !this.beacons) return undefined
    return {
      unit, map,
      beacons: beaconsKnownTo(this.beacons, unit),
      now: this.clock.seconds,
      yaw: this.rtsCamera.state.yaw,
      activity: this.movement?.describe(id),
      route: this.movement?.routeOf(id),
    }
  }

  setOverlay(settings: OverlaySettings): void {
    this.groundOverlay.configure(settings)
  }

  setHemisphere(hemisphere: Hemisphere): void {
    this.hemisphere = hemisphere
  }

  setContours(show: boolean): void {
    this.showContours = show
    if (this.terrain) this.terrain.showContours = show
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null)
    this.resizeObserver.disconnect()
    this.rtsCamera.dispose()
    this.editor.dispose()
    this.selection.dispose()
    this.selectionRing.dispose()
    this.routeLine.dispose()
    this.removeMap()
    this.effectsRenderer.dispose()
    this.groundOverlay.dispose()
    this.daylight.direct.dispose()
    this.renderer.dispose()
  }

  private removeMap(): void {
    for (const part of [this.terrain, this.sea]) {
      if (!part) continue
      this.scene.remove(part.mesh)
      part.dispose()
    }
    for (const renderer of [this.entityRenderer, this.unitRenderer, this.beaconRenderer]) {
      if (!renderer) continue
      this.scene.remove(renderer.group)
      renderer.dispose()
    }
    this.effectsRenderer.setMap(undefined)
    this.heightTexture?.dispose()
    this.scorchTexture?.dispose()
    this.pathTexture?.dispose()
    this.entityRenderer = undefined
    this.entities = undefined
    this.units = undefined
    this.localMaps = undefined
    this.sight = undefined
    this.sensing = undefined
    this.lights = undefined
    this.movement = undefined
    this.unitRenderer = undefined
    this.beacons = undefined
    this.beaconRenderer = undefined
    this.fires = undefined
    this.ground = undefined
    this.heightmap = undefined
    this.terrain = undefined
    this.sea = undefined
    this.heightTexture = undefined
    this.craters = undefined
    this.scorch = undefined
    this.scorchTexture = undefined
    this.paths = undefined
    this.pathTexture = undefined
  }

  private frame = (): void => {
    const start = performance.now()
    // Cap the step so the camera doesn't leap after a stall or a hidden tab.
    const dt = Math.min((start - this.lastFrame) / 1000, 0.1)
    this.lastFrame = start

    this.rtsCamera.followsGround = !this.editor.isEditing
    this.rtsCamera.update(dt)
    this.editor.update(dt)
    const gameSeconds = this.clock.advance(dt)
    this.fires?.update(gameSeconds)
    const held = this.editor.adjusting
    this.movement?.update(gameSeconds, this.clock.seconds, held?.kind === 'unit' ? held.id : undefined)
    this.updateLight()
    for (const region of this.scorch?.takeChanges() ?? []) {
      updateGridTexture(this.scorchTexture!, region)
    }
    for (const region of this.paths?.takeChanges() ?? []) {
      updateGridTexture(this.pathTexture!, region)
      // Two squares of the layer along each side of a cell.
      const cell = (square: number) => Math.floor((square * SQUARE_SIZE) / CELL_SIZE)
      this.sight?.update({ x0: cell(region.x0), z0: cell(region.z0), x1: cell(region.x1), z1: cell(region.z1) })
    }
    this.updateEntities()
    if (this.lights) {
      this.lights.update()
      this.groundOverlay.lampLight.update(this.lights, skyBrightness(this.shownHour))
    }
    this.localMaps?.update(this.clock.seconds)
    this.sensing?.update(this.clock.seconds)
    this.effectsRenderer.group.visible = this.clock.state !== 'stopped'
    this.effectsRenderer.update(gameSeconds, this.rtsCamera.camera, this.daylight)
    this.updateSelection()
    this.terrain?.update(this.rtsCamera.camera, this.sunShadow.camera)
    this.sea?.update(dt)
    this.beaconRenderer?.update(dt, this.rtsCamera.camera)
    this.renderer.render(this.scene, this.rtsCamera.camera)
    this.onFrame(this.clock, this.rtsCamera.state.yaw)

    const end = performance.now()
    this.frames++
    this.cpuTotal += end - start
    if (end - this.statsStart >= STATS_INTERVAL_MS) this.reportStats(end)
  }

  /** The time of day that the sky shows, which is also what units see by. */
  private get shownHour(): number {
    return this.sunLocked ? this.clock.startHour : this.clock.hour
  }

  private updateLight(): void {
    this.daylight.setHour(this.shownHour, this.hemisphere)
    if (this.sight) this.sight.light = lightAt(this.shownHour)
    if (!this.heightmap) return
    const { width, depth } = this.heightmap
    const { camera, state } = this.rtsCamera
    const extent = { width, depth, ...this.heightmap.heightRange() }
    this.sunShadow.update(this.daylight.direction, camera, state.distance, extent)
  }

  private explode = ({ x, z }: { x: number; z: number }, radius: number): void => {
    const { entities, units, scorch, craters } = this
    if (!entities || !units || !scorch || !craters) return
    // First, to start from the ground as it was.
    this.effectsRenderer.explode(x, z, radius)
    const changed = explode({ entities, units, scorch, craters }, { x, z }, radius)
    if (changed) this.updateGround(changed)
  }

  /** Brings everything up to date with height samples that changed. */
  private updateGround = (region: Region): void => {
    if (this.heightTexture) updateGridTexture(this.heightTexture, region)
    const cells = this.ground?.update(region)
    if (cells) {
      this.groundOverlay.updateGround(cells)
      this.sight?.update(cells)
    }
    // Samples are 1m apart, so the region is also an area in meters.
    this.entityRenderer?.invalidate(region)
    this.unitRenderer?.invalidate()
    this.beaconRenderer?.invalidate()
  }

  /** Finds what was clicked. Things behind a hill don't count. */
  private pick = (raycaster: THREE.Raycaster): SelectedId | undefined => {
    const { heightmap, entities, units, beacons, entityRenderer, unitRenderer, beaconRenderer } = this
    if (!heightmap || !entities || !units || !beacons) return undefined
    const { origin, direction } = raycaster.ray
    const ground = raycastGround(heightmap, origin, direction)
    let hit: (SelectedId & { distance: number }) | undefined
    for (const [kind, renderer] of [
      ['unit', unitRenderer], ['entity', entityRenderer], ['beacon', beaconRenderer],
    ] as const) {
      const found = renderer?.pick(raycaster)
      if (found && (!hit || found.distance < hit.distance)) hit = { ...found, kind }
    }
    // The ground is found less precisely far away.
    if (hit && (!ground || hit.distance <= origin.distanceTo(ground) + 1)) return { kind: hit.kind, id: hit.id }
    if (!ground) return undefined
    let nearest: SelectedId | undefined
    let nearestDistance = PICK_DISTANCE
    const consider = (which: SelectedId, { x, z }: { x: number; z: number }) => {
      const distance = Math.hypot(x - ground.x, z - ground.z)
      if (distance > nearestDistance) return
      nearest = which
      nearestDistance = distance
    }
    for (const id of entities.findWithin(ground.x, ground.z, PICK_DISTANCE)) {
      consider({ kind: 'entity', id }, entities.get(id)!)
    }
    for (const [id, unit] of units.entries()) {
      if (!unitType(unit.type).operatesOn.air) consider({ kind: 'unit', id }, unit)
    }
    for (const [id, beacon] of beacons.entries()) consider({ kind: 'beacon', id }, beacon)
    return nearest
  }

  private updateSelection(): void {
    this.selection.update()
    const { current } = this.selection
    // Sensors also turn without a game, to show how they will.
    const time = this.clock.state === 'stopped' ? performance.now() / 1000 : this.clock.seconds
    const shown = this.sensorView && current?.kind === 'unit' ? current.id : undefined
    this.groundOverlay.sensorView.update(shown, time, this.lights?.revision ?? 0)
    const reach = current && this.reachOf(current)
    if (!current || !reach || !this.heightmap) this.selectionRing.hide()
    else {
      const at = current.kind === 'unit' ? this.poseOf(current.id, current) : current
      this.selectionRing.show(this.heightmap, at, reach, this.rtsCamera.camera)
    }
    const route = current?.kind === 'unit' ? this.movement?.routeOf(current.id) : undefined
    if (!route || current?.kind !== 'unit' || !this.heightmap) this.routeLine.hide()
    else this.routeLine.show(this.heightmap, [this.poseOf(current.id, current), ...route], this.rtsCamera.camera)
  }

  private poseOf: PoseOf = (id, unit) => this.movement?.poseOf(id, unit) ?? unit

  /** Radius of the ring around something selected, or undefined while its model is loading. */
  private reachOf(selected: Selected): number | undefined {
    if (selected.kind === 'unit') return unitType(selected.type).footprint * 1.4
    if (selected.kind === 'beacon') return 1.5
    const box = this.entityRenderer?.modelOf(selected.type)?.geometry.boundingBox
    return box ? Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z) * selected.scale : undefined
  }

  private updateEntities(): void {
    const cells = this.entities?.takeChanges()
    if (cells) {
      this.groundOverlay.updateBlocked(cells)
      this.sight?.update(cells)
      this.entityRenderer?.invalidate({
        x0: cells.x0 * CELL_SIZE,
        z0: cells.z0 * CELL_SIZE,
        x1: (cells.x1 + 1) * CELL_SIZE,
        z1: (cells.z1 + 1) * CELL_SIZE,
      })
    }
    this.entityRenderer?.update(this.rtsCamera.camera, this.sunShadow.camera)
    const towers = this.units?.takeChanges()
    if (towers) {
      this.groundOverlay.updateBlocked(towers)
      this.sight?.update(towers)
    }
    this.unitRenderer?.update(this.poseOf, this.clock.state === 'playing', this.rtsCamera.camera.position)
  }

  private reportStats(now: number): void {
    const { calls, triangles } = this.renderer.info.render
    this.onStats({
      fps: (this.frames * 1000) / (now - this.statsStart),
      cpuMs: this.cpuTotal / this.frames,
      drawCalls: calls,
      triangles,
      visibleChunks: this.terrain?.visibleChunks ?? 0,
      totalChunks: this.terrain?.chunkCount ?? 0,
      entities: this.entities?.count ?? 0,
    })
    this.statsStart = now
    this.frames = 0
    this.cpuTotal = 0
  }
}
