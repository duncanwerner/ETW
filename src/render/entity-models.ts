import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { entityType } from '../world/entity-types.ts'

const loader = new GLTFLoader()
const models = new Map<string, Promise<THREE.BufferGeometry>>()

/**
 * Loads the model of an entity type as a single geometry with vertex colors,
 * standing on the origin at its real size. Falls back to a plain cone if the
 * model is missing, so the game works without the placeholder art.
 */
export function loadEntityModel(typeName: string): Promise<THREE.BufferGeometry> {
  let model = models.get(typeName)
  if (!model) {
    model = load(typeName)
    models.set(typeName, model)
  }
  return model
}

async function load(typeName: string): Promise<THREE.BufferGeometry> {
  const { file, size } = entityType(typeName).model
  try {
    if (!file) throw new Error('This entity type is not defined')
    const { scene } = await loader.loadAsync(import.meta.env.BASE_URL + file)
    return normalize(flatten(scene), size)
  } catch (error) {
    console.warn(`Using a stand-in for the "${typeName}" model. See README.md.`, error)
    const cone = new THREE.ConeGeometry(size * 0.3, size, 6)
    cone.deleteAttribute('uv')
    return normalize(paint(cone, new THREE.Color(0.5, 0.5, 0.5)), size)
  }
}

/** Merges all meshes into one geometry, turning material colors into vertex colors. */
function flatten(scene: THREE.Object3D): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  scene.updateMatrixWorld(true)
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    const source: THREE.BufferGeometry = object.geometry
    const part = new THREE.BufferGeometry()
    part.setAttribute('position', source.getAttribute('position').clone())
    part.setAttribute('normal', source.getAttribute('normal').clone())
    part.setIndex(source.getIndex())
    part.applyMatrix4(object.matrixWorld)
    parts.push(paint(part, (object.material as THREE.MeshStandardMaterial).color))
  })
  const merged = parts.length ? mergeGeometries(parts) : null
  if (!merged) throw new Error('The model has no usable meshes')
  return merged
}

function paint(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const colors = new Float32Array(geometry.getAttribute('position').count * 3)
  for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i)
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/** Centers the model, puts its base at 0 and scales its largest dimension to size. */
function normalize(geometry: THREE.BufferGeometry, size: number): THREE.BufferGeometry {
  geometry.computeBoundingBox()
  const { min, max } = geometry.boundingBox!
  const scale = size / Math.max(max.x - min.x, max.y - min.y, max.z - min.z)
  geometry.translate(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2)
  geometry.scale(scale, scale, scale)
  return geometry
}
