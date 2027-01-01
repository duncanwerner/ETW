import * as THREE from 'three'
import { TGALoader } from 'three/addons/loaders/TGALoader.js'

/** Frames of the same size in one texture, in rows from the top left. */
export interface Sheet {
  texture: THREE.Texture
  columns: number
  rows: number
  /** How many times wider than high a frame is. */
  aspect: number
  /** Whether the image's colors were already multiplied by its opacity. */
  premultiplied: boolean
}

/** A sheet that already exists as one image. */
interface SheetFile {
  file: string
  columns: number
  rows: number
  premultiplied?: boolean
}

/** Separate images, which are put together into a sheet. */
interface SheetImages {
  images: readonly string[]
  premultiplied?: boolean
}

const numbered = (path: string, count: number) =>
  Array.from({ length: count }, (_, i) => `smoke-particles/PNG/${path}${String(i).padStart(2, '0')}.png`)
const fromPack = (...names: string[]) =>
  names.map((name) => `particle-pack/PNG (Transparent)/${name}.png`)

/** Paths are in kits/, which only the dev server can reach. See README.md. */
const SHEETS: Record<string, SheetFile | SheetImages> = {
  explosionA: { file: 'unity-vfx/Explosion00_5x5.tga', columns: 5, rows: 5 },
  explosionB: { file: 'unity-vfx/Explosion01_5x5.tga', columns: 5, rows: 5 },
  explosionC: { file: 'unity-vfx/Explosion02_5x5.tga', columns: 5, rows: 5 },
  flameWide: { file: 'unity-vfx/Flame02_16x4.tga', columns: 16, rows: 4, premultiplied: true },
  flameThin: { file: 'unity-vfx/Flame03_16x4.tga', columns: 16, rows: 4, premultiplied: true },
  wispA: { file: 'unity-vfx/WispySmoke01_8x8.tga', columns: 8, rows: 8 },
  wispB: { file: 'unity-vfx/WispySmoke03_8x8.tga', columns: 8, rows: 8 },
  whitePuff: { images: numbered('White puff/whitePuff', 16), premultiplied: true },
  blackPuff: { images: numbered('Black smoke/blackSmoke', 16), premultiplied: true },
  firePuff: { images: numbered('Explosion/explosion', 9), premultiplied: true },
  flashPuff: { images: numbered('Flash/flash', 9) },
  softSmoke: {
    images: fromPack('smoke_01', 'smoke_02', 'smoke_04', 'smoke_05', 'smoke_07', 'smoke_08'),
    premultiplied: true,
  },
  softFire: { images: fromPack('fire_01', 'fire_02', 'scorch_03'), premultiplied: true },
  tongue: { images: fromPack('muzzle_02', 'muzzle_03', 'muzzle_04', 'muzzle_05'), premultiplied: true },
  dot: { images: fromPack('circle_05'), premultiplied: true },
}

const FRAME_SIZE = 256
const loading = new Map<string, Promise<Sheet>>()

/** Loads a sheet, or returns the one loaded earlier. Rejects if a file is missing. */
export function loadSheet(name: string): Promise<Sheet> {
  let sheet = loading.get(name)
  if (!sheet) {
    sheet = load(name)
    loading.set(name, sheet)
  }
  return sheet
}

async function load(name: string): Promise<Sheet> {
  const source = SHEETS[name]
  if (!source) throw new Error(`There is no sprite sheet named ${name}`)
  const { premultiplied = false } = source
  if ('file' in source) {
    const { file, columns, rows } = source
    const texture = prepare(await new TGALoader().loadAsync(urlOf(file)))
    const { width, height } = texture.image as { width: number; height: number }
    return { texture, columns, rows, aspect: width / columns / (height / rows), premultiplied }
  }
  const images = await Promise.all(
    source.images.map((file) => new THREE.ImageLoader().loadAsync(urlOf(file)).catch(() => {
      throw new Error(`Could not load ${file}`)
    })),
  )
  const columns = Math.ceil(Math.sqrt(images.length))
  const rows = Math.ceil(images.length / columns)
  const canvas = document.createElement('canvas')
  canvas.width = columns * FRAME_SIZE
  canvas.height = rows * FRAME_SIZE
  const context = canvas.getContext('2d')!
  // Repeats images in the cells left over, so that every frame has one.
  for (let i = 0; i < columns * rows; i++) {
    const image = images[i % images.length]
    const scale = FRAME_SIZE / Math.max(image.width, image.height)
    const width = image.width * scale
    const height = image.height * scale
    const x = (i % columns) * FRAME_SIZE + (FRAME_SIZE - width) / 2
    const y = Math.floor(i / columns) * FRAME_SIZE + (FRAME_SIZE - height) / 2
    context.drawImage(image, x, y, width, height)
  }
  return { texture: prepare(new THREE.CanvasTexture(canvas)), columns, rows, aspect: 1, premultiplied }
}

function urlOf(file: string): string {
  return encodeURI(`/kits/${file}`)
}

/** The shader converts colors itself, after undoing the multiplication by opacity. */
function prepare<T extends THREE.Texture>(texture: T): T {
  texture.colorSpace = THREE.NoColorSpace
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}
