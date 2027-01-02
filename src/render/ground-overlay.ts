import * as THREE from 'three'
import type { SightGrid } from '../game/sight-grid.ts'
import type { OverlaySettings } from '../settings.ts'
import type { EntityStore } from '../world/entities.ts'
import type { UnitStore } from '../world/units.ts'
import { CELL_SIZE, SLOPE_STEP, type GroundGrid } from '../world/ground-grid.ts'
import { HEIGHT_STEP, MIN_HEIGHT, SEA_LEVEL, type Region } from '../world/heightmap.ts'
import { createGridTexture, updateGridTexture } from './grid-texture.ts'
import { LampLight } from './lamp-light.ts'
import { SENSOR_VIEW_GLSL, SensorView } from './sensor-view.ts'
import { ZONE_LAYER_GLSL, ZoneLayer } from './zone-layer.ts'

/**
 * Colors the ground by comparing each grid cell with adjustable limits, by what
 * the sensors of a unit see, by zones, and by the light of lamps.
 */
export class GroundOverlay {
  private map: { entities: EntityStore; units: UnitStore } | undefined
  /** For each cell, 1 if something in it stops units, otherwise 0. */
  private blocked = new Uint8Array()
  readonly sensorView = new SensorView()
  readonly lampLight = new LampLight()
  readonly zones = new ZoneLayer()
  readonly uniforms = {
    ...this.lampLight.uniforms,
    ...this.sensorView.uniforms,
    ...this.zones.uniforms,
    overlayVisible: { value: false },
    /** In degrees. */
    overlayMaxSlope: { value: 0 },
    /** In meters. */
    overlayMaxDepth: { value: 0 },
    cellSlopes: { value: null as THREE.DataTexture | null },
    cellLowest: { value: null as THREE.DataTexture | null },
    cellBlocked: { value: null as THREE.DataTexture | null },
  }

  configure({ visible, maxSlope, maxDepth }: OverlaySettings): void {
    this.uniforms.overlayVisible.value = visible
    this.uniforms.overlayMaxSlope.value = maxSlope
    this.uniforms.overlayMaxDepth.value = maxDepth
  }

  setMap(grid: GroundGrid, sight: SightGrid): void {
    this.dispose()
    this.sensorView.setMap(sight)
    this.lampLight.setMap(sight)
    const { entities, units } = sight
    const { cellsX, cellsZ } = grid
    this.uniforms.cellSlopes.value = createGridTexture(grid.slopes, cellsX, cellsZ)
    this.uniforms.cellLowest.value = createGridTexture(grid.lowest, cellsX, cellsZ)
    this.map = { entities, units }
    this.blocked = new Uint8Array(cellsX * cellsZ)
    this.measureBlocked({ x0: 0, z0: 0, x1: cellsX - 1, z1: cellsZ - 1 })
    this.uniforms.cellBlocked.value = createGridTexture(this.blocked, cellsX, cellsZ)
  }

  /** Uploads cells where the ground changed. */
  updateGround(cells: Region): void {
    const { cellSlopes, cellLowest } = this.uniforms
    if (cellSlopes.value) updateGridTexture(cellSlopes.value, cells)
    if (cellLowest.value) updateGridTexture(cellLowest.value, cells)
  }

  /** Uploads cells where entities or towers came or went. */
  updateBlocked(cells: Region): void {
    const { cellBlocked } = this.uniforms
    if (!cellBlocked.value) return
    this.measureBlocked(cells)
    updateGridTexture(cellBlocked.value, cells)
  }

  private measureBlocked({ x0, z0, x1, z1 }: Region): void {
    const { map, blocked } = this
    if (!map) return
    const { entities, units } = map
    for (let z = z0; z <= z1; z++) {
      for (let cell = z * entities.cellsX + x0; cell <= z * entities.cellsX + x1; cell++) {
        blocked[cell] = entities.isBlocked(cell) || units.isBlocked(cell) ? 1 : 0
      }
    }
  }

  dispose(): void {
    this.sensorView.dispose()
    this.zones.dispose()
    this.lampLight.dispose()
    this.uniforms.cellSlopes.value?.dispose()
    this.uniforms.cellLowest.value?.dispose()
    this.uniforms.cellBlocked.value?.dispose()
  }
}

/** Declares the uniforms, and a function that tints a color at a position. */
export const GROUND_OVERLAY_GLSL = /* glsl */ `
  uniform bool overlayVisible;
  uniform float overlayMaxSlope;
  uniform float overlayMaxDepth;
  uniform highp usampler2D cellSlopes;
  uniform highp usampler2D cellLowest;
  uniform highp usampler2D cellBlocked;

  ${SENSOR_VIEW_GLSL}
  ${ZONE_LAYER_GLSL}

  vec3 applyGroundOverlay(vec3 color, vec2 position) {
    color = applyZones(color, position);
    color = applySensorView(color, position);
    vec2 inCells = position / ${CELL_SIZE.toFixed(1)};
    vec2 cellsPerPixel = max(fwidth(inCells), 1e-5);
    if (!overlayVisible) return color;

    ivec2 cell = clamp(ivec2(floor(inCells)), ivec2(0), textureSize(cellSlopes, 0) - 1);
    float slope = float(texelFetch(cellSlopes, cell, 0).r) * ${SLOPE_STEP.toFixed(4)};
    float lowest = float(texelFetch(cellLowest, cell, 0).r) * ${HEIGHT_STEP.toFixed(8)} + ${MIN_HEIGHT.toFixed(1)};

    vec3 tint = vec3(0.16, 0.75, 0.28);
    if (texelFetch(cellBlocked, cell, 0).r != 0u) tint = vec3(0.95, 0.55, 0.04);
    else if (${SEA_LEVEL.toFixed(1)} - lowest > overlayMaxDepth) tint = vec3(0.32, 0.12, 0.80);
    else if (slope > overlayMaxSlope) tint = vec3(0.85, 0.10, 0.04);

    // Cell borders, once cells are large enough on screen to tell apart.
    vec2 toBorder = (0.5 - abs(fract(inCells) - 0.5)) / cellsPerPixel;
    float border = 1.0 - smoothstep(0.3, 1.0, min(toBorder.x, toBorder.y));
    border *= 1.0 - smoothstep(0.06, 0.15, max(cellsPerPixel.x, cellsPerPixel.y));
    return mix(color, tint * (1.0 - 0.5 * border), 0.6);
  }
`
