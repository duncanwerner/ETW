import * as THREE from 'three'
import { CHUNK_SIZE, SEA_LEVEL, type Heightmap } from '../world/heightmap.ts'
import { BRUSH_OUTLINE_GLSL, type BrushOutline } from './brush-outline.ts'
import { CLOUD_SHADOW_GLSL, cloudedLights, type Clouds } from './clouds.ts'
import { GROUND_OVERLAY_GLSL, type GroundOverlay } from './ground-overlay.ts'
import { HEIGHT_GLSL } from './height-texture.ts'

/**
 * A flat water surface at sea level, hidden wherever the ground is higher.
 * It is tinted by depth and fades out at the shore.
 */
export class Sea {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhongMaterial>
  private readonly time = { value: 0 }

  constructor(
    heightmap: Heightmap,
    heightTexture: THREE.DataTexture,
    brushOutline: BrushOutline,
    groundOverlay: GroundOverlay,
    clouds: Clouds,
  ) {
    this.mesh = new THREE.Mesh(
      createSeaGeometry(heightmap),
      createSeaMaterial(heightTexture, this.time, brushOutline, groundOverlay, clouds),
    )
    this.mesh.position.y = SEA_LEVEL
    this.mesh.receiveShadow = true
  }

  update(dt: number): void {
    this.time.value += dt
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}

/**
 * One quad per chunk. Includes chunks that are entirely dry, because editing
 * could dig any of them below sea level.
 */
function createSeaGeometry(heightmap: Heightmap): THREE.BufferGeometry {
  const positions: number[] = []
  const indices: number[] = []
  for (let cz = 0; cz < heightmap.chunksZ; cz++) {
    for (let cx = 0; cx < heightmap.chunksX; cx++) {
      if (!heightmap.hasChunk(cx, cz)) continue
      const x = cx * CHUNK_SIZE
      const z = cz * CHUNK_SIZE
      const a = positions.length / 3
      positions.push(x, 0, z, x + CHUNK_SIZE, 0, z)
      positions.push(x, 0, z + CHUNK_SIZE, x + CHUNK_SIZE, 0, z + CHUNK_SIZE)
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  // The shader calculates its own, but three.js only offsets shadows along the
  // normal if the geometry has some.
  const normals = positions.map((_, i) => (i % 3 === 1 ? 1 : 0))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setIndex(indices)
  return geometry
}

function createSeaMaterial(
  heightTexture: THREE.DataTexture,
  time: THREE.IUniform<number>,
  brushOutline: BrushOutline,
  groundOverlay: GroundOverlay,
  clouds: Clouds,
): THREE.MeshPhongMaterial {
  const material = new THREE.MeshPhongMaterial({
    specular: 0x23282b,
    shininess: 60,
    transparent: true,
    depthWrite: false,
  })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.heightTexture = { value: heightTexture }
    shader.uniforms.time = time
    Object.assign(shader.uniforms, brushOutline.uniforms, groundOverlay.uniforms, clouds.uniforms)

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec2 vGround;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vGround = position.xz;`,
      )
      // The sea is flat; the fragment shader supplies the waves.
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec2 vGround;
        uniform float time;
        ${HEIGHT_GLSL}
        ${BRUSH_OUTLINE_GLSL}
        ${GROUND_OVERLAY_GLSL}
        ${CLOUD_SHADOW_GLSL}

        float smoothHeightAt(vec2 p) {
          ivec2 i = ivec2(floor(p));
          vec2 f = p - vec2(i);
          return mix(
            mix(heightAt(i), heightAt(i + ivec2(1, 0)), f.x),
            mix(heightAt(i + ivec2(0, 1)), heightAt(i + ivec2(1, 1)), f.x),
            f.y
          );
        }

        // Slope of one travelling wave. Fades out once it is only a few
        // pixels long, where it would shimmer.
        vec2 waveSlope(vec2 p, vec2 direction, float wavelength, float speed, float steepness, float metersPerPixel) {
          float k = 6.2831853 / wavelength;
          float visible = 1.0 - smoothstep(wavelength * 0.1, wavelength * 0.3, metersPerPixel);
          return direction * cos(k * (dot(direction, p) - speed * time)) * steepness * visible;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        float depth = max(${SEA_LEVEL.toFixed(1)} - smoothHeightAt(vGround), 0.0);
        diffuseColor.rgb = mix(vec3(0.05, 0.24, 0.26), vec3(0.01, 0.06, 0.13), smoothstep(0.0, 18.0, depth));
        diffuseColor.a = 0.94 * (1.0 - exp(-0.45 * depth));
        // The ground's overlay and brush outline show through shallow water.
        // Where the water hides them, draw them on the surface instead.
        diffuseColor.rgb = applyGroundOverlay(diffuseColor.rgb, vGround);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), brushLine(vGround));`,
      )
      .replace(
        '#include <lights_fragment_begin>',
        cloudedLights(`vec3(vGround.x, ${SEA_LEVEL.toFixed(1)}, vGround.y)`),
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        vec2 groundX = dFdx(vGround);
        vec2 groundY = dFdy(vGround);
        float metersPerPixel = max(length(groundX), length(groundY));
        // Bend the waves, or straight crests crossing each other look woven.
        vec2 p = vGround
          + 5.0 * sin(vGround.yx * vec2(0.071, 0.083) + time * vec2(0.13, 0.11))
          + 1.7 * sin(vGround.yx * vec2(0.23, 0.19) - time * vec2(0.21, 0.17));
        vec2 slope = waveSlope(p, vec2(0.94, 0.34), 23.0, 3.1, 0.035, metersPerPixel)
          + waveSlope(p, vec2(-0.42, 0.91), 14.3, 2.5, 0.035, metersPerPixel)
          + waveSlope(p, vec2(0.67, -0.74), 7.9, 1.9, 0.04, metersPerPixel)
          + waveSlope(p, vec2(-0.98, -0.21), 4.7, 1.4, 0.04, metersPerPixel)
          + waveSlope(p, vec2(0.17, 0.985), 2.9, 1.1, 0.04, metersPerPixel);
        normal = normalize((viewMatrix * vec4(-slope.x, 1.0, -slope.y, 0.0)).xyz);`,
      )
  }
  return material
}
