import * as THREE from 'three'
import type { CameraState, OverlaySettings } from '../settings.ts'
import { SKY_FLASH } from '../effects/lightning.ts'
import { positionOf, Selection, type Selected, type SelectedId } from '../editor/selection.ts'
import { TerrainEditor, type RampSize, type Tool, type ToolSettings } from '../editor/terrain-editor.ts'
import { GameClock } from '../game/game-clock.ts'
import type { LocalMap } from '../game/local-map.ts'
import { Simulation, type MapChange } from '../game/simulation.ts'
import { beaconsKnownTo, type BeaconStore, type KnownBeacon } from '../world/beacons.ts'
import type { EntityStore } from '../world/entities.ts'
import { CELL_SIZE } from '../world/ground-grid.ts'
import type { Heightmap, Region } from '../world/heightmap.ts'
import type { PlacementProblem } from '../world/unit-placement.ts'
import { isMobile, unitType } from '../world/unit-types.ts'
import type { Unit, UnitStore } from '../world/units.ts'
import { cornersOf, type ZoneStore } from '../world/zones.ts'
import { raycastGround } from '../world/raycast.ts'
import { skyBrightness } from '../world/sun.ts'
import { DEFAULT_HEMISPHERE, type GameMap, type Hemisphere } from '../world/map-store.ts'
import { BeaconRenderer } from './beacon-renderer.ts'
import { Clouds } from './clouds.ts'
import { Daylight } from './daylight.ts'
import { EffectsRenderer } from './effects-renderer.ts'
import { EntityRenderer } from './entity-renderer.ts'
import { createGridTexture, createSmoothTexture, updateGridTexture } from './grid-texture.ts'
import { GroundOverlay } from './ground-overlay.ts'
import { RtsCamera } from './rts-camera.ts'
import { GroundLine } from './ground-line.ts'
import { SelectionRing } from './selection-ring.ts'
import { Sea } from './sea.ts'
import { SunShadow } from './sun-shadow.ts'
import { Terrain } from './terrain.ts'
import { UnitRenderer, type PoseOf } from './unit-renderer.ts'
import { ZonePosts } from './zone-posts.ts'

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
  /** The camera stopped following, as the user moved it or nothing to follow is selected. */
  onFollowEnd: () => void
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
/** The same for corners of zones, as a share of the distance to the camera where that is more. */
const CORNER_PICK_SHARE = 0.012

/** On the ground, in meters. */
interface Position {
  x: number
  z: number
}

function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 32)
}

/** Owns the three.js scene and frame loop for one canvas. */
export class GameView {
  readonly editor: TerrainEditor
  readonly selection: Selection
  readonly clock = new GameClock()
  /** Keeps the sun where it is when a game starts. */
  sunLocked = false
  /** Shows zones at all times, and not only when they matter. */
  alwaysShowZones = false
  /** Lights up the whole map for a moment when lightning strikes. */
  skyFlash = true
  /** Shows what the sensors of the selected unit see. */
  sensorView = false
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly rtsCamera: RtsCamera
  private readonly resizeObserver: ResizeObserver
  private readonly onStats: GameViewEvents['onStats']
  private readonly onFrame: GameViewEvents['onFrame']
  private readonly onFollowEnd: GameViewEvents['onFollowEnd']
  private heightTexture: THREE.DataTexture | undefined
  private simulation: Simulation | undefined
  private scorchTexture: THREE.DataTexture | undefined
  private pathTexture: THREE.DataTexture | undefined
  private readonly groundOverlay = new GroundOverlay()
  private entities: EntityStore | undefined
  private units: UnitStore | undefined
  private beacons: BeaconStore | undefined
  private zones: ZoneStore | undefined
  private zonePosts: ZonePosts | undefined
  private beaconRenderer: BeaconRenderer | undefined
  private unitRenderer: UnitRenderer | undefined
  private entityRenderer: EntityRenderer | undefined
  private readonly effectsRenderer = new EffectsRenderer()
  private readonly selectionRing = new SelectionRing()
  private readonly routeLine = new GroundLine(0xffd34d)
  /** Around the zone that is being drawn, or is selected. */
  private readonly zoneLine = new GroundLine(0xffffff)
  private terrain: Terrain | undefined
  private sea: Sea | undefined
  private showContours = false
  /** The unit that the camera follows, which is the selected one. */
  private followed: number | undefined
  private isFollowing = false
  /** Height of a pixel as a share of its distance. */
  private pixelSize = 0
  private readonly daylight = new Daylight()
  private readonly clouds = new Clouds()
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
    this.onFollowEnd = events.onFollowEnd
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    })
    this.renderer.shadowMap.enabled = true
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.scene.background = new THREE.Color(0x10151c)

    this.scene.add(this.daylight.direct, this.daylight.ambient, this.effectsRenderer.group, this.clouds.mesh)
    this.scene.add(this.selectionRing.mesh, this.routeLine.mesh, this.zoneLine.mesh)

    this.rtsCamera = new RtsCamera(canvas)
    this.editor = new TerrainEditor(canvas, this.rtsCamera.camera, {
      onChange: this.updateGround,
      onEdit: events.onEdit,
      onRamp: events.onRamp,
      onPlacement: events.onPlacement,
      onExplode: this.explode,
      onLightning: this.strike,
      onIgnite: (radius, from, to) => this.simulation?.ignite(radius, from, to),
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
      this.pixelSize = (2 * Math.tan(THREE.MathUtils.degToRad(this.rtsCamera.camera.fov / 2))) / clientHeight
    })
    this.resizeObserver.observe(canvas)
    this.renderer.setAnimationLoop(this.frame)
  }

  /** What was random in the current game follows from this. */
  get seed(): number | undefined {
    return this.simulation?.seed
  }

  get cameraState(): CameraState {
    return this.rtsCamera.state
  }

  /**
   * Shows a map, from the given camera position or else its center. A game on it
   * is the same each time for the same seed, if the player does the same.
   */
  setMap(map: GameMap, camera?: CameraState, seed = randomSeed()): void {
    this.removeMap()
    const { heightmap, entities, paths, units, beacons, zones, hemisphere = DEFAULT_HEMISPHERE } = map
    const { raw, stride, rows } = heightmap
    this.heightTexture = createGridTexture(raw, stride, rows)
    const simulation = new Simulation(map, seed, this.onMapChange)
    const { ground, scorch } = simulation
    this.simulation = simulation
    this.groundOverlay.setMap(ground, simulation.sight)
    this.groundOverlay.zones.setMap(heightmap, zones)
    // Everything so far is about to be drawn anyway.
    entities.takeChanges()
    units.takeChanges()
    this.heightmap = heightmap
    this.hemisphere = hemisphere
    this.entities = entities
    this.units = units
    this.beacons = beacons
    this.zones = zones
    this.scorchTexture = createSmoothTexture(scorch.amounts, scorch.columns, scorch.rows)
    this.pathTexture = createSmoothTexture(paths.amounts, paths.columns, paths.rows)
    paths.takeChanges() // The new texture has them already.
    this.entityRenderer = new EntityRenderer(heightmap, entities)
    this.unitRenderer = new UnitRenderer(heightmap, units)
    this.beaconRenderer = new BeaconRenderer(heightmap, beacons)
    this.zonePosts = new ZonePosts(heightmap, zones)
    this.scene.add(this.beaconRenderer.group, this.zonePosts.group)
    this.effectsRenderer.setMap({ heightmap, entities, modelOf: this.entityRenderer.modelOf })
    this.terrain = new Terrain(
      heightmap,
      { heights: this.heightTexture, scorch: this.scorchTexture, paths: this.pathTexture },
      this.editor.outline,
      this.groundOverlay,
      this.clouds,
    )
    this.sea = new Sea(heightmap, this.heightTexture, this.editor.outline, this.groundOverlay, this.clouds)
    this.terrain.showContours = this.showContours
    this.scene.add(this.terrain.group, this.sea.mesh, this.entityRenderer.group, this.unitRenderer.group)
    this.rtsCamera.setMap(heightmap, camera)
    this.editor.setMap({ ...map, ground })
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
    const { simulation } = this
    const map = simulation?.maps.of(id)
    if (!unit || !simulation || !map || !this.beacons) return undefined
    return {
      unit, map,
      beacons: beaconsKnownTo(this.beacons, unit),
      now: simulation.now,
      yaw: this.rtsCamera.state.yaw,
      activity: simulation.movement.describe(id),
      route: simulation.movement.routeOf(id),
    }
  }

  setOverlay(settings: OverlaySettings): void {
    this.groundOverlay.configure(settings)
  }

  setHemisphere(hemisphere: Hemisphere): void {
    this.hemisphere = hemisphere
  }

  /** Whether the camera stays with the selected unit and turns along with it. */
  setFollowing(isFollowing: boolean): void {
    this.isFollowing = isFollowing
    this.followed = undefined
    this.rtsCamera.stopFollowing()
  }

  setClouds(show: boolean): void {
    this.clouds.enabled = show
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
    this.zoneLine.dispose()
    this.removeMap()
    this.effectsRenderer.dispose()
    this.groundOverlay.dispose()
    this.clouds.dispose()
    this.daylight.direct.dispose()
    this.renderer.dispose()
  }

  private removeMap(): void {
    if (this.terrain) this.scene.remove(this.terrain.group)
    this.terrain?.dispose()
    if (this.sea) this.scene.remove(this.sea.mesh)
    this.sea?.dispose()
    for (const renderer of [this.entityRenderer, this.unitRenderer, this.beaconRenderer, this.zonePosts]) {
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
    this.simulation = undefined
    this.unitRenderer = undefined
    this.beacons = undefined
    this.zones = undefined
    this.zonePosts = undefined
    this.beaconRenderer = undefined
    this.heightmap = undefined
    this.terrain = undefined
    this.sea = undefined
    this.heightTexture = undefined
    this.scorchTexture = undefined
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
    const held = this.editor.adjusting
    const { simulation } = this
    if (this.clock.state === 'playing') {
      simulation?.update(gameSeconds, this.hourAt, held?.kind === 'unit' ? held.id : undefined)
    } else simulation?.idle(this.hourAt)
    this.updateFollowing(dt)
    this.updateLight(dt)
    for (const region of simulation?.scorch.takeChanges() ?? []) {
      updateGridTexture(this.scorchTexture!, region)
    }
    this.entityRenderer?.update(this.rtsCamera.camera, this.sunShadow.camera)
    this.unitRenderer?.update(this.poseOf, this.clock.state === 'playing', this.rtsCamera.camera.position)
    if (simulation) this.groundOverlay.lampLight.update(simulation.lights, skyBrightness(this.shownHour))
    this.effectsRenderer.group.visible = this.clock.state !== 'stopped'
    this.effectsRenderer.update(gameSeconds, this.rtsCamera.camera, this.daylight, this.pixelSize)
    const { areZonesShown } = this
    this.groundOverlay.zones.update(areZonesShown)
    if (this.zonePosts) this.zonePosts.group.visible = areZonesShown
    this.zonePosts?.update({ corners: this.editor.zoneCorners, team: this.editor.zone?.team ?? '' })
    this.updateSelection()
    this.terrain?.update(this.rtsCamera.camera, this.sunShadow.camera, this.pixelSize)
    this.sea?.update(dt)
    this.beaconRenderer?.update(dt, this.rtsCamera.camera)
    this.renderer.render(this.scene, this.rtsCamera.camera)
    this.onFrame(this.clock, this.rtsCamera.state.yaw)

    const end = performance.now()
    this.frames++
    this.cpuTotal += end - start
    if (end - this.statsStart >= STATS_INTERVAL_MS) this.reportStats(end)
  }

  /** Call after units moved, or they would jitter on the screen. */
  private updateFollowing(dt: number): void {
    if (!this.isFollowing) return
    const { rtsCamera } = this
    const current = this.selection.current
    if (current?.kind !== 'unit' || (this.followed !== undefined && !rtsCamera.isFollowing)) {
      this.setFollowing(false)
      this.onFollowEnd()
      return
    }
    if (this.followed !== current.id) rtsCamera.startFollowing()
    this.followed = current.id
    const held = this.editor.adjusting
    rtsCamera.follow(this.poseOf(current.id, current), dt, held?.kind === 'unit' && held.id === current.id)
  }

  /** Zones matter while placing or moving towers, and while working on zones themselves. */
  private get areZonesShown(): boolean {
    if (this.alwaysShowZones || this.selection.current?.kind === 'zone') return true
    const { settings, unit, adjusting } = this.editor
    if (settings?.tool === 'zone') return true
    if (settings?.tool === 'unit' && unit && !isMobile(unitType(unit.type))) return true
    const moved = adjusting?.kind === 'unit' ? this.units?.get(adjusting.id) : undefined
    return moved !== undefined && !isMobile(unitType(moved.type))
  }

  /** The time of day that the sky shows, which is also what units see by. */
  private get shownHour(): number {
    return this.hourAt(this.clock.seconds)
  }

  private hourAt = (seconds: number): number =>
    this.sunLocked ? this.clock.startHour : this.clock.hourAt(seconds)

  private updateLight(dt: number): void {
    this.daylight.setHour(this.shownHour, this.hemisphere)
    const bolt = this.skyFlash ? this.effectsRenderer.brightestBolt : undefined
    this.daylight.ambient.intensity += SKY_FLASH * (bolt?.skyBrightness ?? 0)
    this.clouds.setFlash(bolt?.origin.x ?? 0, bolt?.origin.z ?? 0, bolt?.skyBrightness ?? 0)
    if (!this.heightmap) return
    const { width, depth } = this.heightmap
    const { camera, state } = this.rtsCamera
    const extent = { width, depth, ...this.heightmap.heightRange() }
    this.sunShadow.update(this.daylight.direction, camera, state.distance, extent)
    this.clouds.update(dt, this.daylight, camera, state.distance, extent)
  }

  private explode = ({ x, z }: Position, radius: number): void => {
    // First, to start from the ground as it was.
    this.effectsRenderer.explode(x, z, radius)
    this.blast({ x, z }, radius)
  }

  /** Lightning does what an explosion does, and only looks different. */
  private strike = ({ x, z }: Position, radius: number): void => {
    this.effectsRenderer.strike(x, z, radius)
    this.blast({ x, z }, radius)
  }

  private blast(at: Position, radius: number): void {
    const changed = this.simulation?.explode(at, radius)
    if (changed) this.updateGround(changed)
  }

  /** Brings everything up to date with height samples that changed. */
  private updateGround = (region: Region): void => {
    if (this.heightTexture) updateGridTexture(this.heightTexture, region)
    this.terrain?.levels.updateGround(region)
    const cells = this.simulation?.updateGround(region)
    if (cells) this.groundOverlay.updateGround(cells)
    // Samples are 1m apart, so the region is also an area in meters.
    this.entityRenderer?.invalidate(region)
    this.unitRenderer?.invalidate()
    this.beaconRenderer?.invalidate()
    this.zonePosts?.invalidate()
  }

  /** Finds what was clicked. Things behind a hill don't count. */
  private pick = (raycaster: THREE.Raycaster): SelectedId | undefined => {
    const { heightmap, entities, units, beacons, entityRenderer, unitRenderer, beaconRenderer } = this
    if (!heightmap || !entities || !units || !beacons) return undefined
    const { origin, direction } = raycaster.ray
    const ground = raycastGround(heightmap, origin, direction)
    let hit: (SelectedId & { distance: number }) | undefined
    for (const [kind, renderer] of [
      ['unit', unitRenderer], ['entity', entityRenderer], ['beacon', beaconRenderer], ['zone', this.areZonesShown ? this.zonePosts : undefined],
    ] as const) {
      const found = renderer?.pick(raycaster)
      if (found && (!hit || found.distance < hit.distance)) hit = { ...found, kind }
    }
    // The ground is found less precisely far away.
    if (hit && (!ground || hit.distance <= origin.distanceTo(ground) + 1)) return { kind: hit.kind, id: hit.id, corner: hit.corner }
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
    if (nearest || !this.areZonesShown) return nearest
    // Posts are thin from afar, so these count from farther away then.
    nearestDistance = Math.max(PICK_DISTANCE, origin.distanceTo(ground) * CORNER_PICK_SHARE)
    for (const [id, zone] of this.zones?.entries() ?? []) {
      cornersOf(zone).forEach((at, corner) => consider({ kind: 'zone', id, corner }, at))
    }
    if (nearest) return nearest
    const zone = this.zones?.findAt(ground)
    return zone === undefined ? undefined : { kind: 'zone', id: zone }
  }

  private updateSelection(): void {
    this.selection.update()
    const { current } = this.selection
    // Sensors also turn without a game, to show how they will.
    const time = this.clock.state === 'stopped' ? performance.now() / 1000 : this.simulation?.now ?? 0
    const shown = this.sensorView && current?.kind === 'unit' ? current.id : undefined
    this.groundOverlay.sensorView.update(shown, time, this.simulation?.lights.revision ?? 0)
    const reach = current && this.reachOf(current)
    if (!current || !reach || !this.heightmap) this.selectionRing.hide()
    else {
      const at = current.kind === 'unit' ? this.poseOf(current.id, current) : positionOf(current)
      this.selectionRing.show(this.heightmap, at, reach, this.rtsCamera.camera)
    }
    let outline = this.editor.zoneOutline
    if (outline.length === 0 && current?.kind === 'zone') {
      const corners = cornersOf(current)
      outline = [...corners, corners[0]]
    }
    if (outline.length < 2 || !this.heightmap) this.zoneLine.hide()
    else this.zoneLine.show(this.heightmap, outline, this.rtsCamera.camera)
    const route = current?.kind === 'unit' ? this.simulation?.movement.routeOf(current.id) : undefined
    if (!route || current?.kind !== 'unit' || !this.heightmap) this.routeLine.hide()
    else this.routeLine.show(this.heightmap, [this.poseOf(current.id, current), ...route], this.rtsCamera.camera)
  }

  private poseOf: PoseOf = (id, unit) => this.simulation?.poseOf(id, unit) ?? unit

  /** Radius of the ring around something selected, or undefined while its model is loading. */
  private reachOf(selected: Selected): number | undefined {
    if (selected.kind === 'unit') return unitType(selected.type).footprint * 1.4
    if (selected.kind === 'beacon') return 1.5
    // All of a zone has a line around it instead.
    if (selected.kind === 'zone') return selected.corner === undefined ? undefined : 1.5
    const box = this.entityRenderer?.modelOf(selected.type)?.geometry.boundingBox
    return box ? Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z) * selected.scale : undefined
  }

  /** Shows what the simulation found to be changed. */
  private onMapChange = (what: MapChange, region: Region): void => {
    if (what === 'paths') {
      if (this.pathTexture) updateGridTexture(this.pathTexture, region)
      return
    }
    this.groundOverlay.updateBlocked(region)
    if (what === 'towers') return
    this.entityRenderer?.invalidate({
      x0: region.x0 * CELL_SIZE,
      z0: region.z0 * CELL_SIZE,
      x1: (region.x1 + 1) * CELL_SIZE,
      z1: (region.z1 + 1) * CELL_SIZE,
    })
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
