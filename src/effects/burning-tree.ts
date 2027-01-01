import * as THREE from 'three'
import { isFoliage, type EntityModel } from '../render/entity-models.ts'
import {
  Burn,
  CHARRED,
  COOLED,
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
  /** About the vertical axis, in radians. Random if left out. */
  rotation?: number
  /** Picks where it catches fire, from 0 to 1. Random if left out. */
  ignition?: number
}

/** Flame positions by model, since working them out takes a while. */
const pointsOf = new WeakMap<THREE.BufferGeometry, BurnPoint[]>()

/** The parts of each model, by its geometry. */
const partsByGeometry = new WeakMap<THREE.BufferGeometry, Part[]>()
/** Models of burned out trees, by the original. */
const charredModels = new WeakMap<EntityModel, EntityModel>()

/** The values that burning materials read. */
interface BurnUniforms {
  burnAge: { value: number }
  burnIgnition: { value: THREE.Vector3 }
}

/** What is left of a tree when its fire is over, as a model of its own. */
export function charredModel(model: EntityModel): EntityModel {
  let charred = charredModels.get(model)
  if (!charred) {
    const wood = partsOf(model).filter(({ isLeaves }) => !isLeaves)
    const geometry = shareVertices(model.geometry)
    wood.forEach(({ start, count }, i) => geometry.addGroup(start, count, i))
    const uniforms: BurnUniforms = {
      burnAge: { value: 1e4 },
      burnIgnition: { value: new THREE.Vector3() },
    }
    const material = wood.map((part) => burnable(part.material.clone(), false, uniforms, part.material))
    charredModels.set(model, (charred = { geometry, material }))
  }
  return charred
}

/** A tree that burns down to a charred trunk, which stays. Grass works too, and leaves nothing. */
export class BurningTree {
  readonly object = new THREE.Group()
  readonly effect: Effect
  private readonly burn: Burn
  private readonly pace: number
  private readonly uniforms: BurnUniforms = {
    burnAge: { value: 0 },
    burnIgnition: { value: new THREE.Vector3() },
  }
  private readonly materials: THREE.Material[] = []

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
    this.burn = new Burn(points, () => options.ignition ?? random())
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
    object.rotation.y = options.rotation ?? random() * 2 * Math.PI
    object.scale.setScalar(options.scale)
    object.updateMatrixWorld()
    const place = new THREE.Vector3()
    this.effect.place = ({ lingers }: Emitter) => {
      const point = points[Math.floor(random() * points.length)]
      if (!point || !this.burn.isBurning(point, lingers)) return undefined
      return place.set(point.x, point.y, point.z).applyMatrix4(object.matrixWorld)
    }
    for (const part of partsOf(model)) object.add(this.createMesh(part))
  }

  update(dt: number, wind: Wind): void {
    this.show(this.burn.age + dt * this.pace, dt, wind)
  }

  /** Whether this still shows a tree with these values, or it was moved or turned since. */
  isAt(x: number, z: number, rotation: number, scale: number): boolean {
    const { position, rotation: turned, scale: size } = this.object
    return position.x === x && position.z === z && turned.y === rotation && size.x === scale
  }

  /** Moves the tree up or down with the ground under it. */
  setGround(y: number): void {
    if (y === this.effect.y) return
    this.effect.y = y
    this.object.position.y = y
    this.object.updateMatrixWorld()
  }

  /** Shows a given time since it caught fire. Flames and smoke move on by dt. */
  show(age: number, dt: number, wind: Wind): void {
    this.burn.age = age
    this.uniforms.burnAge.value = this.burn.age
    this.effect.brightness = this.burn.strength
    this.effect.update(dt, wind)
  }

  dispose(): void {
    for (const material of this.materials) material.dispose()
  }

  private createMesh({ geometry, material, isLeaves }: Part): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, burnable(material.clone(), isLeaves, this.uniforms, material))
    mesh.castShadow = mesh.receiveShadow = true
    if (isLeaves) {
      mesh.customDepthMaterial = burnable(new THREE.MeshDepthMaterial(), true, this.uniforms)
      this.materials.push(mesh.customDepthMaterial)
    }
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
    this.materials.push(mesh.material as THREE.Material, unseen)
    mesh.customDistanceMaterial = unseen
    return mesh
  }
}

/** Makes a material char, or in the case of leaves, burn away. */
function burnable<T extends THREE.Material>(
  material: T,
  isLeaves: boolean,
  uniforms: BurnUniforms,
  original?: THREE.Material,
): T {
  const isLit = original !== undefined
  material.onBeforeCompile = (shader, renderer) => {
    original?.onBeforeCompile(shader, renderer)
    Object.assign(shader.uniforms, uniforms)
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
  return material
}

interface Part {
  /** Draws only this part. Shares its vertices with the model. */
  geometry: THREE.BufferGeometry
  start: number
  count: number
  material: THREE.Material
  isLeaves: boolean
}

function partsOf(model: EntityModel): Part[] {
  let parts = partsByGeometry.get(model.geometry)
  if (!parts) partsByGeometry.set(model.geometry, (parts = findParts(model)))
  return parts
}

function findParts({ geometry, material }: EntityModel): Part[] {
  const describe = (start: number, count: number, material: THREE.Material): Part => {
    const own = shareVertices(geometry)
    own.setDrawRange(start, count)
    return { geometry: own, start, count, material, isLeaves: isFoliage(material) }
  }
  if (Array.isArray(material)) {
    return geometry.groups.map(({ start, count, materialIndex = 0 }) =>
      describe(start, count, material[materialIndex]),
    )
  }
  const count = (geometry.getIndex() ?? geometry.getAttribute('position')).count
  return [describe(0, count, material)]
}

/** Not to be disposed of, since that would take the vertices from the original too. */
function shareVertices(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const sharing = new THREE.BufferGeometry()
  for (const [name, attribute] of Object.entries(geometry.attributes)) sharing.setAttribute(name, attribute)
  sharing.setIndex(geometry.getIndex())
  if (!geometry.boundingSphere) geometry.computeBoundingSphere()
  sharing.boundingSphere = geometry.boundingSphere
  return sharing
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
  float heat = smoothstep(1.0, 4.0, burnt) * (1.0 - smoothstep(7.0, ${COOLED.toFixed(3)}, burnt + grain * 3.0));
  totalEmissiveRadiance += vec3(0.9, 0.16, 0.02) * heat * smoothstep(0.55, 1.0, grain);
`
