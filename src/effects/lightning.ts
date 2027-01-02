import * as THREE from 'three'
import { sampleCurve, type Curve, type EffectLight } from './effect.ts'

export interface Point {
  x: number
  y: number
  z: number
}

/** A jagged line, which is the main channel of a bolt or one of its branches. */
export interface Strand {
  points: Point[]
  /** Brightness and width, where the main channel has 1. */
  strength: number
  isBranch: boolean
}

/** Bolts lean to one side by this much, in meters, or from above they would only be dots. */
const LEAN = [30, 60] as const
/** Bolts are at least this high, where the ground is near the clouds or above them. */
const MIN_HEIGHT = 100
/** How much brighter the light of the sky gets when lightning strikes. */
export const SKY_FLASH = 2
/** In seconds. */
const DURATION = 0.45
/** Strikes at once, and flickers twice as more current follows the same path. */
const FLICKER: Curve = [
  [0, 1], [0.05, 0.9], [0.1, 0.25], [0.12, 1], [0.17, 0.3], [0.2, 0.85], [0.28, 0.4], [DURATION, 0],
]
/** Only the first strike lights up the branches. */
const BRANCHES: Curve = [[0, 1], [0.06, 0.8], [0.12, 0.35], [0.25, 0]]
/** The sky fades without flickering, which would be unpleasant over the whole screen. */
const SKY: Curve = [[0, 0], [0.03, 1], [DURATION, 0]]

/** How far the middle of a line is pushed aside, as a share of its length. */
const JAGGEDNESS = 0.13
/** How often lines are halved. */
const MAIN_DETAIL = 8
const BRANCH_DETAIL = 6
/** How many branches leave the main channel. Some of them fork again. */
const BRANCH_COUNT = 9
/** Half the width of the bright line and of the glow around it, in meters. */
const CORE_WIDTH = 0.3
const GLOW_WIDTH = 7
/** The same in pixels at the least, to show from any distance. */
const CORE_PIXELS = 1.2
const GLOW_PIXELS = 6
/** The glow is too wide to follow each bend, so it skips most points: it has one for this many. */
const GLOW_STEP = 8

/** The light where a bolt strikes. */
export const LIGHTNING_LIGHT: EffectLight = {
  color: [0.62, 0.76, 1],
  intensity: 6000,
  height: 10,
  fade: { duration: DURATION, curve: FLICKER.map(([time, value]) => [time / DURATION, value] as const) },
}

/** Makes up the path of a bolt. The amount multiplies the number of branches. */
export function createStrands(from: Point, to: Point, amount = 1, random: () => number = Math.random): Strand[] {
  const main = jagged(from, to, MAIN_DETAIL, random)
  const strands: Strand[] = [{ points: main, strength: 1, isBranch: false }]
  const fork = (parent: readonly Point[], reach: number, strength: number, again: boolean) => {
    const start = parent[Math.floor((0.08 + 0.67 * random()) * (parent.length - 1))]
    const length = reach * (0.5 + random())
    const angle = random() * 2 * Math.PI
    // Mostly sideways, as the game is seen from above.
    const sideways = length * (0.5 + 0.35 * random())
    const end = {
      x: start.x + Math.cos(angle) * sideways,
      // Never reaches the ground, where nothing would happen.
      y: Math.max(start.y - length * 0.6, to.y + (start.y - to.y) * 0.25),
      z: start.z + Math.sin(angle) * sideways,
    }
    const points = jagged(start, end, BRANCH_DETAIL, random)
    strands.push({ points, strength, isBranch: true })
    if (again && random() < 0.6) fork(points, reach * 0.5, strength * 0.6, false)
  }
  const height = from.y - to.y
  for (let i = 0; i < Math.round(BRANCH_COUNT * amount); i++) fork(main, height * 0.3, 0.3 + 0.25 * random(), true)
  return strands
}

/** A bolt from the clouds, at a height in meters, to a place. It looks different each time. */
export function strike(at: Point, cloudHeight: number, amount = 1, width = 1): Lightning {
  const angle = Math.random() * 2 * Math.PI
  const lean = LEAN[0] + (LEAN[1] - LEAN[0]) * Math.random()
  const from = {
    x: at.x + Math.cos(angle) * lean,
    y: Math.max(cloudHeight, at.y + MIN_HEIGHT),
    z: at.z + Math.sin(angle) * lean,
  }
  return new Lightning(createStrands(from, at, amount), from, width)
}

/** Halves a line over and over, each time pushing the middle aside. */
function jagged(from: Point, to: Point, detail: number, random: () => number): Point[] {
  let points = [from, to]
  for (let round = 0; round < detail; round++) {
    const finer = [points[0]]
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]
      const b = points[i]
      const push = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * JAGGEDNESS * 2
      finer.push({
        x: (a.x + b.x) / 2 + (random() - 0.5) * push,
        y: (a.y + b.y) / 2 + (random() - 0.5) * push * 0.5,
        z: (a.z + b.z) / 2 + (random() - 0.5) * push,
      }, b)
    }
    points = finer
  }
  return points
}

/** One bolt of lightning, from the moment it strikes. What happens on the ground is up to others. */
export class Lightning {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  /** Where it leaves the clouds. */
  readonly origin: Point
  private age = 0
  private readonly uniforms = {
    brightness: { value: 1 },
    branchBrightness: { value: 1 },
    /** Height of a pixel as a share of its distance. */
    pixelSize: { value: 0 },
    width: { value: 1 },
  }

  constructor(strands: readonly Strand[], origin: Point, width = 1) {
    this.origin = origin
    this.uniforms.width.value = width
    this.mesh = new THREE.Mesh(createGeometry(strands), new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }))
    // Shines through smoke and clouds.
    this.mesh.renderOrder = 30
  }

  get finished(): boolean {
    return this.age >= DURATION
  }

  /** How much the bolt lights up the sky now, from 0 to 1. */
  get skyBrightness(): number {
    return sampleCurve(SKY, this.age)
  }

  update(dt: number, pixelSize: number): void {
    this.age += dt
    this.uniforms.brightness.value = sampleCurve(FLICKER, this.age)
    this.uniforms.branchBrightness.value = sampleCurve(BRANCHES, this.age)
    this.uniforms.pixelSize.value = pixelSize
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}

/** Fewer points along the middle of a jagged line, with the same ends. */
function smoothed(points: readonly Point[]): Point[] {
  const result: Point[] = []
  for (let i = 0; i < points.length; i += GLOW_STEP) {
    // Narrower toward the ends, which stay where they are.
    const reach = Math.min(GLOW_STEP / 2, i, points.length - 1 - i)
    const near = points.slice(i - reach, i + reach + 1)
    const mean = (axis: keyof Point) => near.reduce((sum, point) => sum + point[axis], 0) / near.length
    result.push({ x: mean('x'), y: mean('y'), z: mean('z') })
  }
  return result
}

/** Two ribbons for each strand, which the vertex shader widens and turns to the camera. */
function createGeometry(strands: readonly Strand[]): THREE.BufferGeometry {
  const positions: number[] = []
  const directions: number[] = []
  /** Side of the ribbon, strength, whether it is the glow, and whether it is a branch. */
  const ribbons: number[] = []
  const indices: number[] = []
  for (const { points, strength, isBranch } of strands) {
    for (const isGlow of [true, false]) {
      const path = isGlow ? smoothed(points) : points
      path.forEach(({ x, y, z }, i) => {
        const before = path[Math.max(i - 1, 0)]
        const after = path[Math.min(i + 1, path.length - 1)]
        // Branches get thinner and darker toward their ends.
        const left = isBranch ? strength * (1 - i / (path.length - 1)) : strength
        for (const side of [-1, 1]) {
          positions.push(x, y, z)
          directions.push(after.x - before.x, after.y - before.y, after.z - before.z)
          ribbons.push(side, left, isGlow ? 1 : 0, isBranch ? 1 : 0)
        }
        if (i === 0) return
        const end = positions.length / 3
        indices.push(end - 4, end - 3, end - 2, end - 2, end - 3, end - 1)
      })
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('direction', new THREE.Float32BufferAttribute(directions, 3))
  geometry.setAttribute('ribbon', new THREE.Float32BufferAttribute(ribbons, 4))
  geometry.setIndex(indices)
  return geometry
}

const VERTEX_SHADER = /* glsl */ `
  attribute vec3 direction;
  attribute vec4 ribbon;
  uniform float brightness;
  uniform float branchBrightness;
  uniform float pixelSize;
  uniform float width;
  varying float vSide;
  varying float vGlow;
  varying float vStrength;

  void main() {
    vSide = ribbon.x;
    vGlow = ribbon.z;
    vStrength = ribbon.y * mix(brightness, branchBrightness, ribbon.w);

    vec4 center = modelViewMatrix * vec4(position, 1.0);
    vec3 along = mat3(modelViewMatrix) * direction;
    vec3 across = cross(along, center.xyz);
    // Where the bolt points at the camera, more of its glow overlaps on the screen.
    float turned = length(across) / max(length(along) * length(center.xyz), 1e-5);
    vStrength *= mix(1.0, turned, vGlow);
    across /= max(length(across), 1e-5);
    float pixels = mix(${CORE_PIXELS.toFixed(1)}, ${GLOW_PIXELS.toFixed(1)}, vGlow);
    float meters = mix(${CORE_WIDTH.toFixed(2)}, ${GLOW_WIDTH.toFixed(2)}, vGlow) * width;
    float halfWidth = max(meters, pixels * pixelSize * -center.z) * mix(0.35, 1.0, ribbon.y);
    center.xyz += across * ribbon.x * halfWidth;
    gl_Position = projectionMatrix * center;
  }
`

const FRAGMENT_SHADER = /* glsl */ `
  varying float vSide;
  varying float vGlow;
  varying float vStrength;

  void main() {
    float inside = 1.0 - abs(vSide);
    vec3 glow = vec3(0.22, 0.28, 1.0) * 0.45 * inside * inside * inside;
    vec3 core = mix(vec3(0.35, 0.45, 1.0), vec3(1.6), smoothstep(0.2, 0.7, inside)) * smoothstep(0.0, 0.4, inside);
    gl_FragColor = vec4(mix(core, glow, vGlow) * vStrength, 1.0);
    #include <colorspace_fragment>
  }
`
