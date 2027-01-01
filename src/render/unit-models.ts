import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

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

/** The model of a unit type, or a plain block if it has none. Shared, so not to be disposed of. */
export function unitModel(typeName: string): THREE.BufferGeometry {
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
