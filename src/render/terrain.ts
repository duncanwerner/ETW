import * as THREE from 'three'
import { CHUNK_SIZE, type Heightmap } from '../world/heightmap.ts'
import { BRUSH_OUTLINE_GLSL, type BrushOutline } from './brush-outline.ts'
import { GROUND_OVERLAY_GLSL, type GroundOverlay } from './ground-overlay.ts'
import { setFrustum } from './frustum.ts'
import { GROUND_SURFACE_GLSL } from './ground-surface.ts'
import { groundTextures } from './ground-textures.ts'
import { LAMP_LIGHT_GLSL } from './lamp-light.ts'
import { HEIGHT_GLSL } from './height-texture.ts'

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
 * Draws a heightmap as instances of one flat chunk grid, displaced in the
 * vertex shader. Only chunks in view are submitted, in a single draw call. The
 * shadow map gets one more, which adds chunks that cast shadows into view.
 */
export class Terrain {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshPhongMaterial>
  readonly chunkCount: number
  private readonly contours = { value: false }
  private readonly origins: THREE.InstancedBufferAttribute
  private readonly heightmap: Heightmap
  private readonly chunks: { x: number; z: number; index: number }[] = []
  private readonly box = new THREE.Box3()
  private readonly viewFrustum = new THREE.Frustum()
  private readonly shadowFrustum = new THREE.Frustum()
  private visible = 0
  /** Visible chunks plus those that only cast shadows. */
  private total = 0

  constructor(
    heightmap: Heightmap,
    textures: TerrainTextures,
    brushOutline: BrushOutline,
    groundOverlay: GroundOverlay,
  ) {
    this.heightmap = heightmap
    for (let cz = 0; cz < heightmap.chunksZ; cz++) {
      for (let cx = 0; cx < heightmap.chunksX; cx++) {
        if (!heightmap.hasChunk(cx, cz)) continue
        const index = cz * heightmap.chunksX + cx
        this.chunks.push({ x: cx * CHUNK_SIZE, z: cz * CHUNK_SIZE, index })
      }
    }
    this.chunkCount = this.chunks.length

    const geometry = createChunkGeometry()
    this.origins = new THREE.InstancedBufferAttribute(new Float32Array(this.chunkCount * 2), 2)
    this.origins.setUsage(THREE.DynamicDrawUsage)
    geometry.setAttribute('chunkOrigin', this.origins)

    this.mesh = new THREE.Mesh(
      geometry,
      createTerrainMaterial(textures, this.contours, brushOutline, groundOverlay),
    )
    // Culling happens per chunk in update().
    this.mesh.frustumCulled = false
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
    this.mesh.customDepthMaterial = createTerrainDepthMaterial(textures.heights)
    // Chunks that only cast shadows come last, and are left out of the view.
    this.mesh.onBeforeShadow = () => (geometry.instanceCount = this.total)
    this.mesh.onAfterShadow = () => (geometry.instanceCount = this.visible)
  }

  get visibleChunks(): number {
    return this.visible
  }

  set showContours(show: boolean) {
    this.contours.value = show
  }

  /** Selects the chunks to draw. Expects the cameras' matrices to be current. */
  update(camera: THREE.Camera, shadowCamera: THREE.Camera): void {
    setFrustum(this.viewFrustum, camera)
    setFrustum(this.shadowFrustum, shadowCamera)
    const casters: number[] = []
    let count = 0
    const { chunkMin, chunkMax } = this.heightmap
    for (const { x, z, index } of this.chunks) {
      this.box.min.set(x, chunkMin[index], z)
      this.box.max.set(x + CHUNK_SIZE, chunkMax[index], z + CHUNK_SIZE)
      if (this.viewFrustum.intersectsBox(this.box)) this.origins.setXY(count++, x, z)
      else if (this.shadowFrustum.intersectsBox(this.box)) casters.push(x, z)
    }
    this.visible = count
    for (let i = 0; i < casters.length; i += 2) {
      this.origins.setXY(count++, casters[i], casters[i + 1])
    }
    this.total = count
    this.mesh.geometry.instanceCount = this.visible
    this.origins.needsUpdate = true
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.mesh.customDepthMaterial?.dispose()
  }
}

function createChunkGeometry(): THREE.InstancedBufferGeometry {
  const side = CHUNK_SIZE + 1
  const positions = new Float32Array(side * side * 3)
  const normals = new Float32Array(side * side * 3)
  for (let z = 0, i = 0; z < side; z++) {
    for (let x = 0; x < side; x++, i += 3) {
      positions[i] = x
      positions[i + 2] = z
      normals[i + 1] = 1
    }
  }
  const indices = new Uint16Array(CHUNK_SIZE * CHUNK_SIZE * 6)
  for (let z = 0, i = 0; z < CHUNK_SIZE; z++) {
    for (let x = 0; x < CHUNK_SIZE; x++) {
      const a = z * side + x
      const b = a + 1
      const c = a + side
      const d = c + 1
      // Heightmap.heightAt() relies on quads being split along b-c.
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

/** A standard lit material with displacement and generated ground detail. */
function createTerrainMaterial(
  { heights, scorch, paths }: TerrainTextures,
  showContours: THREE.IUniform<boolean>,
  brushOutline: BrushOutline,
  groundOverlay: GroundOverlay,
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
    Object.assign(shader.uniforms, brushOutline.uniforms, groundOverlay.uniforms)

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        attribute vec2 chunkOrigin;
        varying vec3 vGround; // height, then horizontal part of the normal
        varying vec2 vPosition;
        ${HEIGHT_GLSL}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
        vec2 ground = chunkOrigin + position.xz;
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
        attribute vec2 chunkOrigin;
        ${HEIGHT_GLSL}`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        vec2 ground = chunkOrigin + position.xz;
        vec3 transformed = vec3(ground.x, heightAt(ivec2(ground)), ground.y);`,
      )
  }
  return material
}
