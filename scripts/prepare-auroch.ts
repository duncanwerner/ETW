/**
 * Makes files that the game can use from the Auroch tank by MiaCat Studios, whose
 * license doesn't allow passing on the originals. See README.md. Can be run again
 * at any time, such as with another texture size:
 *
 *   npm run prepare-auroch -- path/to/Auroch_Free_Sample.zip [texture size]
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

const OUTPUT = join(import.meta.dirname, '../public/placeholder/auroch')
/** The most detailed one has 200,000 triangles, which is too many for a game like this. */
const LEVELS = [1, 2, 3]
const ATTRIBUTES = ['POSITION', 'NORMAL', 'TEXCOORD_0']
/** How dark the most hidden places get. */
const DARKEST = 0.35
/** How far colors are spread into the gaps between parts, in pixels. */
const SPREAD = 8

const [archive, sizeText = '2048'] = process.argv.slice(2)
const size = Number(sizeText)
if (!archive || ![256, 512, 1024, 2048, 4096].includes(size)) {
  console.error('Usage: npm run prepare-auroch -- path/to/Auroch_Free_Sample.zip [256|512|1024|2048|4096]')
  process.exit(1)
}

mkdirSync(OUTPUT, { recursive: true })
await Promise.all([writeColors(), writeTeamMask()])
for (const level of LEVELS) write(`lod${level}.glb`, slim(extract(`GLB/Auroch_LOD${level}.glb`)))
write('LICENSE.txt', extract('LICENSE.txt'))

function extract(path: string): Buffer {
  return execFileSync('unzip', ['-p', archive, `./${path}`], { maxBuffer: 2 ** 30 })
}

function write(name: string, data: Uint8Array): void {
  writeFileSync(join(OUTPUT, name), data)
  console.log(`${name}: ${Math.ceil(data.length / 1024).toLocaleString('en')} KB`)
}

/** Shrinks the colors, with the shade of corners and gaps worked into them. */
async function writeColors(): Promise<void> {
  const [colors, shade] = await Promise.all([
    sharp(extract('Textures/Auroch_Albedo.png')).removeAlpha().raw().toBuffer({ resolveWithObject: true }),
    sharp(extract('Textures/Auroch_AO.png')).extractChannel(0).raw().toBuffer(),
  ])
  const from = colors.info.width
  const step = from / size
  const pixels = new Uint8Array(size * size * 3)
  const isFilled = new Uint8Array(size * size)
  for (let i = 0; i < size * size; i++) {
    const sum = [0, 0, 0]
    let count = 0
    for (let y = 0; y < step; y++) {
      for (let x = 0; x < step; x++) {
        const source = (Math.floor(i / size) * step + y) * from + (i % size) * step + x
        const color = colors.data.subarray(source * 3, source * 3 + 3)
        // Black is the space between parts. Leave it out, or it would show as dark seams.
        if (Math.max(...color) < 4) continue
        const light = DARKEST + (1 - DARKEST) * (shade[source] / 255)
        for (let channel = 0; channel < 3; channel++) sum[channel] += color[channel] * light
        count++
      }
    }
    if (!count) continue
    isFilled[i] = 1
    for (let channel = 0; channel < 3; channel++) pixels[i * 3 + channel] = sum[channel] / count
  }
  spread(pixels, isFilled)
  write('color.png', await sharp(pixels, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer())
}

/** Continues the colors into the gaps, for the smaller versions that the GPU makes of the texture. */
function spread(pixels: Uint8Array, isFilled: Uint8Array): void {
  for (let pass = 0; pass < SPREAD; pass++) {
    const before = isFilled.slice()
    for (let i = 0; i < before.length; i++) {
      if (before[i]) continue
      const x = i % size
      const neighbor = [x > 0 && i - 1, x < size - 1 && i + 1, i - size, i + size]
        .find((other) => other !== false && before[other])
      if (neighbor === undefined || neighbor === false) continue
      pixels.copyWithin(i * 3, neighbor * 3, neighbor * 3 + 3)
      isFilled[i] = 1
    }
  }
}

/** Says where the color of the team goes. */
async function writeTeamMask(): Promise<void> {
  const mask = sharp(extract('Textures/Auroch_Team.png')).extractChannel(0).resize(size / 2)
  write('team.png', await mask.png().toBuffer())
}

interface Gltf {
  nodes: unknown[]
  meshes: { primitives: { attributes: Record<string, number>; indices: number; material?: number }[] }[]
  accessors: { bufferView: number }[]
  bufferViews: { byteOffset?: number; byteLength: number }[]
  [other: string]: unknown
}

/**
 * Leaves out the textures, which are the same in every file, the animation and what
 * is only needed for a normal map. Keeps the parts apart, so that the turret can turn.
 */
function slim(glb: Buffer): Buffer {
  const jsonLength = glb.readUInt32LE(12)
  const gltf: Gltf = JSON.parse(glb.toString('utf8', 20, 20 + jsonLength))
  const binary = glb.subarray(28 + jsonLength)

  const accessors: Gltf['accessors'] = []
  const bufferViews: Gltf['bufferViews'] = []
  const chunks: Buffer[] = []
  let length = 0
  const keptViews = new Map<number, number>()
  const keptAccessors = new Map<number, number>()
  const keep = (index: number): number => {
    const known = keptAccessors.get(index)
    if (known !== undefined) return known
    const accessor = gltf.accessors[index]
    let view = keptViews.get(accessor.bufferView)
    if (view === undefined) {
      const source = gltf.bufferViews[accessor.bufferView]
      const start = source.byteOffset ?? 0
      const data = pad(binary.subarray(start, start + source.byteLength), 0)
      view = bufferViews.push({ ...source, byteOffset: length }) - 1
      keptViews.set(accessor.bufferView, view)
      chunks.push(data)
      length += data.length
    }
    const kept = accessors.push({ ...accessor, bufferView: view }) - 1
    keptAccessors.set(index, kept)
    return kept
  }
  const meshes = gltf.meshes.map((mesh) => ({
    ...mesh,
    primitives: mesh.primitives.map(({ attributes, indices }) => ({
      attributes: Object.fromEntries(ATTRIBUTES.map((name) => [name, keep(attributes[name])])),
      indices: keep(indices),
    })),
  }))

  const { asset, scene, scenes, nodes } = gltf
  const slimmed = { asset, scene, scenes, nodes, meshes, accessors, bufferViews, buffers: [{ byteLength: length }] }
  const json = pad(Buffer.from(JSON.stringify(slimmed)), 0x20)
  const header = Buffer.from('glTF\x02\0\0\0\0\0\0\0', 'latin1')
  header.writeUInt32LE(header.length + 8 + json.length + 8 + length, 8)
  return Buffer.concat([header, chunkHeader(json.length, 'JSON'), json, chunkHeader(length, 'BIN\0'), ...chunks])
}

function chunkHeader(length: number, type: string): Buffer {
  const header = Buffer.alloc(8)
  header.writeUInt32LE(length)
  header.write(type, 4, 'latin1')
  return header
}

/** Chunks and the data in them start at multiples of 4 bytes. */
function pad(data: Buffer, filler: number): Buffer {
  return Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4, filler)])
}
