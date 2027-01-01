import * as THREE from 'three'

const viewProjection = new THREE.Matrix4()

/** Sets a frustum to what a camera sees. Expects its matrices to be current. */
export function setFrustum(frustum: THREE.Frustum, camera: THREE.Camera): void {
  viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  frustum.setFromProjectionMatrix(viewProjection)
}
