import * as THREE from 'three'
import type { Beacon, BeaconStore } from '../world/beacons.ts'
import type { Entity, EntityStore } from '../world/entities.ts'
import type { Unit, UnitStore } from '../world/units.ts'
import { cornersOf, type Zone, type ZoneStore } from '../world/zones.ts'

/** Pointer movement in pixels that makes a click a drag. */
const DRAG_DISTANCE = 5

export type SelectedEntity = Entity & { kind: 'entity'; id: number }
export type SelectedUnit = Unit & { kind: 'unit'; id: number }
export type SelectedBeacon = Beacon & { kind: 'beacon'; id: number }
/** Either all of a zone, or the corner with this index. */
export type SelectedZone = Zone & { kind: 'zone'; id: number; corner?: number }
export type Selected = SelectedEntity | SelectedUnit | SelectedBeacon | SelectedZone
/** Says which one is selected. Ids of different kinds are unrelated. */
export type SelectedId = Pick<Selected, 'kind' | 'id'> & { corner?: number }

/** Where the things are that can be selected. */
interface SelectableMap {
  entities: EntityStore
  units: UnitStore
  beacons: BeaconStore
  zones: ZoneStore
}

export interface SelectionEvents {
  /** Returns the entity, unit or beacon that a ray from the camera hits first, or else the zone. */
  pick: (raycaster: THREE.Raycaster) => SelectedId | undefined
  /** Returns where a ray from the camera hits the ground. */
  findGround: (raycaster: THREE.Raycaster) => { x: number; z: number } | undefined
  /** What is selected is dragged to a position on the ground. */
  onMove: (which: SelectedId, to: { x: number; z: number }) => void
  onMoveEnd: () => void
  /** Another one was selected or none, or the selected one changed. */
  onChange: (selected: Selected | undefined) => void
}

/**
 * The entity, unit, beacon or zone that was clicked with the select tool. It stays selected with
 * other tools. Dragging it moves it, and dragging from anywhere else the camera.
 */
export class Selection {
  /** Whether clicks select. */
  enabled = false
  private readonly element: HTMLElement
  private readonly camera: THREE.Camera
  private readonly notify: SelectionEvents
  private readonly events = new AbortController()
  private map: SelectableMap | undefined
  private selected: Selected | undefined
  /** What was selected in another map, until something else is. It may have moved in this one. */
  private earlier: { map: SelectableMap; which: SelectedId } | undefined
  /** The revision of the map's things that the selected one was read at. */
  private revision = 0
  private pressed:
    | {
        pointerId: number
        x: number
        y: number
        /** Set if the press was on what is selected. */
        grabbed?: { which: SelectedId; offsetX: number; offsetZ: number; isMoving: boolean }
      }
    | undefined

  constructor(element: HTMLElement, camera: THREE.Camera, notify: SelectionEvents) {
    this.element = element
    this.camera = camera
    this.notify = notify
    const { signal } = this.events
    // Capturing, to come before the camera and keep it from moving too.
    element.addEventListener('pointerdown', this.onPointerDown, { signal, capture: true })
    element.addEventListener('pointermove', this.onPointerMove, { signal })
    element.addEventListener('pointerup', this.onPointerUp, { signal })
    element.addEventListener('pointercancel', this.release, { signal })
  }

  get current(): Selected | undefined {
    return this.selected
  }

  /** Selects the same one in another copy of the map, if it is there. */
  setMap(map: SelectableMap): void {
    const { selected, earlier } = this
    const left = this.map
    this.map = map
    this.pressed = undefined
    const id = selected && findMatch(map, selected)
    const match = selected && id !== undefined ? { ...idOf(selected), id } : undefined
    this.show(earlier?.map === map ? earlier.which : match)
    this.earlier = left && selected && match ? { map: left, which: idOf(selected) } : undefined
  }

  select(which: SelectedId | undefined): void {
    this.earlier = undefined
    this.show(which)
  }

  private show(which: SelectedId | undefined): void {
    const selected = which && this.read(which)
    if (!selected && !this.selected) return
    this.selected = selected
    this.revision = this.mapRevision
    this.notify.onChange(this.selected)
  }

  /** Call every frame, to notice changes to what is selected. */
  update(): void {
    if (this.selected && this.mapRevision !== this.revision) this.show(this.selected)
  }

  private get mapRevision(): number {
    if (!this.map) return 0
    const { entities, units, beacons, zones } = this.map
    return entities.revision + units.revision + beacons.revision + zones.revision
  }

  private read({ kind, id, corner }: SelectedId): Selected | undefined {
    if (kind === 'unit') {
      const unit = this.map?.units.get(id)
      return unit && { ...unit, kind, id }
    }
    if (kind === 'beacon') {
      const beacon = this.map?.beacons.get(id)
      return beacon && { ...beacon, kind, id }
    }
    if (kind === 'zone') {
      const zone = this.map?.zones.get(id)
      // There may be fewer corners than before.
      return zone && { ...zone, kind, id, corner: corner !== undefined && corner < zone.corners.length ? corner : undefined }
    }
    const entity = this.map?.entities.get(id)
    return entity && { ...entity, kind, id }
  }

  dispose(): void {
    this.events.abort()
  }

  private onPointerDown = (event: PointerEvent): void => {
    // Dragging with Alt rotates the camera instead.
    if (!this.enabled || event.button !== 0 || event.altKey || event.shiftKey) return
    this.pressed = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
    const { selected } = this
    if (!selected) return
    const raycaster = this.rayAt(event)
    const hit = this.notify.pick(raycaster)
    const ground = this.notify.findGround(raycaster)
    if (!ground || hit?.kind !== selected.kind || hit.id !== selected.id) return
    event.stopImmediatePropagation()
    event.preventDefault()
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    this.element.setPointerCapture(event.pointerId)
    // Of a selected zone, any corner can be dragged at once.
    if (hit.corner !== idOf(selected).corner) this.select(hit)
    const at = positionOf(this.selected ?? selected)
    // Kept while dragging, so that it doesn't jump to the pointer.
    this.pressed.grabbed = {
      which: hit,
      offsetX: at.x - ground.x,
      offsetZ: at.z - ground.z,
      isMoving: false,
    }
  }

  private onPointerMove = (event: PointerEvent): void => {
    const { pressed } = this
    const grabbed = pressed?.grabbed
    if (!grabbed || pressed?.pointerId !== event.pointerId) return
    grabbed.isMoving ||= Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > DRAG_DISTANCE
    const ground = grabbed.isMoving && this.notify.findGround(this.rayAt(event))
    if (ground) this.notify.onMove(grabbed.which, { x: ground.x + grabbed.offsetX, z: ground.z + grabbed.offsetZ })
  }

  private release = (): void => {
    const wasMoving = this.pressed?.grabbed?.isMoving
    this.pressed = undefined
    if (wasMoving) this.notify.onMoveEnd()
  }

  private onPointerUp = (event: PointerEvent): void => {
    const { pressed } = this
    if (pressed?.pointerId !== event.pointerId) return
    this.release()
    if (!this.enabled || pressed.grabbed?.isMoving) return
    if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > DRAG_DISTANCE) return
    this.select(this.notify.pick(this.rayAt(event)))
  }

  private rayAt(event: PointerEvent): THREE.Raycaster {
    const rect = this.element.getBoundingClientRect()
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2,
    )
    const raycaster = new THREE.Raycaster()
    raycaster.setFromCamera(pointer, this.camera)
    return raycaster
  }
}

function idOf(selected: Selected): SelectedId {
  const { kind, id } = selected
  return kind === 'zone' ? { kind, id, corner: selected.corner } : { kind, id }
}

/** Where something is, or the corner of a zone if only that is selected. In meters. */
export function positionOf(selected: Selected): { x: number; z: number } {
  const isCorner = selected.kind === 'zone' && selected.corner !== undefined
  return isCorner ? cornersOf(selected)[selected.corner!] : selected
}

function findMatch(map: SelectableMap, selected: Selected): number | undefined {
  switch (selected.kind) {
    case 'unit': return map.units.findMatch(selected)
    case 'entity': return map.entities.findMatch(selected)
    case 'beacon': return map.beacons.findMatch(selected)
    case 'zone': return map.zones.findMatch(selected)
  }
}
