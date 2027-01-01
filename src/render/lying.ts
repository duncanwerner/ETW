import * as THREE from 'three'
import type { Resting } from '../world/resting.ts'

const UP = new THREE.Vector3(0, 1, 0)

/** The rotation of something turned about the vertical axis, in radians, and then laid on a slope. */
export function lyingRotation(turn: number, { slopeX, slopeZ }: Pick<Resting, 'slopeX' | 'slopeZ'>): THREE.Quaternion {
  const rotation = new THREE.Quaternion().setFromAxisAngle(UP, turn)
  const normal = new THREE.Vector3(-slopeX, 1, -slopeZ).normalize()
  return rotation.premultiply(new THREE.Quaternion().setFromUnitVectors(UP, normal))
}
