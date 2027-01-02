export interface Asset {
  /** Path from the project root, such as /kits/auroch/GLB/Auroch_LOD0.glb. */
  path: string
  /** The path, escaped for use in a URL. */
  url: string
  name: string
  kit: string
  /** Groups related assets within a kit. */
  category: string
  kind: 'model' | 'image'
}

// Only the list of paths is used. In development, Vite serves the files as they
// are. The page isn't part of the production build.
const files = Object.keys(
  import.meta.glob(['/kits/**/*.{glb,gltf,png}', '!**/Textures/**']),
)
const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/'))
// Images next to .gltf files are the textures of those models.
const gltfFolders = new Set(files.filter((path) => path.endsWith('.gltf')).map(folderOf))
const paths = files.filter((path) => !path.endsWith('.png') || !gltfFolders.has(folderOf(path)))

export const ASSETS: readonly Asset[] = paths.map(describe).sort(
  (a, b) =>
    a.kit.localeCompare(b.kit) ||
    a.category.localeCompare(b.category) ||
    a.name.localeCompare(b.name, undefined, { numeric: true }),
)

export const KITS: readonly string[] = [...new Set(ASSETS.map((asset) => asset.kit))]

function describe(path: string): Asset {
  const [, , kit, ...rest] = path.split('/')
  const file = rest.pop() ?? ''
  const name = file.replace(/\.\w+$/, '')
  const kind = file.endsWith('.png') ? 'image' : 'model'
  // Names start with a category, as in "Rock_Medium_1". Some images are sorted into
  // folders instead, below one that only names the file format.
  const folder = kind === 'image' ? rest.slice(1).join(' / ') : ''
  const category = folder || name.split(/[_-]/)[0]
  return { path, url: encodeURI(path), name, kit, category, kind }
}
