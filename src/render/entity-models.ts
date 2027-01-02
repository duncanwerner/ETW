import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { entityType } from '../world/entity-types.ts'

export interface EntityModel {
  geometry: THREE.BufferGeometry
  /** If there are several, each draws one of the geometry's groups. */
  material: THREE.Material | THREE.Material[]
}

const loader = new GLTFLoader()
const models = new Map<string, Promise<EntityModel>>()
/** For models without textures, which have their colors in the geometry. */
const paintedMaterial = new THREE.MeshLambertMaterial({ vertexColors: true })
/**
 * Materials with textures, by directory and name. Models from the same kit share
 * them, so that each texture is in graphics memory once and not once per model.
 */
const texturedMaterials = new Map<string, THREE.Material>()

/**
 * Loads the model of an entity type as a single geometry, standing on the origin
 * at its real size. Falls back to a plain cone if the
 * model is missing, so the game works without the placeholder art.
 */
export function loadEntityModel(typeName: string): Promise<EntityModel> {
  let model = models.get(typeName)
  if (!model) {
    model = load(typeName)
    models.set(typeName, model)
  }
  return model
}

/** Whether a material is for leaves or grass, which burn away and are lit alike from both sides. */
export function isFoliage({ name }: THREE.Material): boolean {
  return /leaves|grass/i.test(name)
}

async function load(typeName: string): Promise<EntityModel> {
  const { file, size } = entityType(typeName).model
  try {
    if (!file) throw new Error('This entity type is not defined')
    const { scene } = await loader.loadAsync(import.meta.env.BASE_URL + file)
    const meshes = meshesIn(scene)
    if (meshes.some(({ material }) => material.map)) return createTextured(meshes, size, file)
    return { geometry: normalize(flatten(meshes), size), material: paintedMaterial }
  } catch (error) {
    console.warn(`Using a stand-in for the "${typeName}" model. See README.md.`, error)
    const cone = new THREE.ConeGeometry(size * 0.3, size, 6)
    cone.deleteAttribute('uv')
    paint(cone, new THREE.Color(0.5, 0.5, 0.5))
    return { geometry: normalize(cone, size), material: paintedMaterial }
  }
}

/** Merges all meshes of a scene into one geometry, with only the given attributes. */
export function mergeScene(scene: THREE.Object3D, attributes: string[]): THREE.BufferGeometry {
  return merge(meshesIn(scene).map((mesh) => extract(mesh, attributes)), false)
}

type ModelMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>

function meshesIn(scene: THREE.Object3D): ModelMesh[] {
  const meshes: ModelMesh[] = []
  scene.updateMatrixWorld(true)
  scene.traverse((object) => {
    if (object instanceof THREE.Mesh) meshes.push(object as ModelMesh)
  })
  return meshes
}

/** Copies some attributes of a mesh, with its position in the model applied. */
function extract(mesh: ModelMesh, attributes: string[]): THREE.BufferGeometry {
  const part = new THREE.BufferGeometry()
  for (const name of attributes) part.setAttribute(name, mesh.geometry.getAttribute(name).clone())
  part.setIndex(mesh.geometry.getIndex())
  return part.applyMatrix4(mesh.matrixWorld)
}

function merge(parts: THREE.BufferGeometry[], useGroups: boolean): THREE.BufferGeometry {
  const merged = parts.length ? mergeGeometries(parts, useGroups) : null
  if (!merged) throw new Error('The model has no usable meshes')
  return merged
}

/** Merges all meshes into one geometry, turning material colors into vertex colors. */
function flatten(meshes: ModelMesh[]): THREE.BufferGeometry {
  const parts = meshes.map((mesh) =>
    paint(extract(mesh, ['position', 'normal']), mesh.material.color),
  )
  return merge(parts, false)
}

/** Merges all meshes into one geometry, with a group and a material for each. */
function createTextured(meshes: ModelMesh[], size: number, file: string): EntityModel {
  // The colors of grass aren't colors: they seem to say how far each part sways
  // in the wind, and would make the roots black.
  const hasColors = meshes.every(
    ({ geometry, material }) => geometry.hasAttribute('color') && !/grass/i.test(material.name),
  )
  const attributes = ['position', 'normal', 'uv', ...(hasColors ? ['color'] : [])]
  const geometry = merge(meshes.map((mesh) => extract(mesh, attributes)), true)
  // These stand on the origin already, with their roots below it.
  const scale = size / largestDimension(geometry)
  geometry.scale(scale, scale, scale)
  const directory = file.slice(0, file.lastIndexOf('/'))
  const material = meshes.map((mesh) => {
    const key = `${directory}/${mesh.material.name}/${hasColors}`
    let shared = texturedMaterials.get(key)
    if (!shared) texturedMaterials.set(key, (shared = simplify(mesh.material, hasColors)))
    return shared
  })
  return { geometry, material }
}

/** Leaves out what can't be seen from far above, such as the normal map. */
function simplify(source: THREE.MeshStandardMaterial, vertexColors: boolean): THREE.Material {
  const { color, map, alphaTest, side } = source
  const material = new THREE.MeshLambertMaterial({ color, map, alphaTest, side, vertexColors })
  material.name = source.name
  // Not for the rest: some stones are inside out, and need their normals turned.
  if (!isFoliage(source)) return material
  // Leaves have normals that point away from the tree. Keep them on both sides,
  // or leaves seen from behind would be lit as if they faced into it.
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      /* glsl */ `#include <normal_fragment_begin>
      #ifdef DOUBLE_SIDED
        normal *= faceDirection;
      #endif`,
    )
  }
  return material
}

function paint(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const colors = new Float32Array(geometry.getAttribute('position').count * 3)
  for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i)
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/** Centers the model, puts its base at 0 and scales its largest dimension to size. */
function normalize(geometry: THREE.BufferGeometry, size: number): THREE.BufferGeometry {
  const scale = size / largestDimension(geometry)
  const { min, max } = geometry.boundingBox!
  geometry.translate(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2)
  geometry.scale(scale, scale, scale)
  return geometry
}

/** Also updates the geometry's bounding box. */
function largestDimension(geometry: THREE.BufferGeometry): number {
  geometry.computeBoundingBox()
  const { x, y, z } = geometry.boundingBox!.getSize(new THREE.Vector3())
  return Math.max(x, y, z)
}
