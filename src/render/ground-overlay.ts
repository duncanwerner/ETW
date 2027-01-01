import * as THREE from 'three'
import type { OverlaySettings } from '../settings.ts'
import { CELL_SIZE, SLOPE_STEP, type GroundGrid } from '../world/ground-grid.ts'
import { HEIGHT_STEP, MIN_HEIGHT, SEA_LEVEL, type Region } from '../world/heightmap.ts'
import { createGridTexture, updateGridTexture } from './grid-texture.ts'

/** Colors the ground by comparing each grid cell with adjustable limits. */
export class GroundOverlay {
  readonly uniforms = {
    overlayVisible: { value: false },
    /** In degrees. */
    overlayMaxSlope: { value: 0 },
    /** In meters. */
    overlayMaxDepth: { value: 0 },
    cellSlopes: { value: null as THREE.DataTexture | null },
    cellLowest: { value: null as THREE.DataTexture | null },
  }

  configure({ visible, maxSlope, maxDepth }: OverlaySettings): void {
    this.uniforms.overlayVisible.value = visible
    this.uniforms.overlayMaxSlope.value = maxSlope
    this.uniforms.overlayMaxDepth.value = maxDepth
  }

  setGrid(grid: GroundGrid): void {
    this.dispose()
    const { cellsX, cellsZ } = grid
    this.uniforms.cellSlopes.value = createGridTexture(grid.slopes, cellsX, cellsZ)
    this.uniforms.cellLowest.value = createGridTexture(grid.lowest, cellsX, cellsZ)
  }

  /** Uploads cells that changed. */
  update(cells: Region): void {
    const { cellSlopes, cellLowest } = this.uniforms
    if (cellSlopes.value) updateGridTexture(cellSlopes.value, cells)
    if (cellLowest.value) updateGridTexture(cellLowest.value, cells)
  }

  dispose(): void {
    this.uniforms.cellSlopes.value?.dispose()
    this.uniforms.cellLowest.value?.dispose()
  }
}

/** Declares the uniforms, and a function that tints a color at a position. */
export const GROUND_OVERLAY_GLSL = /* glsl */ `
  uniform bool overlayVisible;
  uniform float overlayMaxSlope;
  uniform float overlayMaxDepth;
  uniform highp usampler2D cellSlopes;
  uniform highp usampler2D cellLowest;

  vec3 applyGroundOverlay(vec3 color, vec2 position) {
    vec2 inCells = position / ${CELL_SIZE.toFixed(1)};
    vec2 cellsPerPixel = max(fwidth(inCells), 1e-5);
    if (!overlayVisible) return color;

    ivec2 cell = clamp(ivec2(floor(inCells)), ivec2(0), textureSize(cellSlopes, 0) - 1);
    float slope = float(texelFetch(cellSlopes, cell, 0).r) * ${SLOPE_STEP.toFixed(4)};
    float lowest = float(texelFetch(cellLowest, cell, 0).r) * ${HEIGHT_STEP.toFixed(8)} + ${MIN_HEIGHT.toFixed(1)};

    vec3 tint = vec3(0.16, 0.75, 0.28);
    if (${SEA_LEVEL.toFixed(1)} - lowest > overlayMaxDepth) tint = vec3(0.32, 0.12, 0.80);
    else if (slope > overlayMaxSlope) tint = vec3(0.85, 0.10, 0.04);

    // Cell borders, once cells are large enough on screen to tell apart.
    vec2 toBorder = (0.5 - abs(fract(inCells) - 0.5)) / cellsPerPixel;
    float border = 1.0 - smoothstep(0.3, 1.0, min(toBorder.x, toBorder.y));
    border *= 1.0 - smoothstep(0.06, 0.15, max(cellsPerPixel.x, cellsPerPixel.y));
    return mix(color, tint * (1.0 - 0.5 * border), 0.6);
  }
`
