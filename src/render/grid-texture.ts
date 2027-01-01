import * as THREE from 'three'
import type { Region } from '../world/heightmap.ts'

/** Textures that are on the graphics card, where parts of them can be replaced. */
const uploaded = new WeakSet<THREE.Texture>()

/** Wraps an integer grid, stored row by row, for reading with texelFetch(). */
export function createGridTexture(
  data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>,
  width: number,
  height: number,
): THREE.DataTexture {
  const [type, internalFormat] =
    data instanceof Uint8Array
      ? ([THREE.UnsignedByteType, 'R8UI'] as const)
      : data instanceof Uint16Array
        ? ([THREE.UnsignedShortType, 'R16UI'] as const)
        : ([THREE.UnsignedIntType, 'R32UI'] as const)
  const texture = new THREE.DataTexture(
    data,
    width,
    height,
    THREE.RedIntegerFormat,
    type,
  )
  texture.internalFormat = internalFormat
  // Rows are tightly packed, so they may not start on a multiple of 4 bytes.
  texture.unpackAlignment = data.BYTES_PER_ELEMENT
  texture.needsUpdate = true
  texture.onUpdate = () => uploaded.add(texture)
  return texture
}

/** Wraps a grid of values from 0 to 255, for reading as 0 to 1 and smoothly in between. */
export function createSmoothTexture(
  data: Uint8Array<ArrayBuffer>,
  width: number,
  height: number,
): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, width, height, THREE.RedFormat, THREE.UnsignedByteType)
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  texture.unpackAlignment = 1
  texture.needsUpdate = true
  texture.onUpdate = () => uploaded.add(texture)
  return texture
}

/** Schedules an upload of just one region of a grid texture. */
export function updateGridTexture(texture: THREE.DataTexture, region: Region): void {
  // All of it is about to be uploaded. With a range, three.js would send only that.
  if (!uploaded.has(texture)) return
  // three.js counts update ranges as if every texel had 4 components, and
  // wants one range per row.
  const count = (region.x1 - region.x0 + 1) * 4
  for (let z = region.z0; z <= region.z1; z++) {
    texture.addUpdateRange((z * texture.image.width + region.x0) * 4, count)
  }
  texture.needsUpdate = true
}
