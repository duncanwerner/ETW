import * as THREE from 'three'
import { CHUNK_SIZE, type Heightmap } from '../world/heightmap.ts'
import { BRUSH_OUTLINE_GLSL, type BrushOutline } from './brush-outline.ts'
import { CLOUD_SHADOW_GLSL, cloudedLights, type Clouds } from './clouds.ts'
import { GROUND_OVERLAY_GLSL, type GroundOverlay } from './ground-overlay.ts'
import { setFrustum } from './frustum.ts'
import { GROUND_SURFACE_GLSL } from './ground-surface.ts'
import { groundTextures } from './ground-textures.ts'
import { LAMP_LIGHT_GLSL } from './lamp-light.ts'
import { HEIGHT_GLSL } from './height-texture.ts'
import { TerrainLevels, type TerrainSpacing } from './terrain-levels.ts'

/** Height between contour lines in meters. Major lines are drawn heavier. */
const CONTOUR_MINOR = 5
const CONTOUR_MAJOR = 25

/** What is stored for the ground across a whole map. */
export interface TerrainTextures {
  heights: THREE.DataTexture
  scorch: THREE.DataTexture
  paths: THREE.DataTexture
}

/**
 * Draws a heightmap as instances of flat chunk grids, displaced in the vertex
 * shader. Only chunks in view are submitted, in one draw call for each level of
 * detail. The shadow map gets as many, which add chunks that cast shadows into
 * view.
 */
export class Terrain {
  readonly group = new THREE.Group()
  readonly chunkCount: number
  readonly levels: TerrainLevels
  private readonly contours = { value: false }
  private readonly heightmap: Heightmap
  private readonly chunks: { cx: number; cz: number; index: number }[] = []
  private readonly grids: Record<TerrainSpacing, ChunkGrid>
  private readonly box = new THREE.Box3()
  private readonly viewFrustum = new THREE.Frustum()
  private readonly shadowFrustum = new THREE.Frustum()
  private readonly material: THREE.Material
  private readonly depthMaterial: THREE.Material

  constructor(
    heightmap: Heightmap,
    textures: TerrainTextures,
    brushOutline: BrushOutline,
    groundOverlay: GroundOverlay,
    clouds: Clouds,
  ) {
    this.heightmap = heightmap
    this.levels = new TerrainLevels(heightmap)
    for (let cz = 0; cz < heightmap.chunksZ; cz++) {
      for (let cx = 0; cx < heightmap.chunksX; cx++) {
        if (heightmap.hasChunk(cx, cz)) this.chunks.push({ cx, cz, index: cz * heightmap.chunksX + cx })
      }
    }
    this.chunkCount = this.chunks.length
    this.material = createTerrainMaterial(textures, this.contours, brushOutline, groundOverlay, clouds)
    // At the same level of detail, or the ground would cast shadows on itself.
    this.depthMaterial = createTerrainDepthMaterial(textures.heights)
    const grid = (spacing: TerrainSpacing) =>
      new ChunkGrid(spacing, this.chunkCount, this.material, this.depthMaterial)
    this.grids = { 1: grid(1), 2: grid(2), 4: grid(4) }
    for (const { mesh } of Object.values(this.grids)) this.group.add(mesh)
  }

  get visibleChunks(): number {
    return Object.values(this.grids).reduce((sum, { visible }) => sum + visible, 0)
  }

  set showContours(show: boolean) {
    this.contours.value = show
  }

  /**
   * Selects the chunks to draw, and how finely. Expects the cameras' matrices to
   * be current. Takes the height of a pixel as a share of its distance.
   */
  update(camera: THREE.Camera, shadowCamera: THREE.Camera, pixelSize: number): void {
    setFrustum(this.viewFrustum, camera)
    setFrustum(this.shadowFrustum, shadowCamera)
    this.levels.choose(camera.position, pixelSize)
    for (const grid of Object.values(this.grids)) grid.clear()
    const casters: { cx: number; cz: number }[] = []
    const { chunkMin, chunkMax } = this.heightmap
    for (const chunk of this.chunks) {
      const { cx, cz, index } = chunk
      this.box.min.set(cx * CHUNK_SIZE, chunkMin[index], cz * CHUNK_SIZE)
      this.box.max.set((cx + 1) * CHUNK_SIZE, chunkMax[index], (cz + 1) * CHUNK_SIZE)
      if (this.viewFrustum.intersectsBox(this.box)) this.add(chunk, true)
      else if (this.shadowFrustum.intersectsBox(this.box)) casters.push(chunk)
    }
    for (const chunk of casters) this.add(chunk, false)
    for (const grid of Object.values(this.grids)) grid.finish()
  }

  dispose(): void {
    for (const { mesh } of Object.values(this.grids)) mesh.geometry.dispose()
    this.material.dispose()
    this.depthMaterial.dispose()
  }

  private add({ cx, cz }: { cx: number; cz: number }, isVisible: boolean): void {
    this.grids[this.levels.spacingAt(cx, cz)].add(cx, cz, this.levels.edgesOf(cx, cz), isVisible)
  }
}

/** Draws the chunks that have one level of detail. */
class ChunkGrid {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>
  visible = 0
  /** Visible chunks plus those that only cast shadows. */
  private total = 0
  private readonly origins: THREE.InstancedBufferAttribute
  private readonly edges: THREE.InstancedBufferAttribute

  constructor(spacing: TerrainSpacing, maxCount: number, material: THREE.Material, depthMaterial: THREE.Material) {
    const geometry = createChunkGeometry(spacing)
    this.origins = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 2), 2)
    this.edges = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 4), 4)
    this.origins.setUsage(THREE.DynamicDrawUsage)
    this.edges.setUsage(THREE.DynamicDrawUsage)
    geometry.setAttribute('chunkOrigin', this.origins)
    geometry.setAttribute('edgeSpacing', this.edges)
    this.mesh = new THREE.Mesh(geometry, material)
    // Culling happens per chunk in Terrain.update().
    this.mesh.frustumCulled = false
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
    this.mesh.customDepthMaterial = depthMaterial
    // Chunks that only cast shadows come last, and are left out of the view.
    this.mesh.onBeforeShadow = () => (geometry.instanceCount = this.total)
    this.mesh.onAfterShadow = () => (geometry.instanceCount = this.visible)
  }

  clear(): void {
    this.visible = this.total = 0
  }

  /** Visible chunks must be added first. */
  add(cx: number, cz: number, edges: [number, number, number, number], isVisible: boolean): void {
    this.origins.setXY(this.total, cx * CHUNK_SIZE, cz * CHUNK_SIZE)
    this.edges.setXYZW(this.total, ...edges)
    this.total++
    if (isVisible) this.visible++
  }

  finish(): void {
    this.mesh.visible = this.total > 0
    this.mesh.geometry.instanceCount = this.visible
    this.origins.needsUpdate = this.edges.needsUpdate = true
  }
}

function createChunkGeometry(spacing: TerrainSpacing): THREE.InstancedBufferGeometry {
  const squares = CHUNK_SIZE / spacing
  const side = squares + 1
  const positions = new Float32Array(side * side * 3)
  const normals = new Float32Array(side * side * 3)
  for (let z = 0, i = 0; z < side; z++) {
    for (let x = 0; x < side; x++, i += 3) {
      positions[i] = x * spacing
      positions[i + 2] = z * spacing
      normals[i + 1] = 1
    }
  }
  const indices = new Uint16Array(squares * squares * 6)
  for (let z = 0, i = 0; z < squares; z++) {
    for (let x = 0; x < squares; x++) {
      const a = z * side + x
      const b = a + 1
      const c = a + side
      const d = c + 1
      // Heightmap.heightAt() and coarseError() rely on quads being split along b-c.
      indices.set([a, c, b, b, c, d], i)
      i += 6
    }
  }
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  // The shader calculates its own, but three.js only offsets shadows along the
  // normal if the geometry has some.
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.instanceCount = 0
  return geometry
}

/**
 * Finds where a corner of the mesh is on the map. On an edge shared with a
 * coarser chunk, corners that the other lacks move onto ones that it has. Both
 * then have the same edge, without gaps.
 */
const CHUNK_GLSL = /* glsl */ `
  attribute vec2 chunkOrigin;
  attribute vec4 edgeSpacing; // west, east, north, south

  vec2 groundPosition() {
    const float size = ${CHUNK_SIZE.toFixed(1)};
    vec2 p = position.xz;
    if (position.x == 0.0) p.y -= mod(p.y, edgeSpacing.x);
    if (position.x == size) p.y -= mod(p.y, edgeSpacing.y);
    if (position.z == 0.0) p.x -= mod(p.x, edgeSpacing.z);
    if (position.z == size) p.x -= mod(p.x, edgeSpacing.w);
    return chunkOrigin + p;
  }
`

/** A standard lit material with displacement and generated ground detail. */
function createTerrainMaterial(
  { heights, scorch, paths }: TerrainTextures,
  showContours: THREE.IUniform<boolean>,
  brushOutline: BrushOutline,
  groundOverlay: GroundOverlay,
  clouds: Clouds,
): THREE.MeshPhongMaterial {
  const material = new THREE.MeshPhongMaterial({ specular: 0x777777, shininess: 24 })
  const { noise, bumps } = groundTextures()
  material.onBeforeCompile = (shader) => {
    shader.uniforms.heightTexture = { value: heights }
    shader.uniforms.scorch = { value: scorch }
    shader.uniforms.paths = { value: paths }
    shader.uniforms.showContours = showContours
    shader.uniforms.groundNoise = { value: noise }
    shader.uniforms.groundBumps = { value: bumps }
    Object.assign(shader.uniforms, brushOutline.uniforms, groundOverlay.uniforms, clouds.uniforms)

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${CHUNK_GLSL}
        varying vec3 vGround; // height, then horizontal part of the normal
        varying vec2 vPosition;
        ${HEIGHT_GLSL}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
        vec2 ground = groundPosition();
        ivec2 texel = ivec2(ground);
        vec3 objectNormal = normalize(vec3(
          heightAt(texel - ivec2(1, 0)) - heightAt(texel + ivec2(1, 0)),
          2.0,
          heightAt(texel - ivec2(0, 1)) - heightAt(texel + ivec2(0, 1))
        ));`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        vec3 transformed = vec3(ground.x, heightAt(texel), ground.y);
        vGround = vec3(transformed.y, objectNormal.xz);
        vPosition = ground;`,
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform bool showContours;
        varying vec3 vGround;
        varying vec2 vPosition;
        ${BRUSH_OUTLINE_GLSL}
        ${GROUND_OVERLAY_GLSL}
        ${GROUND_SURFACE_GLSL}
        ${LAMP_LIGHT_GLSL}
        ${CLOUD_SHADOW_GLSL}

        // Coverage of lines at every multiple of interval, halfWidth in pixels.
        // Fades out where lines would be too close together to tell apart.
        float contour(float height, float heightPerPixel, float interval, float halfWidth) {
          float offset = abs(fract(height / interval - 0.5) - 0.5) * interval;
          float line = 1.0 - smoothstep(halfWidth - 0.5, halfWidth + 0.5, offset / heightPerPixel);
          return line * smoothstep(4.0, 10.0, interval / heightPerPixel);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        float steepness = length(vGround.yz);
        vec3 smoothNormal = vec3(vGround.y, sqrt(max(1.0 - steepness * steepness, 0.0)), vGround.z);
        GroundSurface surface = groundSurface(vec3(vPosition.x, vGround.x, vPosition.y), smoothNormal);
        diffuseColor.rgb = surface.color;

        diffuseColor.rgb = applyGroundOverlay(diffuseColor.rgb, vPosition);

        float heightPerPixel = max(fwidth(vGround.x), 1e-6);
        if (showContours) {
          float line = max(
            0.45 * contour(vGround.x, heightPerPixel, ${CONTOUR_MINOR.toFixed(1)}, 0.6),
            0.85 * contour(vGround.x, heightPerPixel, ${CONTOUR_MAJOR.toFixed(1)}, 1.1)
          );
          // Level ground lying exactly on a contour would otherwise fill in.
          line *= smoothstep(0.0, 0.02, steepness);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.02, 0.01), line);
        }
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), brushLine(vPosition));`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        'totalEmissiveRadiance += diffuseColor.rgb * lampLightAt(vPosition);',
      )
      .replace('#include <lights_fragment_begin>', cloudedLights('vec3(vPosition.x, vGround.x, vPosition.y)'))
      .replace('#include <specularmap_fragment>', 'float specularStrength = surface.shine;')
      .replace(
        '#include <normal_fragment_maps>',
        'normal = normalize((viewMatrix * vec4(surface.normal, 0.0)).xyz);',
      )
  }
  return material
}

/** Draws the terrain into the shadow map, displaced like the terrain itself. */
function createTerrainDepthMaterial(heightTexture: THREE.DataTexture): THREE.MeshDepthMaterial {
  const material = new THREE.MeshDepthMaterial()
  material.onBeforeCompile = (shader) => {
    shader.uniforms.heightTexture = { value: heightTexture }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${CHUNK_GLSL}
        ${HEIGHT_GLSL}`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        vec2 ground = groundPosition();
        vec3 transformed = vec3(ground.x, heightAt(ivec2(ground)), ground.y);`,
      )
  }
  return material
}
