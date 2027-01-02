import * as THREE from 'three'
import { BrushOutline } from '../render/brush-outline.ts'
import type { GroundGrid } from '../world/ground-grid.ts'
import { SEA_LEVEL, type Heightmap, type Region } from '../world/heightmap.ts'
import { raycastGround } from '../world/raycast.ts'
import type { GameMap } from '../world/map-store.ts'
import { placementPoint, type PlacementProblem } from '../world/unit-placement.ts'
import { unitType } from '../world/unit-types.ts'
import { Adjuster, type Change } from './adjuster.ts'
import { BeaconPlacer, type BeaconSettings } from './beacon-placer.ts'
import { History } from './history.ts'
import { PathPainter } from './path-painter.ts'
import { Scatterer, type ScatterSettings } from './scatterer.ts'
import { Sculptor, type BrushTool, type Point } from './sculptor.ts'
import type { SelectedId } from './selection.ts'
import { UnitPlacer, type UnitSettings } from './unit-placer.ts'
import { ZoneDrawer, type ZoneSettings } from './zone-drawer.ts'

export const TOOL_IDS = [
  'select',
  'raise', 'lower', 'smooth', 'flatten', 'ramp', 'scatter', 'erase', 'ignite', 'explode', 'lightning',
  'path', 'unit', 'beacon', 'zone',
] as const
export type Tool = (typeof TOOL_IDS)[number]
/** Tools that change the map under a brush. */
export type MapTool = Exclude<Tool, 'select'>

export interface ToolSettings {
  tool: MapTool
  /** In meters. */
  radius: number
  /** From 0 to 1. Only used by tools that shape the ground gradually. */
  strength: number
  /** Share of entities that the erase tool removes, above 0 and up to 1. */
  eraseDensity: number
  /** Whether the path tool removes paths instead of painting them. */
  removePath: boolean
  /** Share of the stones of a full path that the path tool lays. */
  pathDensity: number
}

/** Size of a ramp being dragged out, in meters. */
export interface RampSize {
  length: number
  /** Negative when the ramp leads down. */
  rise: number
}

/** Shorter drags are taken for accidental clicks. */
const MIN_RAMP_LENGTH = 1
/** Radius that shows where a beacon or a corner goes, in meters. */
const POINT_OUTLINE = 1
/** Clicks within this many pixels of a corner are on it. */
const CORNER_REACH = 12
const NO_CORNERS: readonly Point[] = []

export interface EditorEvents {
  /** Heights changed and need redrawing. Runs every frame during a stroke. */
  onChange: (region: Region) => void
  /** A stroke, undo or redo has finished. */
  onEdit: () => void
  /** The size of the ramp being dragged, or undefined when there is none. */
  onRamp: (size: RampSize | undefined) => void
  /** Why something can't be placed or moved under the pointer, or undefined if it can. */
  onPlacement: (problem: PlacementProblem | undefined) => void
  /** The explode tool was used at a place, with a radius in meters. */
  onExplode: (at: Point, radius: number) => void
  /** The same for the lightning tool. */
  onLightning: (at: Point, radius: number) => void
  onIgnite: (radius: number, from: Point, to: Point) => void
}

/** A stroke in progress, whichever tool it is for. */
interface Stroke {
  /** Applies the tool along a line. Returns the height samples that changed. */
  paint: (from: Point, to: Point, dt: number) => Region | undefined
  end: () => void
  /** Where to keep the outline, if it doesn't follow the pointer. */
  at?: Point
}

/** Turns left-button dragging on the canvas into edits to the map. */
export class TerrainEditor {
  /** The active tool, or undefined when not editing. */
  settings: ToolSettings | undefined
  /** What the scatter tool places. */
  scatter: ScatterSettings | undefined
  /** What the unit tool places. */
  unit: UnitSettings | undefined
  /** What the beacon tool places. */
  beacon: BeaconSettings | undefined
  /** What the zone tool draws. */
  zone: ZoneSettings | undefined
  readonly outline = new BrushOutline()
  private readonly element: HTMLElement
  private readonly camera: THREE.Camera
  private readonly notify: EditorEvents
  private readonly events = new AbortController()
  private readonly raycaster = new THREE.Raycaster()
  private readonly lastView = new THREE.Matrix4()
  private heightmap: Heightmap | undefined
  private history = new History()
  /** Undo histories by map, so that they survive playing on a copy of it. */
  private readonly histories = new WeakMap<Heightmap, History>()
  private sculptor: Sculptor | undefined
  private scatterer: Scatterer | undefined
  private pathPainter: PathPainter | undefined
  private unitPlacer: UnitPlacer | undefined
  private beaconPlacer: BeaconPlacer | undefined
  private zoneDrawer: ZoneDrawer | undefined
  private adjuster: Adjuster | undefined
  /** Why what is being adjusted can't go where it should. */
  private adjustProblem: PlacementProblem | undefined
  /** The last one that was reported. */
  private placementProblem: PlacementProblem | undefined
  private pointer: THREE.Vector2 | undefined
  private pointerMoved = false
  /** The ground under the pointer. */
  private target: Point | undefined
  private stroke:
    | (Stroke & { pointerId: number; radius: number; last?: Point; painted: boolean })
    | undefined
  private ramp: { pointerId: number; radius: number; from: Point; to: Point } | undefined

  constructor(element: HTMLElement, camera: THREE.Camera, notify: EditorEvents) {
    this.element = element
    this.camera = camera
    this.notify = notify
    const { signal } = this.events
    element.addEventListener('pointerdown', this.onPointerDown, { signal })
    element.addEventListener('pointermove', this.trackPointer, { signal })
    element.addEventListener('pointerup', this.onPointerEnd, { signal })
    element.addEventListener('pointercancel', this.onPointerCancel, { signal })
    element.addEventListener('pointerleave', () => (this.pointer = undefined), { signal })
  }

  /** Whether a change is in progress, such as a stroke. */
  get isEditing(): boolean {
    return this.stroke !== undefined || this.ramp !== undefined || this.adjuster?.isActive === true
  }

  /** What is being moved or adjusted. */
  get adjusting(): SelectedId | undefined {
    return this.adjuster?.adjusting
  }

  /** Whether a zone was begun and isn't finished. */
  get isDrawingZone(): boolean {
    return this.zoneDrawer !== undefined && this.zoneDrawer.corners.length > 0
  }

  /** The outline of the zone being drawn so far, up to the pointer. */
  get zoneOutline(): readonly Point[] {
    const corners = this.zoneCorners
    if (corners.length === 0 || !this.target) return corners
    return [...corners, this.isClosingZone ? corners[0] : this.target]
  }

  /** The corners of the zone being drawn. Always the same array until they change. */
  get zoneCorners(): readonly Point[] {
    return this.zoneDrawer?.corners ?? NO_CORNERS
  }

  get canUndo(): boolean {
    return !this.isEditing && (this.isDrawingZone || this.history.canUndo)
  }

  get canRedo(): boolean {
    return !this.isEditing && !this.isDrawingZone && this.history.canRedo
  }

  /** Switches to another map. Returning to an earlier one brings back its undo history. */
  setMap(map: GameMap & { ground: GroundGrid }): void {
    this.heightmap = map.heightmap
    this.history = this.histories.get(map.heightmap) ?? new History()
    this.histories.set(map.heightmap, this.history)
    this.sculptor = new Sculptor(map.heightmap, this.history)
    this.scatterer = new Scatterer(map, this.history)
    this.pathPainter = new PathPainter(map, this.history)
    this.unitPlacer = new UnitPlacer(map, this.history)
    this.beaconPlacer = new BeaconPlacer(map, this.history)
    this.zoneDrawer = new ZoneDrawer(map, this.history)
    this.adjuster = new Adjuster(map, this.history)
    this.adjustProblem = undefined
    this.stroke = undefined
    this.target = undefined
    this.cancelRamp()
  }

  /** Abandons the ramp being dragged. Returns whether there was one. */
  cancelRamp(): boolean {
    if (!this.ramp) return false
    this.ramp = undefined
    this.notify.onRamp(undefined)
    return true
  }

  /** Abandons the zone being drawn. Returns whether there was one. */
  cancelZone(): boolean {
    if (!this.isDrawingZone) return false
    this.zoneDrawer?.cancel()
    this.notify.onEdit()
    return true
  }

  /** Takes back the last corner of the zone being drawn. Returns whether there was one. */
  removeZoneCorner(): boolean {
    if (!this.isDrawingZone) return false
    this.zoneDrawer?.removeLast()
    this.notify.onEdit()
    return true
  }

  /** Puts the zone being drawn on the map, if it has enough corners. */
  finishZone(): void {
    if (!this.zoneDrawer?.canFinish || !this.zone) return
    this.zoneDrawer.finish(this.zone)
    this.notify.onEdit()
  }

  /** Removes an entity, unit, beacon or zone, which can be undone. */
  remove(which: SelectedId): void {
    if (this.stroke || this.ramp) return
    if (this.adjuster?.remove(which)) this.notify.onEdit()
  }

  /** Moves an entity, unit, beacon or zone, if there is room. Call finishAdjusting() at the end. */
  move(which: SelectedId, to: Point): void {
    this.adjustProblem = this.adjuster?.move(which, to)
  }

  /** Changes values of an entity, unit, beacon or zone. Call finishAdjusting() at the end. */
  adjust(which: SelectedId, change: Change): void {
    this.adjustProblem = this.adjuster?.change(which, change)
  }

  /** Makes what was moved or adjusted undoable. */
  finishAdjusting(): void {
    this.adjustProblem = undefined
    this.adjuster?.finish()
    this.notify.onEdit()
  }

  undo(): void {
    if (this.removeZoneCorner()) return
    if (this.canUndo) this.finishEdit(this.history.undo())
  }

  redo(): void {
    if (this.canRedo) this.finishEdit(this.history.redo())
  }

  /** Paints and moves the outline. Expects the camera's matrices to be current. */
  update(dt: number): void {
    // While painting with a still pointer, hold the position. Otherwise the
    // rising ground would meet the pointer's ray sooner and sooner, and the
    // brush would creep toward the camera.
    const viewChanged = !this.camera.matrixWorld.equals(this.lastView)
    this.lastView.copy(this.camera.matrixWorld)
    if (!this.stroke || this.pointerMoved || viewChanged) this.target = this.pick()
    this.pointerMoved = false

    if (this.stroke) this.paint(dt)
    if (this.settings?.tool !== 'zone') this.cancelZone()
    this.checkPlacement()

    if (this.ramp) {
      this.stretchRamp(this.ramp)
      this.outline.show(this.ramp.from, this.ramp.to, this.ramp.radius)
      return
    }
    const { stroke, settings, unit } = this
    let radius = stroke?.radius ?? settings?.radius
    let at = stroke?.at ?? this.target
    if (!stroke && at && settings?.tool === 'unit' && unit) {
      radius = unitType(unit.type).footprint
      at = placementPoint(unit.type, at)
    }
    if (settings?.tool === 'beacon' || settings?.tool === 'zone') radius = POINT_OUTLINE
    if (settings?.tool === 'zone' && this.isClosingZone) at = this.zoneDrawer!.corners[0]
    if (radius && at) this.outline.show(at, at, radius)
    else this.outline.hide()
  }

  dispose(): void {
    this.events.abort()
  }

  /** Says ahead of a click whether a unit can go where the pointer is, or why something can't be moved. */
  private checkPlacement(): void {
    const { stroke, settings, unit, target, unitPlacer } = this
    const isPlacing = !stroke && settings?.tool === 'unit' && unit && target
    const problem = isPlacing ? unitPlacer?.problemAt(unit, target) : this.adjustProblem
    if (problem === this.placementProblem) return
    this.placementProblem = problem
    this.notify.onPlacement(problem)
  }

  private paint(dt: number): void {
    const { stroke, target } = this
    if (!stroke) return
    if (target) {
      const region = stroke.paint(stroke.last ?? target, target, dt)
      stroke.painted = true
      if (region) this.notify.onChange(region)
    }
    stroke.last = target
  }

  /** Moves the end of the ramp to the pointer, if that is over the map. */
  private stretchRamp(ramp: { from: Point; to: Point }): void {
    if (!this.target || !this.heightmap) return
    const { from } = ramp
    const to = this.target
    ramp.to = to
    this.notify.onRamp({
      length: Math.hypot(to.x - from.x, to.z - from.z),
      rise: this.heightmap.heightAt(to.x, to.z) - this.heightmap.heightAt(from.x, from.z),
    })
  }

  private pick(): Point | undefined {
    if ((!this.settings && !this.isEditing) || !this.pointer || !this.heightmap) return undefined
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const { origin, direction } = this.raycaster.ray
    return raycastGround(this.heightmap, origin, direction)
  }

  /** Whether a click would finish the zone being drawn, by going back to its first corner. */
  private get isClosingZone(): boolean {
    const { zoneDrawer } = this
    return zoneDrawer !== undefined && zoneDrawer.canFinish && this.isOnCorner(zoneDrawer.corners[0])
  }

  /** Whether the pointer is near a place on the ground, as seen on the screen. */
  private isOnCorner({ x, z }: Point): boolean {
    const { pointer, heightmap } = this
    if (!pointer || !heightmap) return false
    const seen = new THREE.Vector3(x, Math.max(heightmap.heightAt(x, z), SEA_LEVEL), z).project(this.camera)
    const { clientWidth, clientHeight } = this.element
    return Math.hypot((seen.x - pointer.x) * clientWidth, (seen.y - pointer.y) * clientHeight) / 2 <= CORNER_REACH
  }

  /** Adds a corner, or finishes the zone with a click on its first corner or twice on the last. */
  private clickZone(at: Point): void {
    const { zoneDrawer } = this
    if (!zoneDrawer) return
    const last = zoneDrawer.corners.at(-1)
    if (this.isClosingZone || (last && this.isOnCorner(last))) {
      this.finishZone()
      return
    }
    zoneDrawer.add(at)
    this.notify.onEdit()
  }

  private finishEdit(region: Region | undefined): void {
    if (region) this.notify.onChange(region)
    this.notify.onEdit()
  }

  private trackPointer = (event: PointerEvent): void => {
    const rect = this.element.getBoundingClientRect()
    this.pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2,
    )
    this.pointerMoved = true
  }

  private onPointerDown = (event: PointerEvent): void => {
    // Dragging with Alt rotates the camera instead.
    if (event.button !== 0 || event.altKey || event.shiftKey || !this.settings || this.isEditing) return
    this.trackPointer(event)
    const start = this.pick()
    if (!start) return
    event.preventDefault()
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    this.element.setPointerCapture(event.pointerId)
    this.target = start
    const { pointerId } = event
    const { tool, radius, strength, eraseDensity, removePath, pathDensity } = this.settings
    if (tool === 'zone') {
      this.clickZone(start)
    } else if (tool === 'explode') {
      this.notify.onExplode(start, radius)
    } else if (tool === 'lightning') {
      this.notify.onLightning(start, radius)
    } else if (tool === 'ramp') {
      this.ramp = { pointerId, radius, from: start, to: start }
    } else {
      let stroke: (Stroke & { radius?: number }) | undefined
      if (tool === 'ignite') stroke = this.startIgniting(radius)
      else if (tool === 'unit') stroke = this.startPlacing(start)
      else if (tool === 'beacon') stroke = this.startBeacon(start)
      else if (tool === 'path') stroke = this.startPath(radius, removePath ? 0 : pathDensity)
      else if (tool === 'scatter' || tool === 'erase') {
        stroke = this.startScattering(tool, radius, eraseDensity)
      } else stroke = this.startSculpting(tool, radius, strength, start)
      if (stroke) this.stroke = { radius, ...stroke, pointerId, painted: false }
    }
  }

  private startSculpting(
    tool: BrushTool,
    radius: number,
    strength: number,
    start: Point,
  ): Stroke | undefined {
    const { sculptor } = this
    if (!sculptor) return undefined
    sculptor.beginStroke(start)
    return {
      paint: (from, to, dt) => sculptor.paint({ tool, radius, strength }, from, to, dt),
      end: () => sculptor.endStroke(),
    }
  }

  private startScattering(
    tool: 'scatter' | 'erase',
    radius: number,
    eraseDensity: number,
  ): Stroke | undefined {
    const { scatterer, scatter } = this
    if (!scatterer || !scatter) return undefined
    return {
      paint: (from, to, dt) => {
        if (tool === 'scatter') scatterer.scatter(scatter, radius, from, to, dt)
        else scatterer.erase(radius, eraseDensity, from, to)
        return undefined
      },
      end: () => scatterer.endStroke(),
    }
  }

  /** Places a unit at once. Dragging on turns it toward the pointer. */
  private startPlacing(start: Point): (Stroke & { radius: number }) | undefined {
    const { unitPlacer, unit } = this
    const at = unit && unitPlacer?.place(unit, start)
    if (!at || !unitPlacer) return undefined
    return {
      at,
      radius: unitType(unit.type).footprint,
      paint: (_, to) => {
        unitPlacer.turn(to)
        return undefined
      },
      end: () => unitPlacer.finish(),
    }
  }

  /** Places a beacon at once. It follows the pointer until that is released. */
  private startBeacon(start: Point): Stroke | undefined {
    const { beaconPlacer, beacon } = this
    if (!beaconPlacer || !beacon) return undefined
    beaconPlacer.place(beacon, start)
    return {
      paint: (_, to) => {
        beaconPlacer.moveTo(to)
        return undefined
      },
      end: () => beaconPlacer.finish(),
    }
  }

  private startPath(radius: number, density: number): Stroke | undefined {
    const { pathPainter } = this
    if (!pathPainter) return undefined
    return {
      paint: (from, to) => {
        pathPainter.paint(radius, density, from, to)
        return undefined
      },
      end: () => pathPainter.endStroke(),
    }
  }

  /** Can't be undone, unlike other tools. It is part of the game, not of editing. */
  private startIgniting(radius: number): Stroke {
    return {
      paint: (from, to) => {
        this.notify.onIgnite(radius, from, to)
        return undefined
      },
      end: () => {},
    }
  }

  private onPointerCancel = (event: PointerEvent): void => {
    if (this.ramp?.pointerId === event.pointerId) this.cancelRamp()
    else this.onPointerEnd(event)
  }

  private onPointerEnd = (event: PointerEvent): void => {
    if (this.ramp?.pointerId === event.pointerId) {
      // The pointer may have moved since the last frame.
      this.trackPointer(event)
      this.target = this.pick()
      this.stretchRamp(this.ramp)
      const { from, to, radius } = this.ramp
      this.cancelRamp()
      if (Math.hypot(to.x - from.x, to.z - from.z) < MIN_RAMP_LENGTH) return
      const region = this.sculptor?.ramp(from, to, radius)
      if (region) this.finishEdit(region)
      return
    }
    if (this.stroke?.pointerId !== event.pointerId) return
    // A quick click can begin and end between two frames.
    if (!this.stroke.painted) this.paint(1 / 60)
    this.stroke.end()
    this.stroke = undefined
    this.notify.onEdit()
  }
}
