import * as THREE from 'three'
import type { EntityModel } from '../render/entity-models.ts'
import {
  Burn,
  CHARRED,
  LEAVES_GONE,
  sampleSurface,
  SPREAD_SPEED,
  type BurnPoint,
} from './burn.ts'
import { Effect, type EffectOptions, type EffectType, type Emitter, type Wind } from './effect.ts'

/** Most flames belong in the leaves, if there are any. */
const LEAF_POINTS = 90
const WOOD_POINTS = 40
/** The height that the effect is made for. Others get larger or smaller flames. */
const USUAL_HEIGHT = 10

export interface BurnOptions extends EffectOptions {
  /** How fast it burns. 1 is the usual speed. */
  pace?: number
  /** Seconds until it catches fire. */
  delay?: number
}

/** Flame positions by model, since working them out takes a while. */
const pointsOf = new WeakMap<THREE.BufferGeometry, BurnPoint[]>()

/** A tree that burns down to a charred trunk, which stays. */
export class BurningTree {
  readonly object = new THREE.Group()
  readonly effect: Effect
  private readonly burn: Burn
  private readonly pace: number
  private readonly uniforms = {
    burnAge: { value: 0 },
    burnIgnition: { value: new THREE.Vector3() },
  }
  private readonly materials: THREE.Material[] = []
  private readonly geometries: THREE.BufferGeometry[] = []

  constructor(
    model: EntityModel,
    type: EffectType,
    position: { x: number; y: number; z: number },
    options: BurnOptions,
    random: () => number = Math.random,
  ) {
    const { geometry } = model
    let points = pointsOf.get(geometry)
    if (!points) pointsOf.set(geometry, (points = findPoints(model, random)))
    this.burn = new Burn(points, random)
    this.pace = options.pace ?? 1
    this.burn.age = -(options.delay ?? 0) * this.pace
    this.uniforms.burnIgnition.value.copy(this.burn.ignition)

    geometry.computeBoundingBox()
    const height = geometry.boundingBox!.max.y
    // Large trees have more flames, and only slightly larger ones.
    const scale = options.scale * Math.sqrt(height / USUAL_HEIGHT)
    const amount = (options.amount * height) / USUAL_HEIGHT
    this.effect = new Effect(type, position, { ...options, scale, amount }, random)
    this.effect.brightness = 0

    const { object } = this
    object.position.set(position.x, position.y, position.z)
    object.rotation.y = random() * 2 * Math.PI
    object.scale.setScalar(options.scale)
    object.updateMatrixWorld()
    const place = new THREE.Vector3()
    this.effect.place = ({ lingers }: Emitter) => {
      const point = points[Math.floor(random() * points.length)]
      if (!point || !this.burn.isBurning(point, lingers)) return undefined
      return place.set(point.x, point.y, point.z).applyMatrix4(object.matrixWorld)
    }
    for (const part of partsOf(model)) object.add(this.createMesh(geometry, part))
  }

  update(dt: number, wind: Wind): void {
    this.burn.age += dt * this.pace
    this.uniforms.burnAge.value = this.burn.age
    this.effect.brightness = this.burn.strength
    this.effect.update(dt, wind)
  }

  dispose(): void {
    for (const part of [...this.materials, ...this.geometries]) part.dispose()
  }

  private createMesh(geometry: THREE.BufferGeometry, part: Part): THREE.Mesh {
    // Shares the vertices, and draws only this part of them.
    const own = new THREE.BufferGeometry()
    for (const [name, attribute] of Object.entries(geometry.attributes)) own.setAttribute(name, attribute)
    own.setIndex(geometry.getIndex())
    own.setDrawRange(part.start, part.count)
    own.boundingSphere = geometry.boundingSphere
    this.geometries.push(own)

    const mesh = new THREE.Mesh(own, this.burnable(part.material.clone(), part, part.material))
    mesh.castShadow = mesh.receiveShadow = true
    if (part.isLeaves) mesh.customDepthMaterial = this.burnable(new THREE.MeshDepthMaterial(), part)
    // The fire's own light is inside the tree, which would block most of it.
    const unseen = new THREE.MeshDistanceMaterial()
    unseen.onBeforeCompile = (shader) => {
      // Puts all corners in one place, which leaves nothing to draw.
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\ngl_Position = vec4(2.0, 2.0, 2.0, 1.0);',
      )
    }
    unseen.customProgramCacheKey = () => 'unseen'
    this.materials.push(unseen)
    mesh.customDistanceMaterial = unseen
    return mesh
  }

  /** Makes a material char, or in the case of leaves, burn away. */
  private burnable<T extends THREE.Material>(material: T, { isLeaves }: Part, original?: THREE.Material): T {
    const isLit = original !== undefined
    material.onBeforeCompile = (shader, renderer) => {
      original?.onBeforeCompile(shader, renderer)
      Object.assign(shader.uniforms, this.uniforms)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vBurnPosition;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBurnPosition = position;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${BURN_FUNCTIONS}`)
        .replace(
          '#include <alphatest_fragment>',
          `#include <alphatest_fragment>
          ${isLeaves ? BURN_LEAVES : ''}
          ${isLit ? (isLeaves ? COLOR_LEAVES : COLOR_WOOD) : ''}`,
        )
    }
    material.customProgramCacheKey = () => `burn ${isLeaves} ${isLit}`
    this.materials.push(material)
    return material
  }
}

interface Part {
  start: number
  count: number
  material: THREE.Material
  isLeaves: boolean
}

function partsOf({ geometry, material }: EntityModel): Part[] {
  const describe = (start: number, count: number, material: THREE.Material) => ({
    start, count, material, isLeaves: /leaves/i.test(material.name),
  })
  if (Array.isArray(material)) {
    return geometry.groups.map(({ start, count, materialIndex = 0 }) =>
      describe(start, count, material[materialIndex]),
    )
  }
  const count = (geometry.getIndex() ?? geometry.getAttribute('position')).count
  return [describe(0, count, material)]
}

function findPoints(model: EntityModel, random: () => number): BurnPoint[] {
  const { geometry } = model
  const positions = geometry.getAttribute('position')
  const indices = geometry.getIndex()?.array ?? Array.from({ length: positions.count }, (_, i) => i)
  const parts = partsOf(model)
  const hasLeaves = parts.some(({ isLeaves }) => isLeaves)
  return parts.flatMap((range) => {
    const part = range.isLeaves ? 'leaves' : 'wood'
    const amount = range.isLeaves ? LEAF_POINTS : hasLeaves ? WOOD_POINTS : LEAF_POINTS + WOOD_POINTS
    return sampleSurface(positions.array, indices, range, amount, random)
      .filter(({ y }) => y > 0.3)
      .map((point) => ({ ...point, part }) as const)
  })
}

const BURN_FUNCTIONS = /* glsl */ `
  uniform float burnAge;
  uniform vec3 burnIgnition;
  varying vec3 vBurnPosition;

  float burnNoise(vec3 cell) {
    return fract(sin(dot(floor(cell), vec3(127.1, 311.7, 74.7))) * 43758.5453);
  }

  // Seconds since the fire arrived here. Agrees with Burn.timeAt().
  float burnTime() {
    return burnAge - distance(vBurnPosition, burnIgnition) / ${SPREAD_SPEED.toFixed(3)};
  }
`

/** Leaves go in small clumps, each at its own time. */
const BURN_LEAVES = /* glsl */ `
  float burnt = burnTime();
  float clump = burnNoise(vBurnPosition * 5.0) * 0.7 + burnNoise(vBurnPosition * 1.7) * 0.3;
  float goneAt = mix(${LEAVES_GONE[0].toFixed(3)}, ${LEAVES_GONE[1].toFixed(3)}, clump);
  if (burnt > goneAt) discard;
`

const COLOR_LEAVES = /* glsl */ `
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.025, 0.01), smoothstep(-0.3, 1.8, burnt));
  totalEmissiveRadiance += vec3(1.4, 0.35, 0.04) * smoothstep(goneAt - 0.7, goneAt, burnt);
`

const COLOR_WOOD = /* glsl */ `
  float burnt = burnTime();
  float grain = burnNoise(vBurnPosition * vec3(14.0, 5.0, 14.0));
  vec3 charcoal = mix(vec3(0.006), vec3(0.03, 0.028, 0.027), grain);
  diffuseColor.rgb = mix(diffuseColor.rgb, charcoal, smoothstep(0.0, ${CHARRED.toFixed(3)}, burnt));
  // Embers, which die down slowly.
  float heat = smoothstep(1.0, 4.0, burnt) * (1.0 - smoothstep(7.0, 15.0, burnt + grain * 3.0));
  totalEmissiveRadiance += vec3(0.9, 0.16, 0.02) * heat * smoothstep(0.55, 1.0, grain);
`
