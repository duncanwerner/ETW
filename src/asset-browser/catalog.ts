export interface Asset {
  /** Path from the project root, such as /kits/nature-kit/…/tree_oak.glb. */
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
const paths = Object.keys(import.meta.glob(['/kits/**/*.glb', '/kits/**/*.png', '!**/Textures/**']))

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
  const kind = file.endsWith('.glb') ? 'model' : 'image'
  // Names start with a category, as in "tree_oak". Some images are sorted into
  // folders instead, below one that only names the file format.
  const folder = kind === 'image' ? rest.slice(1).join(' / ') : ''
  const category = folder || name.split(/[_-]/)[0]
  return { path, url: encodeURI(path), name, kit, category, kind }
}
