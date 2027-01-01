import * as THREE from 'three'
import { sampleCurve, type Color, type Curve, type Effect, type Particle } from './effect.ts'
import type { Sheet } from './sheets.ts'

/** Limited by the textures that one shader can use. Browsers guarantee 16. */
export const MAX_SHEETS = 12

const WHITE: Color = [1, 1, 1]
const UNLIT: Curve = [[0, 0]]
/** Four numbers per particle in each. */
const ATTRIBUTES = ['placement', 'tint', 'look', 'sprite'] as const
/** Loops at least this fast look smooth without blending their frames. */
const SMOOTH_FRAME_RATE = 24

/**
 * Draws the particles of all effects in one call, farthest first, so that smoke
 * and fire cover each other correctly whichever sheet they come from.
 */
export class ParticleRenderer {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  /** How many particles were drawn last. */
  count = 0
  private readonly sheets = new Map<string, { index: number; sheet: Sheet }>()
  private arrays!: Record<(typeof ATTRIBUTES)[number], Float32Array<ArrayBuffer>>
  private capacity = 0
  private readonly order: { particle: Particle; depth: number }[] = []
  private readonly forward = new THREE.Vector3()

  constructor() {
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        sheets: { value: [new THREE.Texture()] },
        layouts: { value: [new THREE.Vector4(1, 1, 1, 0)] },
        sceneLight: { value: new THREE.Color(1, 1, 1) },
      },
      defines: { SHEETS: 1 },
      vertexShader: VERTEX_SHADER,
      fragmentShader: fragmentShader(1),
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      side: THREE.DoubleSide,
    })
    this.mesh = new THREE.Mesh(new THREE.InstancedBufferGeometry(), material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 10
    this.reserve(256)
  }

  /**
   * Chooses the sheets that are available. Particles that use others aren't
   * drawn. This compiles the shader again, so set all sheets at once.
   */
  setSheets(sheets: ReadonlyMap<string, Sheet>): void {
    if (sheets.size > MAX_SHEETS) throw new Error('Too many sprite sheets')
    this.sheets.clear()
    if (sheets.size === 0) return
    for (const [name, sheet] of sheets) this.sheets.set(name, { index: this.sheets.size, sheet })
    const { material } = this.mesh
    const all = [...sheets.values()]
    material.uniforms.sheets.value = all.map(({ texture }) => texture)
    material.uniforms.layouts.value = all.map(
      ({ columns, rows, aspect, premultiplied }) =>
        new THREE.Vector4(columns, rows, aspect, premultiplied ? 1 : 0),
    )
    material.defines.SHEETS = all.length
    material.fragmentShader = fragmentShader(all.length)
    material.needsUpdate = true
  }

  /** Sets the light that falls on smoke, as the color of a white surface. */
  setLight(light: THREE.Color): void {
    this.mesh.material.uniforms.sceneLight.value.copy(light)
  }

  /** Call before drawing, with the camera's matrices up to date. */
  update(effects: Iterable<Effect>, camera: THREE.Camera): void {
    const { order, forward } = this
    camera.getWorldDirection(forward)
    let count = 0
    for (const { particles } of effects) {
      for (const particle of particles) {
        if (particle.sheet !== undefined && !this.sheets.has(particle.sheet)) continue
        const depth = particle.x * forward.x + particle.y * forward.y + particle.z * forward.z
        const entry = order[count]
        if (entry) {
          entry.particle = particle
          entry.depth = depth
        } else order.push({ particle, depth })
        count++
      }
    }
    order.length = count
    order.sort((a, b) => b.depth - a.depth)
    if (count > this.capacity) this.reserve(Math.ceil(count * 1.5))
    for (let i = 0; i < count; i++) this.write(order[i].particle, i * 4)
    this.count = count
    const { geometry } = this.mesh
    geometry.instanceCount = count
    for (const name of ATTRIBUTES) {
      const attribute = geometry.getAttribute(name) as THREE.InstancedBufferAttribute
      attribute.clearUpdateRanges()
      attribute.addUpdateRange(0, count * 4)
      attribute.needsUpdate = true
    }
  }

  /** Leaves the textures, which are shared. */
  dispose(): void {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }

  private write(particle: Particle, offset: number): void {
    const { emitter, age, life } = particle
    const { placement, tint, look, sprite } = this.arrays
    const time = age / life

    placement[offset] = particle.x
    placement[offset + 1] = particle.y
    placement[offset + 2] = particle.z
    placement[offset + 3] = particle.size * (emitter.grow ? sampleCurve(emitter.grow, time) : 1)

    const { color = WHITE } = emitter
    const { endColor = color } = emitter
    for (let i = 0; i < 3; i++) tint[offset + i] = color[i] + (endColor[i] - color[i]) * time
    tint[offset + 3] = sampleCurve(emitter.opacity, time)

    look[offset] = particle.rotation
    look[offset + 2] = emitter.additive ?? 0
    look[offset + 3] = sampleCurve(emitter.glow ?? UNLIT, time)
    sprite[offset] = 0
    sprite[offset + 1] = emitter.standing ? 1 : 0
    // Only loops continue from their last frame to their first.
    sprite[offset + 2] = typeof emitter.frames === 'number' ? 1 : 0
    sprite[offset + 3] = emitter.ring ? sampleCurve(emitter.ring, time) : 0
    if (emitter.ring) {
      look[offset] = particle.slope?.x ?? 0
      look[offset + 1] = particle.slope?.z ?? 0
    }
    if (particle.sheet === undefined) return

    const { index, sheet } = this.sheets.get(particle.sheet)!
    const frames = sheet.columns * sheet.rows
    sprite[offset] = index
    if (emitter.frames === 'random') look[offset + 1] = Math.floor(particle.phase * frames)
    else if (emitter.frames === 'once') look[offset + 1] = Math.min(time * frames, frames - 1)
    else {
      const frame = (particle.phase * frames + age * emitter.frames) % frames
      // Whole frames save reading the texture twice.
      look[offset + 1] = emitter.frames >= SMOOTH_FRAME_RATE ? Math.floor(frame) : frame
    }
  }

  private reserve(capacity: number): void {
    this.capacity = capacity
    const geometry = new THREE.InstancedBufferGeometry()
    const corners = [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3))
    geometry.setIndex([0, 1, 2, 0, 2, 3])
    const arrays = ATTRIBUTES.map((name) => {
      const array = new Float32Array(capacity * 4)
      const attribute = new THREE.InstancedBufferAttribute(array, 4)
      attribute.setUsage(THREE.DynamicDrawUsage)
      geometry.setAttribute(name, attribute)
      return [name, array] as const
    })
    this.arrays = Object.fromEntries(arrays) as typeof this.arrays
    this.mesh.geometry.dispose()
    this.mesh.geometry = geometry
  }
}

const VERTEX_SHADER = /* glsl */ `
  // Position, size.
  in vec4 placement;
  // Color, opacity.
  in vec4 tint;
  // Rotation, frame, additive, glow. Rings have the slope of the ground in the first two.
  in vec4 look;
  // Sheet, standing, looping, ring thickness.
  in vec4 sprite;

  uniform vec4 layouts[SHEETS];

  out vec2 vCorner;
  out vec4 vTint;
  out vec3 vLook;
  flat out ivec2 vSprite;
  flat out float vRing;

  void main() {
    int sheet = int(sprite.x + 0.5);
    float size = placement.w;
    vCorner = position.xy + 0.5;
    vTint = tint;
    vLook = look.yzw;
    vSprite = ivec2(sheet, int(sprite.z + 0.5));
    vRing = sprite.w;
    if (vRing > 0.0) {
      // Along the ground, and raised a little to stay clear of bumps in it.
      vec2 outward = vec2(position.x, -position.y) * size;
      float height = 0.15 + 0.01 * size + dot(outward, look.xy);
      vec4 seen = viewMatrix * vec4(placement.xyz + vec3(outward.x, height, outward.y), 1.0);
      gl_Position = projectionMatrix * seen;
      // Compares depth as if it were closer, or bumps in the ground would cut pieces out.
      float nearer = min((1.0 + 0.06 * size) / max(-seen.z, 0.001), 0.9);
      vec4 shifted = projectionMatrix * vec4(seen.xyz * (1.0 - nearer), 1.0);
      gl_Position.z = shifted.z / shifted.w * gl_Position.w;
      return;
    }

    vec2 corner = position.xy;
    corner.y += sprite.y * 0.5;
    corner.x *= layouts[sheet].z;
    float c = cos(look.x);
    float s = sin(look.x);
    corner = mat2(c, s, -s, c) * corner;

    vec4 center = viewMatrix * vec4(placement.xyz, 1.0);
    vec4 view = center;
    view.xy += corner * size;
    gl_Position = projectionMatrix * view;
    // Compares depth as if the sprite were closer by half its size. Otherwise
    // the ground would cut it off in a straight line.
    float pull = min(size * 0.5 / max(-view.z, 0.001), 0.9);
    vec4 closer = projectionMatrix * vec4(view.xyz * (1.0 - pull), 1.0);
    gl_Position.z = closer.z / closer.w * gl_Position.w;
  }
`

/** Covers only the sheets in use, since graphics drivers may read all of them every time. */
const fragmentShader = (sheetCount: number) => /* glsl */ `
  uniform sampler2D sheets[SHEETS];
  uniform vec4 layouts[SHEETS];
  uniform vec3 sceneLight;

  in vec2 vCorner;
  in vec4 vTint;
  // Frame, additive, glow.
  in vec3 vLook;
  flat in ivec2 vSprite;
  flat in float vRing;

  out vec4 color;

  vec4 sampleSheet(int sheet, vec2 uv, vec2 dx, vec2 dy) {
    ${Array.from(
      { length: sheetCount },
      (_, i) => `if (sheet == ${i}) return textureGrad(sheets[${i}], uv, dx, dy);`,
    ).join('\n    ')}
    return vec4(0.0);
  }

  vec4 sampleFrame(float frame, vec2 dx, vec2 dy) {
    vec4 grid = layouts[vSprite.x];
    // Keeps clear of the neighboring frames.
    vec2 corner = clamp(vCorner, 0.005, 0.995);
    vec2 cell = vec2(mod(frame, grid.x), floor(frame / grid.x));
    vec2 uv = vec2(cell.x + corner.x, grid.y - 1.0 - cell.y + corner.y) / grid.xy;
    return sampleSheet(vSprite.x, uv, dx, dy);
  }

  void main() {
    if (vRing > 0.0) {
      // Sharp on the outside, trailing off toward the center.
      float radius = length(vCorner - 0.5) * 2.0;
      float band = smoothstep(1.0 - vRing, 1.0, radius);
      float strength = band * band * smoothstep(1.0, 0.97, radius) * vTint.a;
      if (strength < 0.002) discard;
      vec3 light = vTint.rgb * mix(sceneLight, vec3(1.0), vLook.z);
      vec3 shown = linearToOutputTexel(vec4(light, 1.0)).rgb;
      color = vec4(shown * strength, strength * (1.0 - vLook.y));
      return;
    }
    vec4 grid = layouts[vSprite.x];
    vec2 dx = dFdx(vCorner) / grid.xy;
    vec2 dy = dFdy(vCorner) / grid.xy;
    float last = grid.x * grid.y - 1.0;
    // Interpolated values may fall just short of a whole frame.
    float position = vLook.x + 0.001;
    float frame = min(floor(position), last);
    float next = frame < last ? frame + 1.0 : (vSprite.y == 1 ? 0.0 : last);
    float between = fract(position);
    vec4 texel = sampleFrame(frame, dx, dy);
    if (between > 0.01) texel = mix(texel, sampleFrame(next, dx, dy), between);

    // Colors can be brighter than their opacity, in flames. The limit keeps the
    // rounding errors of nearly transparent pixels from lighting up.
    if (grid.w > 0.5) texel.rgb = min(texel.rgb / max(texel.a, 0.004), 1.6);
    vec3 surface = pow(texel.rgb, vec3(2.2)) * vTint.rgb;
    surface *= mix(sceneLight, vec3(1.0), vLook.z);
    // Drops the faintest pixels, which would show as a ring around bright sprites.
    float opacity = max(texel.a - 0.02, 0.0) / 0.98 * vTint.a;
    if (opacity < 0.002) discard;
    // The browser blends encoded colors, so encode before applying the opacity.
    vec3 encoded = linearToOutputTexel(vec4(surface, 1.0)).rgb;
    color = vec4(encoded * opacity, opacity * (1.0 - vLook.y));
  }
`
