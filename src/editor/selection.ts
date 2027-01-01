import * as THREE from 'three'
import type { Entity, EntityStore } from '../world/entities.ts'

/** Pointer movement in pixels that makes a click a drag. */
const DRAG_DISTANCE = 5

export type SelectedEntity = Entity & { id: number }

export interface SelectionEvents {
  /** Returns the id of the entity that a ray from the camera hits first. */
  pick: (raycaster: THREE.Raycaster) => number | undefined
  /** Another entity was selected or none, or the selected one changed. */
  onChange: (entity: SelectedEntity | undefined) => void
}

/** The entity that was clicked with the select tool. It stays selected with other tools. */
export class Selection {
  /** Whether clicks select. */
  enabled = false
  private readonly element: HTMLElement
  private readonly camera: THREE.Camera
  private readonly notify: SelectionEvents
  private readonly events = new AbortController()
  private entities: EntityStore | undefined
  private selected: SelectedEntity | undefined
  /** The revision of the entities that the selected one was read at. */
  private revision = 0
  private pressed: { pointerId: number; x: number; y: number } | undefined

  constructor(element: HTMLElement, camera: THREE.Camera, notify: SelectionEvents) {
    this.element = element
    this.camera = camera
    this.notify = notify
    const { signal } = this.events
    element.addEventListener('pointerdown', this.onPointerDown, { signal })
    element.addEventListener('pointerup', this.onPointerUp, { signal })
    element.addEventListener('pointercancel', () => (this.pressed = undefined), { signal })
  }

  get entity(): SelectedEntity | undefined {
    return this.selected
  }

  /** Selects the same entity in another copy of the map, if it is there. */
  setMap(entities: EntityStore): void {
    const { selected } = this
    this.entities = entities
    this.select(selected && entities.findMatch(selected))
  }

  select(id: number | undefined): void {
    const entity = id === undefined ? undefined : this.entities?.get(id)
    if (!entity && !this.selected) return
    this.selected = entity && { ...entity, id: id! }
    this.revision = this.entities?.revision ?? 0
    this.notify.onChange(this.selected)
  }

  /** Call every frame, to notice changes to the entity. */
  update(): void {
    if (this.selected && this.entities?.revision !== this.revision) this.select(this.selected.id)
  }

  dispose(): void {
    this.events.abort()
  }

  private onPointerDown = (event: PointerEvent): void => {
    // Dragging with Alt rotates the camera instead.
    if (!this.enabled || event.button !== 0 || event.altKey) return
    this.pressed = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
  }

  private onPointerUp = (event: PointerEvent): void => {
    const { pressed } = this
    if (pressed?.pointerId !== event.pointerId) return
    this.pressed = undefined
    if (!this.enabled) return
    if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > DRAG_DISTANCE) return
    const rect = this.element.getBoundingClientRect()
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2,
    )
    const raycaster = new THREE.Raycaster()
    raycaster.setFromCamera(pointer, this.camera)
    this.select(this.notify.pick(raycaster))
  }
}
