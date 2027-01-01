import * as THREE from 'three'
import { BrushOutline } from '../render/brush-outline.ts'
import type { Heightmap, Region } from '../world/heightmap.ts'
import { raycastGround } from '../world/raycast.ts'
import { Sculptor, type BrushTool, type Point } from './sculptor.ts'

export const TOOL_IDS = ['raise', 'lower', 'smooth', 'flatten', 'ramp'] as const
export type Tool = BrushTool | 'ramp'

export interface ToolSettings {
  tool: Tool
  /** In meters. */
  radius: number
  /** From 0 to 1. The ramp tool ignores it. */
  strength: number
}

/** Size of a ramp being dragged out, in meters. */
export interface RampSize {
  length: number
  /** Negative when the ramp leads down. */
  rise: number
}

/** Shorter drags are taken for accidental clicks. */
const MIN_RAMP_LENGTH = 1

export interface EditorEvents {
  /** Heights changed and need redrawing. Runs every frame during a stroke. */
  onChange: (region: Region) => void
  /** A stroke, undo or redo has finished. */
  onEdit: () => void
  /** The size of the ramp being dragged, or undefined when there is none. */
  onRamp: (size: RampSize | undefined) => void
}

/** Turns left-button dragging on the canvas into brush strokes and ramps. */
export class TerrainEditor {
  /** The active tool, or undefined when not editing. */
  settings: ToolSettings | undefined
  readonly outline = new BrushOutline()
  private readonly element: HTMLElement
  private readonly camera: THREE.Camera
  private readonly notify: EditorEvents
  private readonly events = new AbortController()
  private readonly raycaster = new THREE.Raycaster()
  private readonly lastView = new THREE.Matrix4()
  private heightmap: Heightmap | undefined
  private sculptor: Sculptor | undefined
  private pointer: THREE.Vector2 | undefined
  private pointerMoved = false
  /** The ground under the pointer. */
  private target: Point | undefined
  private stroke:
    | { pointerId: number; settings: ToolSettings; tool: BrushTool; last?: Point; painted: boolean }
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

  /** Whether the pointer is being dragged with a tool. */
  get isEditing(): boolean {
    return this.stroke !== undefined || this.ramp !== undefined
  }

  get canUndo(): boolean {
    return this.sculptor?.canUndo ?? false
  }

  get canRedo(): boolean {
    return this.sculptor?.canRedo ?? false
  }

  /** Switches to another map, which starts with an empty undo history. */
  setMap(heightmap: Heightmap): void {
    this.heightmap = heightmap
    this.sculptor = new Sculptor(heightmap)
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

  undo(): void {
    if (!this.isEditing) this.finishEdit(this.sculptor?.undo())
  }

  redo(): void {
    if (!this.isEditing) this.finishEdit(this.sculptor?.redo())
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

    if (this.ramp) {
      this.stretchRamp(this.ramp)
      this.outline.show(this.ramp.from, this.ramp.to, this.ramp.radius)
      return
    }
    const settings = this.stroke?.settings ?? this.settings
    if (settings && this.target) this.outline.show(this.target, this.target, settings.radius)
    else this.outline.hide()
  }

  dispose(): void {
    this.events.abort()
  }

  private paint(dt: number): void {
    const { stroke, sculptor, target } = this
    if (!stroke || !sculptor) return
    if (target) {
      const brush = { ...stroke.settings, tool: stroke.tool }
      const region = sculptor.paint(brush, stroke.last ?? target, target, dt)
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

  private finishEdit(region: Region | undefined): void {
    if (!region) return
    this.notify.onChange(region)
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
    if (event.button !== 0 || !this.settings || this.isEditing) return
    this.trackPointer(event)
    const start = this.pick()
    if (!start || !this.sculptor) return
    event.preventDefault()
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    this.element.setPointerCapture(event.pointerId)
    this.target = start
    const { pointerId } = event
    const settings = { ...this.settings }
    const { tool, radius } = settings
    if (tool === 'ramp') {
      this.ramp = { pointerId, radius, from: start, to: start }
    } else {
      this.sculptor.beginStroke(start)
      this.stroke = { pointerId, settings, tool, painted: false }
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
      this.finishEdit(this.sculptor?.ramp(from, to, radius))
      return
    }
    if (this.stroke?.pointerId !== event.pointerId) return
    // A quick click can begin and end between two frames.
    if (!this.stroke.painted) this.paint(1 / 60)
    this.stroke = undefined
    this.sculptor?.endStroke()
    this.notify.onEdit()
  }
}
