import * as THREE from 'three'
import { SEA_LEVEL } from '../world/heightmap.ts'
import type { Daylight } from './daylight.ts'
import { groundTextures } from './ground-textures.ts'
import type { MapExtent } from './sun-shadow.ts'

/** Height of the clouds above the sea, in meters. Mountains can rise through them. */
const ALTITUDE = 180
/** Clouds appear as the camera rises this far above them, and shadows as the ground drops this far below. */
const CAMERA_CLEARANCE = 120
const SHADOW_CLEARANCE = 30
export const CLOUD_HEIGHT = SEA_LEVEL + ALTITUDE
/** How fast the two layers of noise drift to the east, in meters per second. */
const DRIFT = 7
const WISP_DRIFT = 10
/** Meters after which each layer repeats. Longer along the wind, to look drawn out. */
const SIZE = { x: 1900, z: 1100 }
const WISP_SIZE = { x: 1300, z: 430 }
/** The most that clouds hide, and the share of sunlight that their shadows take. */
const MAX_OPACITY = 0.6
const MAX_SHADE = 0.6
/** Clouds appear between these distances of the camera, as shares of the map's diagonal. */
const FADE_START = 0.3
const FADE_END = 0.8
/** How far lightning lights up the clouds around it, in meters. */
const FLASH_REACH = 170
/** The lowest sun that shadows are placed for, or they would race across the map. */
const LOWEST_SUN = 0.2

/**
 * Thin clouds that drift over the map, and their shadows on the ground and the
 * sea. The camera always looks down through them, so they fade away when it
 * comes closer. Their shadows stay. They are only for show: nothing in a game
 * depends on them.
 */
export class Clouds {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  enabled = true
  /** For materials that show the shadows. */
  readonly uniforms = {
    cloudNoise: { value: groundTextures().noise },
    /** How far each layer has drifted, as a share of its size. */
    cloudDrift: { value: new THREE.Vector2() },
    /** Horizontal distance toward the sun for each meter up. */
    cloudSunSlope: { value: new THREE.Vector2() },
    cloudShade: { value: 0 },
  }
  private readonly look = {
    color: { value: new THREE.Color() },
    opacity: { value: 0 },
    mapSize: { value: new THREE.Vector2() },
    /** Where lightning leaves the clouds, and how bright it is. */
    flash: { value: new THREE.Vector3() },
  }
  private readonly skyColor = new THREE.Color()

  constructor() {
    const geometry = new THREE.PlaneGeometry().rotateX(-Math.PI / 2).translate(0.5, 0, 0.5)
    const material = new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, ...this.look },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
    })
    this.mesh = new THREE.Mesh(geometry, material)
    // Above everything else that is transparent, such as smoke.
    this.mesh.renderOrder = 20
    this.mesh.visible = false
    this.mesh.position.y = CLOUD_HEIGHT
  }

  /** Call every frame, with the camera's distance from the ground it looks at. */
  update(dt: number, daylight: Daylight, camera: THREE.Camera, viewDistance: number, extent: MapExtent): void {
    const { cloudDrift, cloudSunSlope, cloudShade } = this.uniforms
    // Wrapped where the noise repeats, to stay precise.
    cloudDrift.value.x = (cloudDrift.value.x + (dt * DRIFT) / SIZE.x) % 1
    cloudDrift.value.y = (cloudDrift.value.y + (dt * WISP_DRIFT) / WISP_SIZE.x) % 1
    cloudShade.value = this.enabled ? MAX_SHADE : 0

    const { width, depth } = extent
    const { direction, direct, ambient } = daylight
    cloudSunSlope.value.set(direction.x, direction.z).divideScalar(Math.max(direction.y, LOWEST_SUN))

    const { smoothstep } = THREE.MathUtils
    const diagonal = Math.hypot(width, depth)
    const opacity = MAX_OPACITY
      * smoothstep(viewDistance, diagonal * FADE_START, diagonal * FADE_END)
      * smoothstep(camera.position.y - CLOUD_HEIGHT, 0, CAMERA_CLEARANCE)
    this.mesh.visible = this.enabled && opacity > 0
    this.mesh.scale.set(width, 1, depth)
    this.look.opacity.value = opacity
    this.look.mapSize.value.set(width, depth)
    // Lit like something white that faces the light.
    this.look.color.value
      .copy(direct.color).multiplyScalar(direct.intensity / Math.PI)
      .add(this.skyColor.copy(ambient.color).multiplyScalar(ambient.intensity / Math.PI))
  }

  /** Lights up the clouds around a place, with a brightness from 0 to 1. */
  setFlash(x: number, z: number, brightness: number): void {
    this.look.flash.value.set(x, z, brightness)
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}

const vec2 = ({ x, z }: { x: number; z: number }) => `vec2(${x.toFixed(1)}, ${z.toFixed(1)})`

/** How thick the clouds are at a horizontal position, from 0 to 1. */
const CLOUD_GLSL = /* glsl */ `
  uniform sampler2D cloudNoise;
  uniform vec2 cloudDrift;

  float cloudAt(vec2 position) {
    vec4 broad = texture2D(cloudNoise, position / ${vec2(SIZE)} - vec2(cloudDrift.x, 0.0));
    // Bends the wisps, which would all be parallel otherwise.
    vec2 bend = vec2(0.0, 0.22 * (broad.a - 0.5));
    float wisps = texture2D(cloudNoise, position / ${vec2(WISP_SIZE)} + bend - vec2(cloudDrift.y, 0.0)).r;
    return smoothstep(0.45, 1.05, broad.a + 0.9 * (wisps - 0.5));
  }
`

/** Declares the uniforms, and a function for the share of sunlight that reaches a place. */
export const CLOUD_SHADOW_GLSL = /* glsl */ `
  ${CLOUD_GLSL}
  uniform vec2 cloudSunSlope;
  uniform float cloudShade;

  float sunThroughClouds(vec3 position) {
    if (cloudShade <= 0.0) return 1.0;
    float below = ${CLOUD_HEIGHT.toFixed(1)} - position.y;
    float thickness = cloudAt(position.xz + cloudSunSlope * below);
    // Ground that rises above the clouds is in the sun.
    thickness *= smoothstep(0.0, ${SHADOW_CLEARANCE.toFixed(1)}, below);
    // Thin clouds count for more here, or their shadows would be too faint to notice.
    return 1.0 - cloudShade * smoothstep(0.0, 0.5, thickness);
  }
`

/**
 * Replaces the lighting of a standard material, so that clouds dim the sun but
 * not fires or the sky. Takes an expression for the position in the world.
 */
export function cloudedLights(position: string): string {
  const sunlight = 'getDirectionalLightInfo( directionalLight, directLight );'
  return /* glsl */ `
    float sunShare = sunThroughClouds(${position});
    ${THREE.ShaderChunk.lights_fragment_begin.replace(sunlight, `${sunlight} directLight.color *= sunShare;`)}`
}

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vPosition;

  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vPosition = world.xz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const FRAGMENT_SHADER = /* glsl */ `
  varying vec2 vPosition;
  uniform vec3 color;
  uniform float opacity;
  uniform vec2 mapSize;
  uniform vec3 flash;
  ${CLOUD_GLSL}

  void main() {
    // Thins out toward the edges of the map, where the clouds end.
    vec2 toEdge = min(vPosition, mapSize - vPosition) / (0.15 * min(mapSize.x, mapSize.y));
    float inside = smoothstep(0.0, 1.0, toEdge.x) * smoothstep(0.0, 1.0, toEdge.y);
    vec2 fromFlash = (vPosition - flash.xy) / ${FLASH_REACH.toFixed(1)};
    float lit = flash.z * exp(-dot(fromFlash, fromFlash));
    // Even where there are hardly any clouds, some haze lights up.
    float thickness = min(cloudAt(vPosition) + 0.3 * lit, 1.0);
    gl_FragColor = vec4(color + vec3(0.9, 1.1, 1.6) * lit, opacity * inside * thickness);
    #include <colorspace_fragment>
  }
`
