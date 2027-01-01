import * as THREE from 'three'
import type { Effect } from './effect.ts'

/** Lights cost time on every pixel, so only the most important effects get one. */
const MAX_LIGHTS = 4

/** Shares a few lights among all effects that give light. */
export class EffectLights {
  /** In order of importance. Always the same ones, since adding any recompiles shaders. */
  readonly lights = Array.from({ length: MAX_LIGHTS }, () => new THREE.PointLight())

  /** The weight multiplies an effect's brightness when deciding which ones get a light. */
  update(effects: readonly Effect[], weight: (effect: Effect) => number = () => 1): void {
    const chosen = effects
      .filter((effect) => effect.lightIntensity > 0)
      // Ignores the flicker, or lights would jump between fires that are alike.
      .map((effect) => ({ effect, importance: effect.steadyLightIntensity * weight(effect) }))
      .sort((a, b) => b.importance - a.importance)
    this.lights.forEach((light, i) => {
      const effect = chosen[i]?.effect
      light.intensity = effect?.lightIntensity ?? 0
      if (!effect) return
      const { color, height } = effect.type.light!
      light.color.setRGB(...color)
      light.position.set(effect.x, effect.y + height * effect.options.scale, effect.z)
    })
  }
}

/** The light that falls on smoke, for ParticleRenderer.setLight(). */
export function lightOnSmoke(direct: THREE.Light, ambient: THREE.Light): THREE.Color {
  // Smoke scatters light, so it has no dark side. Assume half of full sunlight.
  const light = ambient.color.clone().multiplyScalar(ambient.intensity)
  light.add(direct.color.clone().multiplyScalar(direct.intensity * 0.5))
  return light.multiplyScalar(1 / Math.PI)
}
