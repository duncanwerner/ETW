import * as THREE from 'three'
import type { LightMap } from '../game/light-map.ts'
import type { SightGrid } from '../game/sight-grid.ts'
import { CELL_SIZE } from '../world/ground-grid.ts'
import { createSmoothTexture, updateGridTexture } from './grid-texture.ts'

/** Color of lamps and of their light. */
export const LAMP_COLOR = 0xffe2a8

/** Shows on the ground the light of lamps. It fades as the sky gets brighter. */
export class LampLight {
  readonly uniforms = {
    lampLight: { value: null as THREE.DataTexture | null },
    lampStrength: { value: 0 },
  }

  setMap(grid: SightGrid): void {
    this.dispose()
    this.uniforms.lampLight.value = createSmoothTexture(grid.lit, grid.cellsX, grid.cellsZ)
  }

  /** Call every frame, with how bright the sky is from 0 to 1. */
  update(lights: LightMap, brightness: number): void {
    this.uniforms.lampStrength.value = 1 - brightness
    const texture = this.uniforms.lampLight.value
    for (const region of lights.takeChanges()) if (texture) updateGridTexture(texture, region)
  }

  dispose(): void {
    this.uniforms.lampLight.value?.dispose()
  }
}

const { r, g, b } = new THREE.Color(LAMP_COLOR)

/** Declares the uniforms, and a function for the light at a position. */
export const LAMP_LIGHT_GLSL = /* glsl */ `
  uniform sampler2D lampLight;
  uniform float lampStrength;

  vec3 lampLightAt(vec2 position) {
    if (lampStrength <= 0.0) return vec3(0.0);
    vec2 uv = position / vec2(textureSize(lampLight, 0)) / ${CELL_SIZE.toFixed(1)};
    float amount = textureLod(lampLight, uv, 0.0).r;
    return vec3(${[r, g, b].map((value) => value.toFixed(4)).join(', ')}) * amount * lampStrength;
  }
`
