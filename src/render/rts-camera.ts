import * as THREE from 'three'
import type { CameraState } from '../settings.ts'
import { SEA_LEVEL, type Heightmap } from '../world/heightmap.ts'

const FOV = 50
const MIN_DISTANCE = 15
const START_DISTANCE = 250
// More than half the field of view, so the horizon never enters the frame and
// every point on screen maps to a point on the ground.
const MIN_PITCH = THREE.MathUtils.degToRad(30)
const MAX_PITCH = THREE.MathUtils.degToRad(89)
const GROUND_CLEARANCE = 3
/** How much the distance changes for each pixel, as a power of e. */
const WHEEL_ZOOM = 0.0015
const DRAG_ZOOM = 0.006
/** Browsers report pinching in much smaller steps than scrolling. */
const PINCH_ZOOM = 0.01
/** In pixels. A wheel with Ctrl looks like pinching, but has large steps. */
const MAX_PINCH_STEP = 25
/** How fast the camera catches up with what it follows, each second as a power of e. */
const CATCH_UP = 5
const TURN_ALONG = 3
/** Dragging less than this many pixels is a click, and doesn't end following. */
const CLICK_REACH = 4

const KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'KeyF',
  'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
])

/** In pixels, as in mouse events. */
type CursorPosition = Pick<MouseEvent, 'clientX' | 'clientY'>

/**
 * Orbits a target point on the ground.
 * Left or middle drag and WASD/arrows pan, and the wheel zooms toward the cursor.
 * Right drag rotates and tilts, as does left drag with Alt (Option on a Mac) for
 * trackpads. Q/E rotate and R/F tilt. Left drag with Shift zooms, as does
 * pinching a trackpad.
 */
export class RtsCamera {
  readonly camera = new THREE.PerspectiveCamera(FOV)
  /** Turn off to leave the left button to an editing tool. */
  leftButtonPans = true
  /** Turn off to hold the camera steady while the ground beneath it changes. */
  followsGround = true
  private readonly element: HTMLElement
  private readonly events = new AbortController()
  private readonly target = new THREE.Vector3()
  private distance = START_DISTANCE
  private yaw = 0
  private pitch = THREE.MathUtils.degToRad(50)
  private heightmap: Heightmap | undefined
  private readonly keys = new Set<string>()
  private drag: {
    pointerId: number
    mode: 'pan' | 'rotate' | 'zoom'
    /** The place on the ground where it started, and the same on the screen. */
    anchor: THREE.Vector3
    start: CursorPosition
  } | undefined
  /** The distance when a pinch started, in Safari. */
  private pinchStart: number | undefined
  private readonly raycaster = new THREE.Raycaster()
  private following: {
    /** From what it follows to the target. Shrinks to nothing. Undefined until the first frame. */
    gap: { x: number; z: number } | undefined
    /** How far the user turned the camera away from the heading. */
    turned: number
  } | undefined

  constructor(element: HTMLElement) {
    this.element = element
    const { signal } = this.events
    element.addEventListener('pointerdown', this.onPointerDown, { signal })
    element.addEventListener('pointermove', this.onPointerMove, { signal })
    element.addEventListener('pointerup', this.onPointerEnd, { signal })
    element.addEventListener('pointercancel', this.onPointerEnd, { signal })
    element.addEventListener('wheel', this.onWheel, { signal, passive: false })
    // Only Safari has these. Others report pinching as a wheel with Ctrl.
    element.addEventListener('gesturestart', this.onGesture, { signal })
    element.addEventListener('gesturechange', this.onGesture, { signal })
    element.addEventListener('contextmenu', (e) => e.preventDefault(), { signal })
    window.addEventListener('keydown', this.onKeyDown, { signal })
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), { signal })
    window.addEventListener('blur', () => this.keys.clear(), { signal })
  }

  get state(): CameraState {
    const { target, distance, yaw, pitch } = this
    return { x: target.x, z: target.z, distance, yaw, pitch }
  }

  /** Ends when the user moves the camera. */
  get isFollowing(): boolean {
    return this.following !== undefined
  }

  /** Glides to whatever follow() gets from now on. */
  startFollowing(): void {
    this.following = { gap: undefined, turned: 0 }
  }

  stopFollowing(): void {
    this.following = undefined
  }

  /**
   * Stays with something that moves, and behind it. Call every frame after it
   * moved. While the user holds it the camera stays, or it would run away.
   */
  follow(at: { x: number; z: number; heading: number }, dt: number, isHeld: boolean): void {
    const { following, target } = this
    if (!following) return
    const gap = following.gap && !isHeld ? following.gap : { x: target.x - at.x, z: target.z - at.z }
    following.gap = gap
    if (isHeld) return
    const left = Math.exp(-CATCH_UP * dt)
    gap.x *= left
    gap.z *= left
    target.x = at.x + gap.x
    target.z = at.z + gap.z
    // The camera looks north at 0 like a heading does, but turns the other way.
    const turn = following.turned - at.heading - this.yaw
    this.yaw += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-TURN_ALONG * dt))
    this.apply()
  }

  /** Switches to a new map, at the given position or else its center. */
  setMap(heightmap: Heightmap, state?: CameraState): void {
    this.heightmap = heightmap
    if (this.following) this.following.gap = undefined
    this.target.x = THREE.MathUtils.clamp(state?.x ?? heightmap.width / 2, 0, heightmap.width)
    this.target.z = THREE.MathUtils.clamp(state?.z ?? heightmap.depth / 2, 0, heightmap.depth)
    this.target.y = surfaceAt(heightmap, this.target.x, this.target.z)
    const distance = state?.distance ?? START_DISTANCE
    this.distance = THREE.MathUtils.clamp(distance, MIN_DISTANCE, this.maxDistance())
    if (state) {
      this.yaw = state.yaw
      this.pitch = THREE.MathUtils.clamp(state.pitch, MIN_PITCH, MAX_PITCH)
    }
    this.apply()
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect
    this.distance = Math.min(this.distance, this.maxDistance())
    this.clampTarget()
    this.apply()
  }

  update(dt: number): void {
    if (!this.heightmap) return
    const pressed = (...codes: string[]) => (codes.some((code) => this.keys.has(code)) ? 1 : 0)
    const right = pressed('KeyD', 'ArrowRight') - pressed('KeyA', 'ArrowLeft')
    const back = pressed('KeyS', 'ArrowDown') - pressed('KeyW', 'ArrowUp')
    if (right || back) {
      this.stopFollowing()
      const step = (this.distance * dt) / Math.hypot(right, back)
      const sin = Math.sin(this.yaw)
      const cos = Math.cos(this.yaw)
      this.target.x += (right * cos + back * sin) * step
      this.target.z += (back * cos - right * sin) * step
      this.clampTarget()
    }
    this.turn((pressed('KeyQ') - pressed('KeyE')) * dt * 1.5)
    const pitch = this.pitch + (pressed('KeyR') - pressed('KeyF')) * dt
    this.pitch = THREE.MathUtils.clamp(pitch, MIN_PITCH, MAX_PITCH)

    if (this.followsGround) {
      // Gradually, so that panning over hills doesn't jolt.
      const surface = surfaceAt(this.heightmap, this.target.x, this.target.z)
      this.target.y += (surface - this.target.y) * (1 - Math.exp(-6 * dt))
    }
    this.apply()
  }

  dispose(): void {
    this.events.abort()
  }

  /** Far enough out to fit the whole map at any rotation. */
  private maxDistance(): number {
    if (!this.heightmap) return START_DISTANCE
    const radius = Math.hypot(this.heightmap.width, this.heightmap.depth) / 2
    const halfFov = THREE.MathUtils.degToRad(FOV / 2)
    const tan = Math.tan(halfFov) * Math.min(1, this.camera.aspect)
    return radius / Math.sin(Math.atan(tan))
  }

  /**
   * Keeps the target on the map. Over the outer half of the zoom range it is
   * also drawn toward the center, so the whole map is framed when zoomed out.
   */
  private clampTarget(): void {
    if (!this.heightmap) return
    const freedom = Math.min(1, 2 * (1 - this.distance / this.maxDistance()))
    const x = this.heightmap.width / 2
    const z = this.heightmap.depth / 2
    this.target.x = THREE.MathUtils.clamp(this.target.x, x - x * freedom, x + x * freedom)
    this.target.z = THREE.MathUtils.clamp(this.target.z, z - z * freedom, z + z * freedom)
  }

  /** Positions the camera from the current target, distance and angles. */
  private apply(): void {
    const { camera, target, distance, heightmap } = this
    const horizontal = Math.cos(this.pitch) * distance
    camera.position.set(
      target.x + Math.sin(this.yaw) * horizontal,
      target.y + Math.sin(this.pitch) * distance,
      target.z + Math.cos(this.yaw) * horizontal,
    )
    if (heightmap) {
      const floor = surfaceAt(heightmap, camera.position.x, camera.position.z) + GROUND_CLEARANCE
      camera.position.y = Math.max(camera.position.y, floor)
      camera.near = distance * 0.02
      camera.far = distance + 2 * Math.hypot(heightmap.width, heightmap.depth)
    }
    camera.lookAt(target)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
  }

  /** Where the cursor points on a horizontal plane at the given height. */
  private pointOnPlane(event: CursorPosition, y: number): THREE.Vector3 | null {
    const rect = this.element.getBoundingClientRect()
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2,
    )
    this.raycaster.setFromCamera(ndc, this.camera)
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y)
    return this.raycaster.ray.intersectPlane(plane, new THREE.Vector3())
  }

  /** Shifts the target so the cursor points at `anchor` again. */
  private moveUnderCursor(event: CursorPosition, anchor: THREE.Vector3): void {
    const point = this.pointOnPlane(event, anchor.y)
    if (!point) return
    this.target.x += anchor.x - point.x
    this.target.z += anchor.z - point.z
    this.clampTarget()
    this.apply()
  }

  private onPointerDown = (event: PointerEvent): void => {
    const rotates = event.button === 2 || (event.button === 0 && event.altKey)
    const zooms = event.button === 0 && event.shiftKey && !rotates
    if (this.drag || (event.button === 0 && !rotates && !zooms && !this.leftButtonPans)) return
    const anchor = this.pointOnPlane(event, this.target.y)
    if (!anchor) return
    event.preventDefault() // Stops middle-click autoscroll.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    this.drag = {
      pointerId: event.pointerId,
      mode: rotates ? 'rotate' : zooms ? 'zoom' : 'pan',
      anchor,
      start: { clientX: event.clientX, clientY: event.clientY },
    }
    this.element.setPointerCapture(event.pointerId)
  }

  private onPointerMove = (event: PointerEvent): void => {
    if (this.drag?.pointerId !== event.pointerId) return
    if (this.drag.mode === 'pan') {
      if (this.following) {
        const { start } = this.drag
        if (Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < CLICK_REACH) return
        this.stopFollowing()
        // The ground moved under the cursor since.
        this.drag.anchor = this.pointOnPlane(event, this.target.y) ?? this.drag.anchor
      }
      this.moveUnderCursor(event, this.drag.anchor)
    } else if (this.drag.mode === 'zoom') {
      this.zoomTo(this.distance * Math.exp(event.movementY * DRAG_ZOOM), this.drag.start, this.drag.anchor)
    } else {
      this.turn(-event.movementX * 0.005)
      this.pitch = THREE.MathUtils.clamp(this.pitch + event.movementY * 0.005, MIN_PITCH, MAX_PITCH)
      this.apply()
    }
  }

  private onPointerEnd = (event: PointerEvent): void => {
    if (this.drag?.pointerId === event.pointerId) this.drag = undefined
  }

  private onWheel = (event: WheelEvent): void => {
    event.preventDefault()
    // Some browsers report whole lines (about 33px) instead of pixels.
    const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 33 : event.deltaY
    const change = event.ctrlKey
      ? THREE.MathUtils.clamp(pixels, -MAX_PINCH_STEP, MAX_PINCH_STEP) * PINCH_ZOOM
      : pixels * WHEEL_ZOOM
    this.zoomTo(this.distance * Math.exp(change), event)
  }

  private onGesture = (event: Event): void => {
    event.preventDefault() // Or the whole page would zoom.
    const gesture = event as Event & CursorPosition & { scale: number }
    if (event.type === 'gesturestart' || this.pinchStart === undefined) this.pinchStart = this.distance
    this.zoomTo(this.pinchStart / gesture.scale, gesture)
  }

  private turn(angle: number): void {
    this.yaw += angle
    if (this.following) this.following.turned += angle
  }

  /** Changes the distance, and keeps a place on the ground under the cursor. */
  private zoomTo(distance: number, cursor: CursorPosition, anchor = this.pointOnPlane(cursor, this.target.y)): void {
    this.distance = THREE.MathUtils.clamp(distance, MIN_DISTANCE, this.maxDistance())
    this.apply()
    // What it follows stays in the middle instead.
    if (anchor && !this.following) this.moveUnderCursor(cursor, anchor)
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    // Arrow keys adjust a focused slider.
    if (event.target instanceof HTMLInputElement && event.code.startsWith('Arrow')) return
    if (!KEYS.has(event.code)) return
    event.preventDefault()
    this.keys.add(event.code)
  }
}

/** Height of whatever is visible from above: ground or sea. */
function surfaceAt(heightmap: Heightmap, x: number, z: number): number {
  return Math.max(heightmap.heightAt(x, z), SEA_LEVEL)
}
