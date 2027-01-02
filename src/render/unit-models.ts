import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { mergeScene } from './entity-models.ts'

export interface UnitModel {
  /** From the most to the least detailed. */
  levels: readonly { geometry: THREE.BufferGeometry; /** In meters from the camera. */ upTo: number }[]
  material: THREE.Material
  /** Where lamps glow when they are on. Missing if the model has no lamps of its own. */
  lamps?: readonly LampSpot[]
}

/** In meters, for a unit that faces north. */
export interface LampSpot {
  x: number
  y: number
  z: number
  radius: number
}

/** Models from files, in `public/`. See README.md for how to get them. */
const FILES: Record<string, {
  directory: string
  levels: { file: string; upTo: number }[]
  turn: number
  lamps: LampSpot[]
}> = {
  auroch: {
    directory: 'placeholder/auroch/',
    levels: [
      { file: 'lod1.glb', upTo: 40 },
      { file: 'lod2.glb', upTo: 150 },
      { file: 'lod3.glb', upTo: Infinity },
    ],
    turn: -Math.PI / 2, // It faces west in the file.
    lamps: [-1.5, 1.5].map((x) => ({ x, y: 1.38, z: -4.1, radius: 0.22 })),
  },
}
/** How strongly the color of the team tints all of a model that has textures. */
const TEAM_TINT = 0.5
/** Makes the dark camouflage stand out from the ground. */
const BRIGHTNESS = 1.8

/** Multiplied by the color of the team. */
const TEAM = 1
const DARK = 0.28

/** Simple shapes that stand in for real models. They face north, which is -z, and stand on the origin. */
const MODELS: Record<string, () => THREE.BufferGeometry[]> = {
  tower: () => [
    box(4, 1, 4, 0, 0.5, 0, DARK),
    cylinder(1.3, 1.7, 5, 3.5, TEAM),
    cylinder(1.9, 1.9, 1.2, 6.6, TEAM),
    box(0.5, 0.5, 3, 0, 6.8, -2.6, DARK),
  ],
  infantry: () => [
    cylinder(0.35, 0.45, 1.3, 0.65, TEAM),
    cylinder(0.25, 0.25, 0.5, 1.6, DARK),
    box(0.12, 0.12, 1.1, 0.35, 1, -0.5, DARK),
  ],
  tank: () => [
    box(3, 0.9, 5, 0, 0.55, 0, DARK),
    box(2.6, 0.7, 4.4, 0, 1.3, 0, TEAM),
    box(1.7, 0.8, 2, 0, 2, 0.3, TEAM),
    box(0.3, 0.3, 3, 0, 2.05, -2.1, DARK),
  ],
  auroch: () => MODELS.tank().map((part) => part.scale(1.6, 1.4, 1.6)),
  hovercraft: () => [
    box(3.4, 0.7, 5.2, 0, 0.35, 0, DARK),
    box(3, 0.5, 4.8, 0, 0.95, 0, TEAM),
    box(1.8, 0.9, 1.5, 0, 1.6, -0.8, TEAM),
    box(2.4, 1.6, 0.4, 0, 1.9, 2.1, DARK),
  ],
  boat: () => [
    box(3, 1.6, 6, 0, 0.2, 1, TEAM),
    wedge(3, 1.6, 2.6, 0.2, -2, TEAM),
    box(1.8, 1.4, 2.2, 0, 1.7, 1.4, DARK),
  ],
  aircraft: () => [
    box(1, 1, 5.6, 0, 0, 0, TEAM),
    box(7, 0.2, 1.6, 0, 0.2, -0.3, TEAM),
    box(2.6, 0.2, 0.9, 0, 0.2, 2.4, TEAM),
    box(0.2, 1.3, 0.9, 0, 0.9, 2.4, DARK),
  ],
}

const geometries = new Map<string, THREE.BufferGeometry>()
const paintedMaterial = new THREE.MeshLambertMaterial({ vertexColors: true })
const loaded = new Map<string, Promise<UnitModel | undefined>>()

/** The simple model of a unit type, or a plain block if it has none. Shared, so not to be disposed of. */
export function simpleUnitModel(typeName: string): UnitModel {
  return { levels: [{ geometry: simpleShape(typeName), upTo: Infinity }], material: paintedMaterial }
}

/** Loads the real model of a unit type. Gives undefined if it has none or it is missing. Shared too. */
export function loadUnitModel(typeName: string): Promise<UnitModel | undefined> {
  let model = loaded.get(typeName)
  if (!model) {
    model = load(typeName).catch((error: unknown) => {
      console.warn(`Using a stand-in for the "${typeName}" model. See README.md.`, error)
      return undefined
    })
    loaded.set(typeName, model)
  }
  return model
}

async function load(typeName: string): Promise<UnitModel | undefined> {
  if (!Object.hasOwn(FILES, typeName)) return undefined
  const { directory, levels, turn, lamps } = FILES[typeName]
  const base = import.meta.env.BASE_URL + directory
  const models = new GLTFLoader()
  const textures = new THREE.TextureLoader()
  const [color, team, ...geometries] = await Promise.all([
    textures.loadAsync(`${base}color.png`),
    textures.loadAsync(`${base}team.png`),
    ...levels.map(async ({ file, upTo }) => {
      const { scene } = await models.loadAsync(base + file)
      const geometry = mergeScene(scene, ['position', 'normal', 'uv']).rotateY(turn)
      geometry.computeBoundingSphere()
      return { geometry, upTo }
    }),
  ])
  color.colorSpace = THREE.SRGBColorSpace
  // The way around in glTF files.
  color.flipY = team.flipY = false
  color.anisotropy = 4
  return { levels: geometries, material: createTeamMaterial(color, team), lamps }
}

/** A material with the color of the team in the places that the mask gives, and a tint of it elsewhere. */
function createTeamMaterial(map: THREE.Texture, mask: THREE.Texture): THREE.Material {
  const material = new THREE.MeshLambertMaterial({ map, color: new THREE.Color().setScalar(BRIGHTNESS), side: THREE.DoubleSide })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.teamMask = { value: mask }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D teamMask;')
      .replace('#include <color_fragment>', /* glsl */ `
        #ifdef USE_MAP
          // Keeps the light and dark of the texture.
          float brightness = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          vec3 tinted = mix(diffuseColor.rgb, vColor.rgb * brightness * 4.0, ${TEAM_TINT.toFixed(2)});
          diffuseColor.rgb = mix(tinted, vColor.rgb, texture2D(teamMask, vMapUv).r);
        #endif`)
  }
  return material
}

function simpleShape(typeName: string): THREE.BufferGeometry {
  let geometry = geometries.get(typeName)
  if (!geometry) {
    const parts = Object.hasOwn(MODELS, typeName) ? MODELS[typeName]() : [box(3, 3, 3, 0, 1.5, 0, TEAM)]
    geometry = mergeGeometries(parts)
    geometry.computeBoundingSphere()
    geometries.set(typeName, geometry)
  }
  return geometry
}

function box(width: number, height: number, depth: number, x: number, y: number, z: number, shade: number) {
  return paint(new THREE.BoxGeometry(width, height, depth).translate(x, y, z), shade)
}

function cylinder(top: number, bottom: number, height: number, y: number, shade: number) {
  return paint(new THREE.CylinderGeometry(top, bottom, height, 12).translate(0, y, 0), shade)
}

/** A box that narrows to an edge at the front, with its back at z. */
function wedge(width: number, height: number, length: number, y: number, z: number, shade: number) {
  const geometry = new THREE.BoxGeometry(width, height, length)
  const position = geometry.getAttribute('position')
  for (let i = 0; i < position.count; i++) if (position.getZ(i) < 0) position.setX(i, 0)
  geometry.computeVertexNormals()
  return paint(geometry.translate(0, y, z - length / 2), shade)
}

function paint(geometry: THREE.BufferGeometry, shade: number): THREE.BufferGeometry {
  const colors = new Float32Array(geometry.getAttribute('position').count * 3).fill(shade)
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}
