import * as THREE from 'three'
import type { Region } from '../world/heightmap.ts'

/** Wraps an integer grid, stored row by row, for reading with texelFetch(). */
export function createGridTexture(
  data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>,
  width: number,
  height: number,
): THREE.DataTexture {
  const isByte = data instanceof Uint8Array
  const texture = new THREE.DataTexture(
    data,
    width,
    height,
    THREE.RedIntegerFormat,
    isByte ? THREE.UnsignedByteType : THREE.UnsignedShortType,
  )
  texture.internalFormat = isByte ? 'R8UI' : 'R16UI'
  // Rows are tightly packed, so they may not start on a multiple of 4 bytes.
  texture.unpackAlignment = data.BYTES_PER_ELEMENT
  texture.needsUpdate = true
  return texture
}

/** Schedules an upload of just one region of a grid texture. */
export function updateGridTexture(texture: THREE.DataTexture, region: Region): void {
  // three.js counts update ranges as if every texel had 4 components, and
  // wants one range per row.
  const count = (region.x1 - region.x0 + 1) * 4
  for (let z = region.z0; z <= region.z1; z++) {
    texture.addUpdateRange((z * texture.image.width + region.x0) * 4, count)
  }
  texture.needsUpdate = true
}
