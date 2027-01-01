import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { Asset } from './catalog.ts'

export interface Model {
  object: THREE.Object3D
  /** Width, height and depth, in the units of the file. */
  size: THREE.Vector3
  sphere: THREE.Sphere
  box: THREE.Box3
  triangles: number
  meshes: number
  materials: string[]
  animations: string[]
}

// Models in a kit may use the same image files. Load each file once, and let all
// textures made from it share one copy on the GPU.
THREE.Cache.enabled = true
const sources = new Map<unknown, THREE.Texture['source']>()

function shareImages(material: THREE.Material): void {
  for (const value of Object.values(material)) {
    if (!(value instanceof THREE.Texture)) continue
    const shared = sources.get(value.image)
    if (shared) value.source = shared
    else sources.set(value.image, value.source)
  }
}

const loader = new GLTFLoader()
const models = new Map<string, Promise<Model>>()

export function loadModel(asset: Asset): Promise<Model> {
  let model = models.get(asset.path)
  if (!model) {
    model = load(asset)
    models.set(asset.path, model)
  }
  return model
}

async function load(asset: Asset): Promise<Model> {
  const { scene, animations } = await loader.loadAsync(asset.url)
  const materials = new Set<THREE.Material>()
  let triangles = 0
  let meshes = 0
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    meshes++
    const geometry: THREE.BufferGeometry = object.geometry
    // The sizes given in the files are not always right.
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
    triangles += (geometry.index ?? geometry.getAttribute('position')).count / 3
    for (const material of [object.material].flat()) {
      materials.add(material)
      shareImages(material)
      // The Nature Kit marks everything as metal, which would look nearly black.
      if (material instanceof THREE.MeshStandardMaterial) material.metalness = 0
    }
  })
  const box = new THREE.Box3().setFromObject(scene)
  return {
    object: scene,
    box,
    size: box.getSize(new THREE.Vector3()),
    sphere: box.getBoundingSphere(new THREE.Sphere()),
    triangles,
    meshes,
    materials: [...materials].map((material) => material.name || 'unnamed'),
    animations: animations.map((animation) => animation.name || 'unnamed'),
  }
}

/** A scene with neutral lighting, for use with one renderer. */
export function createStudio(renderer: THREE.WebGLRenderer): THREE.Scene {
  const scene = new THREE.Scene()
  const generator = new THREE.PMREMGenerator(renderer)
  scene.environment = generator.fromScene(new RoomEnvironment()).texture
  scene.environmentIntensity = 0.6
  generator.dispose()
  const sun = new THREE.DirectionalLight(0xffffff, 2)
  sun.position.set(-1, 2, 1.5)
  scene.add(sun)
  return scene
}

/** Places the camera so that the whole model is in view, seen from above. */
export function frameModel(camera: THREE.PerspectiveCamera, { sphere }: Model): void {
  const radius = Math.max(sphere.radius, 1e-3)
  const halfFov = THREE.MathUtils.degToRad(camera.fov / 2)
  const distance = (radius / Math.sin(halfFov)) * 1.05
  camera.position.set(1, 0.75, 1.3).normalize().multiplyScalar(distance).add(sphere.center)
  camera.near = distance / 100
  camera.far = distance * 20
  camera.lookAt(sphere.center)
  camera.updateProjectionMatrix()
}

const THUMBNAIL_SIZE = 256
const thumbnails = new Map<string, Promise<string>>()
let studio: { renderer: THREE.WebGLRenderer; scene: THREE.Scene } | undefined

/** Renders a picture of a model and returns its URL. */
export function renderThumbnail(asset: Asset): Promise<string> {
  let thumbnail = thumbnails.get(asset.path)
  if (!thumbnail) {
    thumbnail = loadModel(asset).then(takePicture)
    thumbnails.set(asset.path, thumbnail)
  }
  return thumbnail
}

/** All pictures share one renderer, as browsers allow only a few at a time. */
function takePicture(model: Model): Promise<string> {
  if (!studio) {
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true })
    renderer.setSize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, false)
    studio = { renderer, scene: createStudio(renderer) }
  }
  const { renderer, scene } = studio
  const camera = new THREE.PerspectiveCamera(30, 1)
  frameModel(camera, model)
  scene.add(model.object)
  renderer.render(scene, camera)
  scene.remove(model.object)
  return new Promise((resolve, reject) => {
    renderer.domElement.toBlob((blob) => {
      if (blob) resolve(URL.createObjectURL(blob))
      else reject(new Error('Could not create a thumbnail'))
    })
  })
}
