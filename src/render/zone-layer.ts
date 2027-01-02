import * as THREE from 'three'
import { cornersOf, type ZoneStore } from '../world/zones.ts'
import { teamColor } from './team-colors.ts'

/** Most pixels along a side. Up to this size, maps have one for each meter. */
const MAX_SIZE = 2048
const FILL_OPACITY = 0.25
const BORDER_OPACITY = 0.9
/** In meters. */
const BORDER_WIDTH = 2
/** Least time between drawings, each of which is sent to the graphics card as a whole. */
const REDRAW_MS = 100

/** Paints zones on the ground in the colors of their teams. */
export class ZoneLayer {
  readonly uniforms = {
    zonesVisible: { value: false },
    zoneColors: { value: null as THREE.CanvasTexture | null },
    /** East and south, in meters. */
    zoneMapSize: { value: new THREE.Vector2(1, 1) },
  }
  private zones: ZoneStore | undefined
  private drawn: number | undefined
  private lastDrawing = 0

  setMap({ width, depth }: { width: number; depth: number }, zones: ZoneStore): void {
    this.dispose()
    this.zones = zones
    this.drawn = undefined
    this.lastDrawing = 0
    this.uniforms.zonesVisible.value = false
    this.uniforms.zoneMapSize.value.set(width, depth)
  }

  /** Call every frame, with whether to show zones. */
  update(isShown: boolean): void {
    const { zones, uniforms } = this
    uniforms.zonesVisible.value = isShown && zones !== undefined && zones.count > 0
    if (!zones || !isShown || this.drawn === zones.revision) return
    const now = performance.now()
    if (now - this.lastDrawing < REDRAW_MS) return
    this.lastDrawing = now
    this.drawn = zones.revision
    if (zones.count > 0) this.draw(zones)
  }

  dispose(): void {
    this.uniforms.zoneColors.value?.dispose()
    this.uniforms.zoneColors.value = null
  }

  private draw(zones: ZoneStore): void {
    const { zoneColors, zoneMapSize: { value: size } } = this.uniforms
    // Only made once there are zones, as most of it would be wasted without.
    zoneColors.value ??= createTexture(size)
    const canvas = zoneColors.value.image as HTMLCanvasElement
    const context = canvas.getContext('2d')!
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.scale(canvas.width / size.x, canvas.height / size.y)
    context.lineWidth = BORDER_WIDTH
    context.lineJoin = 'round'
    for (const [, zone] of zones.entries()) {
      const outline = new Path2D()
      for (const { x, z } of cornersOf(zone)) outline.lineTo(x, z)
      outline.closePath()
      context.fillStyle = context.strokeStyle = teamColor(zone.team).getStyle()
      context.globalAlpha = FILL_OPACITY
      context.fill(outline, 'evenodd')
      context.globalAlpha = BORDER_OPACITY
      context.stroke(outline)
    }
    zoneColors.value.needsUpdate = true
  }
}

function createTexture({ x, y }: THREE.Vector2): THREE.CanvasTexture {
  const scale = Math.min(MAX_SIZE / Math.max(x, y), 1)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(x * scale)
  canvas.height = Math.round(y * scale)
  const texture = new THREE.CanvasTexture(canvas)
  texture.flipY = false
  // Or colors would fade to black where they are blended with empty pixels.
  texture.premultiplyAlpha = true
  texture.anisotropy = 4
  return texture
}

/** Declares the uniforms, and a function that paints over a color at a position. */
export const ZONE_LAYER_GLSL = /* glsl */ `
  uniform bool zonesVisible;
  uniform sampler2D zoneColors;
  uniform vec2 zoneMapSize;

  vec3 applyZones(vec3 color, vec2 position) {
    // Not inside a condition, which would leave the detail level undefined.
    vec4 zone = texture2D(zoneColors, position / zoneMapSize);
    if (!zonesVisible || zone.a < 0.004) return color;
    vec3 paint = pow(zone.rgb / zone.a, vec3(2.2));
    return mix(color, paint, zone.a);
  }
`
