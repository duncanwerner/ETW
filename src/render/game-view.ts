import * as THREE from 'three'
import type { CameraState, OverlaySettings } from '../settings.ts'
import { Selection, type SelectedEntity } from '../editor/selection.ts'
import { TerrainEditor, type RampSize, type Tool, type ToolSettings } from '../editor/terrain-editor.ts'
import { Craters } from '../game/craters.ts'
import { explode } from '../game/explosions.ts'
import { Fires } from '../game/fires.ts'
import { GameClock } from '../game/game-clock.ts'
import type { EntityStore } from '../world/entities.ts'
import { CELL_SIZE, GroundGrid } from '../world/ground-grid.ts'
import type { Heightmap, Region } from '../world/heightmap.ts'
import type { PathMap } from '../world/paths.ts'
import { raycastGround } from '../world/raycast.ts'
import { ScorchMap } from '../world/scorch.ts'
import { DEFAULT_HEMISPHERE, type GameMap, type Hemisphere } from '../world/map-store.ts'
import { Daylight } from './daylight.ts'
import { EffectsRenderer } from './effects-renderer.ts'
import { EntityRenderer } from './entity-renderer.ts'
import { createGridTexture, createSmoothTexture, updateGridTexture } from './grid-texture.ts'
import { GroundOverlay } from './ground-overlay.ts'
import { RtsCamera } from './rts-camera.ts'
import { SelectionRing } from './selection-ring.ts'
import { Sea } from './sea.ts'
import { SunShadow } from './sun-shadow.ts'
import { Terrain } from './terrain.ts'

export interface GameViewEvents {
  onStats: (stats: RenderStats) => void
  /** Called every frame with the game's clock and the camera's rotation. */
  onFrame: (clock: GameClock, yaw: number) => void
  /** The terrain was edited, or its undo history changed. */
  onEdit: () => void
  /** The size of the ramp being dragged, or undefined when there is none. */
  onRamp: (size: RampSize | undefined) => void
  /** Another entity was selected or none, or the selected one changed. */
  onSelect: (entity: SelectedEntity | undefined) => void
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
  private fires: Fires | undefined
  private craters: Craters | undefined
  private entityRenderer: EntityRenderer | undefined
  private readonly effectsRenderer = new EffectsRenderer()
  private readonly selectionRing = new SelectionRing()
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

    this.scene.add(this.daylight.direct, this.daylight.ambient, this.effectsRenderer.group, this.selectionRing.mesh)

    this.rtsCamera = new RtsCamera(canvas)
    this.editor = new TerrainEditor(canvas, this.rtsCamera.camera, {
      onChange: this.updateGround,
      onEdit: events.onEdit,
      onRamp: events.onRamp,
      onExplode: this.explode,
    })
    this.selection = new Selection(canvas, this.rtsCamera.camera, {
      pick: this.pick,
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
  setMap({ heightmap, entities, paths, hemisphere = DEFAULT_HEMISPHERE }: GameMap, camera?: CameraState): void {
    this.removeMap()
    const { raw, stride, rows } = heightmap
    this.heightTexture = createGridTexture(raw, stride, rows)
    this.ground = new GroundGrid(heightmap)
    this.groundOverlay.setMap(this.ground, entities)
    entities.takeChanges() // Everything so far is about to be drawn anyway.
    this.heightmap = heightmap
    this.hemisphere = hemisphere
    this.entities = entities
    this.craters = new Craters(heightmap)
    this.scorch = new ScorchMap(heightmap)
    this.scorchTexture = createSmoothTexture(this.scorch.amounts, this.scorch.columns, this.scorch.rows)
    this.paths = paths
    this.pathTexture = createSmoothTexture(paths.amounts, paths.columns, paths.rows)
    paths.takeChanges() // The new texture has them already.
    this.fires = new Fires({ entities, scorch: this.scorch })
    this.entityRenderer = new EntityRenderer(heightmap, entities)
    this.effectsRenderer.setMap({ heightmap, entities, modelOf: this.entityRenderer.modelOf })
    this.terrain = new Terrain(
      heightmap,
      { heights: this.heightTexture, scorch: this.scorchTexture, paths: this.pathTexture },
      this.editor.outline,
      this.groundOverlay,
    )
    this.sea = new Sea(heightmap, this.heightTexture, this.editor.outline, this.groundOverlay)
    this.terrain.showContours = this.showContours
    this.scene.add(this.terrain.mesh, this.sea.mesh, this.entityRenderer.group)
    this.rtsCamera.setMap(heightmap, camera)
    this.editor.setMap({ heightmap, entities, paths, ground: this.ground })
    this.selection.setMap(entities)
  }

  /** Gives the left button a tool. Without one, or to select, dragging pans the camera. */
  setTool(settings: (Omit<ToolSettings, 'tool'> & { tool: Tool }) | undefined): void {
    this.selection.enabled = settings?.tool === 'select'
    const { tool, ...options } = settings ?? {}
    this.editor.settings =
      tool && tool !== 'select' ? { ...(options as Omit<ToolSettings, 'tool'>), tool } : undefined
    this.rtsCamera.leftButtonPans = this.editor.settings === undefined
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
    if (this.entityRenderer) {
      this.scene.remove(this.entityRenderer.group)
      this.entityRenderer.dispose()
    }
    this.effectsRenderer.setMap(undefined)
    this.heightTexture?.dispose()
    this.scorchTexture?.dispose()
    this.pathTexture?.dispose()
    this.entityRenderer = undefined
    this.entities = undefined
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
    this.updateLight()
    for (const region of this.scorch?.takeChanges() ?? []) {
      updateGridTexture(this.scorchTexture!, region)
    }
    for (const region of this.paths?.takeChanges() ?? []) {
      updateGridTexture(this.pathTexture!, region)
    }
    this.updateEntities()
    this.effectsRenderer.group.visible = this.clock.state !== 'stopped'
    this.effectsRenderer.update(gameSeconds, this.rtsCamera.camera, this.daylight)
    this.updateSelection()
    this.terrain?.update(this.rtsCamera.camera, this.sunShadow.camera)
    this.sea?.update(dt)
    this.renderer.render(this.scene, this.rtsCamera.camera)
    this.onFrame(this.clock, this.rtsCamera.state.yaw)

    const end = performance.now()
    this.frames++
    this.cpuTotal += end - start
    if (end - this.statsStart >= STATS_INTERVAL_MS) this.reportStats(end)
  }

  private updateLight(): void {
    this.daylight.setHour(this.sunLocked ? this.clock.startHour : this.clock.hour, this.hemisphere)
    if (!this.heightmap) return
    const { width, depth } = this.heightmap
    const { camera, state } = this.rtsCamera
    const extent = { width, depth, ...this.heightmap.heightRange() }
    this.sunShadow.update(this.daylight.direction, camera, state.distance, extent)
  }

  private explode = ({ x, z }: { x: number; z: number }, radius: number): void => {
    const { entities, scorch, craters } = this
    if (!entities || !scorch || !craters) return
    // First, to start from the ground as it was.
    this.effectsRenderer.explode(x, z, radius)
    const changed = explode({ entities, scorch, craters }, { x, z }, radius)
    if (changed) this.updateGround(changed)
  }

  /** Brings everything up to date with height samples that changed. */
  private updateGround = (region: Region): void => {
    if (this.heightTexture) updateGridTexture(this.heightTexture, region)
    if (this.ground) this.groundOverlay.updateGround(this.ground.update(region))
    // Samples are 1m apart, so the region is also an area in meters.
    this.entityRenderer?.invalidate(region)
  }

  /** Finds what was clicked. Entities behind a hill don't count. */
  private pick = (raycaster: THREE.Raycaster): number | undefined => {
    const { heightmap, entities, entityRenderer } = this
    if (!heightmap || !entities || !entityRenderer) return undefined
    const { origin, direction } = raycaster.ray
    const ground = raycastGround(heightmap, origin, direction)
    const hit = entityRenderer.pick(raycaster)
    // The ground is found less precisely far away.
    if (hit && (!ground || hit.distance <= origin.distanceTo(ground) + 1)) return hit.id
    if (!ground) return undefined
    const distanceTo = (id: number) => {
      const { x, z } = entities.get(id)!
      return Math.hypot(x - ground.x, z - ground.z)
    }
    return entities
      .findWithin(ground.x, ground.z, PICK_DISTANCE)
      .sort((a, b) => distanceTo(a) - distanceTo(b))[0]
  }

  private updateSelection(): void {
    this.selection.update()
    const { entity } = this.selection
    const model = entity && this.entityRenderer?.modelOf(entity.type)
    if (!entity || !model || !this.heightmap) {
      this.selectionRing.hide()
      return
    }
    const { min, max } = model.geometry.boundingBox!
    const reach = Math.max(-min.x, max.x, -min.z, max.z) * entity.scale
    this.selectionRing.show(this.heightmap, entity, reach, this.rtsCamera.camera)
  }

  private updateEntities(): void {
    const cells = this.entities?.takeChanges()
    if (cells) {
      this.groundOverlay.updateEntities(cells)
      this.entityRenderer?.invalidate({
        x0: cells.x0 * CELL_SIZE,
        z0: cells.z0 * CELL_SIZE,
        x1: (cells.x1 + 1) * CELL_SIZE,
        z1: (cells.z1 + 1) * CELL_SIZE,
      })
    }
    this.entityRenderer?.update(this.rtsCamera.camera, this.sunShadow.camera)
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
