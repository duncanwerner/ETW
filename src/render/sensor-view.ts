import * as THREE from 'three'
import { observerFor, sensorCoverage } from '../game/sight.ts'
import type { SightGrid } from '../game/sight-grid.ts'
import { cellsAround } from '../world/cells.ts'
import { CELL_SIZE } from '../world/ground-grid.ts'
import { unionRegions, type Region } from '../world/heightmap.ts'
import type { SensorKind } from '../world/sensors.ts'
import { createGridTexture, updateGridTexture } from './grid-texture.ts'

/** Tints of the ground that each kind sees. Also used for the legend. */
export const SENSOR_COLORS: Record<SensorKind, string> = { vision: '#ffd24a', lidar: '#38c8ff' }

/** Stored for each cell, added together. */
const COVERED = 1
const SEEN_BY: Record<SensorKind, number> = { vision: 2, lidar: 4 }

/** Least time between calculations, which are slow. */
const REFRESH_MS = 50

/** Shows on the ground what each sensor of one unit sees at the moment, exactly and by what is really there. */
export class SensorView {
  readonly uniforms = {
    sensorViewVisible: { value: false },
    cellSensed: { value: null as THREE.DataTexture | null },
  }
  private grid: SightGrid | undefined
  private cells = new Uint8Array()
  /** The cells that were filled in last. */
  private filled: Region | undefined
  /** What the last calculation was for. */
  private shown = ''
  private lastRefresh = 0

  setMap(grid: SightGrid): void {
    this.dispose()
    this.grid = grid
    this.cells = new Uint8Array(grid.cellsX * grid.cellsZ)
    this.uniforms.cellSensed.value = createGridTexture(this.cells, grid.cellsX, grid.cellsZ)
    this.filled = undefined
    this.shown = ''
  }

  /**
   * Call every frame with the id of the unit to show, if any, the time in seconds
   * for sensors that turn, and the revision of the light map.
   */
  update(id: number | undefined, time: number, lightRevision: number): void {
    const { grid, uniforms } = this
    const unit = id === undefined ? undefined : grid?.units.get(id)
    uniforms.sensorViewVisible.value = unit !== undefined
    if (!grid || !unit || id === undefined) return
    const observer = observerFor(grid, id, unit, time, time)
    const directions = observer.beams.map((beam) => beam.direction)
    const shown = [id, unit.x, unit.z, ...directions, grid.light.toFixed(2), lightRevision, grid.revision].join()
    const now = performance.now()
    if (shown === this.shown || (this.shown !== '' && now - this.lastRefresh < REFRESH_MS)) return
    this.shown = shown
    this.lastRefresh = now

    const { cells } = this
    cells.fill(0)
    for (const beam of observer.beams) {
      sensorCoverage(grid, observer, beam, (cell, isSeen) => {
        cells[cell] |= isSeen ? COVERED | SEEN_BY[beam.sensor.kind] : COVERED
      })
    }
    const range = Math.max(0, ...observer.beams.map(({ sensor }) => sensor.range))
    const region = cellsAround(grid, unit.x, unit.z, range + CELL_SIZE)
    updateGridTexture(uniforms.cellSensed.value!, this.filled ? unionRegions(this.filled, region) : region)
    this.filled = region
  }

  dispose(): void {
    this.uniforms.cellSensed.value?.dispose()
  }
}

const glslColor = (kind: SensorKind) => {
  const { r, g, b } = new THREE.Color(SENSOR_COLORS[kind])
  return `vec3(${[r, g, b].map((value) => value.toFixed(4)).join(', ')})`
}

/** Declares the uniforms, and a function that tints a color at a position. */
export const SENSOR_VIEW_GLSL = /* glsl */ `
  uniform bool sensorViewVisible;
  uniform highp usampler2D cellSensed;

  vec3 applySensorView(vec3 color, vec2 position) {
    if (!sensorViewVisible) return color;
    ivec2 cell = clamp(ivec2(floor(position / ${CELL_SIZE.toFixed(1)})), ivec2(0), textureSize(cellSensed, 0) - 1);
    uint sensed = texelFetch(cellSensed, cell, 0).r;
    if (sensed == 0u) return color;
    bool byVision = (sensed & ${SEEN_BY.vision}u) != 0u;
    bool byLidar = (sensed & ${SEEN_BY.lidar}u) != 0u;
    // In the cone of a sensor, but hidden from it.
    if (!byVision && !byLidar) return color * 0.4;
    // Where both see, they alternate in stripes.
    bool stripe = fract((position.x + position.y) / 4.0) < 0.5;
    vec3 tint = byVision && (!byLidar || stripe) ? ${glslColor('vision')} : ${glslColor('lidar')};
    return mix(color, tint, 0.3);
  }
`
