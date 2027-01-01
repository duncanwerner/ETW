import * as THREE from 'three'

const MAP_SIZE = 4096
/** Allowance for entities standing on the highest ground, in meters. */
const TALLEST_ENTITY = 20
/** Shadows reach this far, as a multiple of the camera's distance from its target. */
const REACH = 10

/** The space that holds the map's terrain, in meters. */
export interface MapExtent {
  width: number
  depth: number
  lowest: number
  highest: number
}

/**
 * Fits the shadow map of a directional light to the ground in view. The camera
 * always looks down and never sees the horizon, so a single map has enough
 * resolution at any zoom.
 */
export class SunShadow {
  private readonly light: THREE.DirectionalLight
  private readonly toLight = new THREE.Matrix4()
  private readonly fromLight = new THREE.Matrix4()
  private readonly view = new THREE.Box3()
  private readonly map = new THREE.Box3()
  private readonly point = new THREE.Vector3()
  private readonly ray = new THREE.Vector3()

  constructor(light: THREE.DirectionalLight) {
    this.light = light
    light.castShadow = true
    light.shadow.mapSize.set(MAP_SIZE, MAP_SIZE)
    light.shadow.radius = 2
  }

  /** The camera that sees everything which can cast a shadow into view. */
  get camera(): THREE.OrthographicCamera {
    return this.light.shadow.camera
  }

  /**
   * Aims the light from a direction, given as a unit vector toward it. Expects
   * the viewer's matrices to be current.
   */
  update(
    direction: THREE.Vector3,
    viewer: THREE.PerspectiveCamera,
    viewDistance: number,
    extent: MapExtent,
  ): void {
    // Work in the light's own axes: z points at the light, and x and y are the
    // axes of the shadow map.
    this.fromLight.lookAt(direction, this.point.set(0, 0, 0), THREE.Object3D.DEFAULT_UP)
    this.toLight.copy(this.fromLight).transpose()
    const top = extent.highest + TALLEST_ENTITY
    this.measureView(viewer, viewDistance * REACH, extent.lowest, top)
    this.measureMap(extent, top)

    const { view, map } = this
    const x = fitAxis(view.min.x, view.max.x, map.min.x, map.max.x)
    const y = fitAxis(view.min.y, view.max.y, map.min.y, map.max.y)
    // Start at the edge of the map nearest the light, to include hills that are
    // out of view but cast shadows into it.
    const near = map.max.z + 1
    const far = Math.max(view.min.z, map.min.z) - 1

    const { light } = this
    light.position.set(x.center, y.center, near).applyMatrix4(this.fromLight)
    light.target.position.copy(light.position).sub(direction)
    light.updateMatrixWorld()
    light.target.updateMatrixWorld()

    const { camera } = this
    camera.left = -x.size / 2
    camera.right = x.size / 2
    camera.bottom = -y.size / 2
    camera.top = y.size / 2
    camera.near = 0
    camera.far = Math.max(near - far, 1)
    camera.position.copy(light.position)
    camera.lookAt(light.target.position)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()

    // Keep surfaces from shadowing themselves, in proportion to the texel size.
    const texel = Math.max(x.size, y.size) / MAP_SIZE
    light.shadow.normalBias = texel * 1.5
    light.shadow.bias = (-texel * 0.5) / camera.far
  }

  /** Measures the part of the view between two heights, in the light's axes. */
  private measureView(
    viewer: THREE.PerspectiveCamera,
    reach: number,
    lowest: number,
    highest: number,
  ): void {
    this.view.makeEmpty()
    const eye = viewer.position
    for (const cornerX of [-1, 1]) {
      for (const cornerY of [-1, 1]) {
        this.ray.set(cornerX, cornerY, 0.5).unproject(viewer).sub(eye).normalize()
        for (const height of [lowest, highest]) {
          const along = this.ray.y < 0 ? (height - eye.y) / this.ray.y : reach
          this.point
            .copy(this.ray)
            .multiplyScalar(Math.min(Math.max(along, 0), reach))
            .add(eye)
            .applyMatrix4(this.toLight)
          this.view.expandByPoint(this.point)
        }
      }
    }
  }

  private measureMap({ width, depth, lowest }: MapExtent, highest: number): void {
    this.map.makeEmpty()
    for (const x of [0, width]) {
      for (const y of [lowest, highest]) {
        for (const z of [0, depth]) {
          this.map.expandByPoint(this.point.set(x, y, z).applyMatrix4(this.toLight))
        }
      }
    }
  }
}

/**
 * Chooses what one axis of the shadow map covers: the view, as far as it is on
 * the map. Sizes change in steps and positions by whole texels, so that shadow
 * edges don't shimmer as the camera moves.
 */
function fitAxis(viewMin: number, viewMax: number, mapMin: number, mapMax: number) {
  const min = Math.max(viewMin, mapMin)
  const max = Math.min(viewMax, mapMax)
  // The margin leaves room for rounding the center and for soft edges.
  const needed = Math.max(max - min, 1) * 1.01
  const size = 2 ** (Math.ceil(Math.log2(needed) * 4) / 4)
  const texel = size / MAP_SIZE
  return { center: Math.round((min + max) / 2 / texel) * texel, size }
}
