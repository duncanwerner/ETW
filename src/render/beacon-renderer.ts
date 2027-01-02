import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Beacon, BeaconStore } from '../world/beacons.ts'
import { SEA_LEVEL, type Heightmap } from '../world/heightmap.ts'
import { teamColor } from './team-colors.ts'

const POLE_HEIGHT = 8
const COLUMNS = 12
const ROWS = 4

/** Outline of the cloth. Takes and returns shares of its length and of half its height. */
interface Cloth {
  length: number
  height: number
  /** How tall it is at a share of its length. */
  tall?: (along: number) => number
  /** How long it is at a height from -1 to 1. */
  long?: (up: number) => number
  isCheckered?: boolean
}

/** Each type has its own shape, to tell them apart. */
const CLOTHS: Record<string, Cloth> = {
  goal: { length: 4.5, height: 3, isCheckered: true },
  'spawn point': { length: 4.5, height: 2.6, tall: (along) => 1 - along },
  waypoint: { length: 3.6, height: 2, long: (up) => 0.6 + 0.4 * Math.abs(up) },
  'gather point': { length: 2.8, height: 2.8, tall: (along) => Math.sqrt(1 - (2 * along - 1) ** 2) },
}
const PLAIN: Cloth = { length: 3, height: 2 }

/** Flags nearer than this to the camera wave, and ones farther than the other are still. In meters. */
const WAVES_WITHIN = 150
const STILL_BEYOND = 220

/** Moves the cloth in waves that run away from the pole and grow on the way. */
const WAVE_GLSL = /* glsl */ `
  // Share of the length of the cloth, or below 0 on the pole.
  attribute float along;
  uniform float waveTime;
  uniform vec3 viewedFrom;

  // How far the cloth is to the side, and how steeply that changes along it.
  vec2 waveAt(vec3 p, float time) {
    float a = 1.7 * p.x - 4.2 * time;
    float b = 3.3 * p.x + 0.9 * p.y - 6.7 * time;
    return along * vec2(0.45 * sin(a) + 0.14 * sin(b), 0.76 * cos(a) + 0.46 * cos(b));
  }

  vec2 clothWave(vec3 p) {
    if (along < 0.0) return vec2(0.0);
    vec3 pole = instanceMatrix[3].xyz;
    // Neighbors aren't in step.
    float start = 0.37 * pole.x + 0.53 * pole.z;
    float moving = 1.0 - smoothstep(${WAVES_WITHIN.toFixed(1)}, ${STILL_BEYOND.toFixed(1)}, distance(pole, viewedFrom));
    vec2 still = waveAt(p, start);
    return moving > 0.0 ? mix(still, waveAt(p, start + waveTime), moving) : still;
  }
`

interface Batch {
  mesh: THREE.InstancedMesh
  /** The id of each instance. */
  ids: number[]
}

/** Draws beacons as flags in the colors of their teams, in one batch per type. */
export class BeaconRenderer {
  readonly group = new THREE.Group()
  private readonly heightmap: Heightmap
  private readonly beacons: BeaconStore
  private readonly material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })
  /** Draws the shadows, which wave too. */
  private readonly depthMaterial = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide })
  private readonly uniforms = { waveTime: { value: 0 }, viewedFrom: { value: new THREE.Vector3() } }
  private readonly batches = new Map<string, Batch>()
  /** The revision of the beacons that is drawn, or undefined when the ground changed. */
  private drawn: number | undefined

  constructor(heightmap: Heightmap, beacons: BeaconStore) {
    this.heightmap = heightmap
    this.beacons = beacons
    // Cloth lets light through, so it is as bright from behind. By default
    // three.js turns normals toward the camera, and one side would be dark.
    this.material.onBeforeCompile = (shader) => {
      this.addWaves(shader)
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;',
      )
    }
    this.depthMaterial.onBeforeCompile = (shader) => this.addWaves(shader)
  }

  /** Call when the ground changed. */
  invalidate(): void {
    this.drawn = undefined
  }

  /** Prepares the next frame, with the seconds since the last one. */
  update(dt: number, camera: THREE.Camera): void {
    this.uniforms.waveTime.value += dt
    // Shadows are drawn from the sun, so the shader can't tell by itself.
    this.uniforms.viewedFrom.value.copy(camera.position)
    if (this.drawn === this.beacons.revision) return
    this.drawn = this.beacons.revision
    const byType = new Map<string, [number, Readonly<Beacon>][]>()
    for (const type of this.batches.keys()) byType.set(type, [])
    for (const entry of this.beacons.entries()) {
      const others = byType.get(entry[1].type)
      if (others) others.push(entry)
      else byType.set(entry[1].type, [entry])
    }
    const matrix = new THREE.Matrix4()
    for (const [type, entries] of byType) {
      const batch = this.batchFor(type, entries.length)
      const { mesh } = batch
      batch.ids = entries.map(([id]) => id)
      mesh.count = entries.length
      mesh.visible = entries.length > 0
      entries.forEach(([, { team, x, z }], i) => {
        mesh.setMatrixAt(i, matrix.makeTranslation(x, Math.max(this.heightmap.heightAt(x, z), SEA_LEVEL), z))
        mesh.setColorAt(i, teamColor(team))
      })
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.boundingSphere = null // Measured again when it is next needed.
    }
  }

  /** Finds the first beacon that a ray hits. */
  pick(raycaster: THREE.Raycaster): { id: number; distance: number } | undefined {
    let nearest: { id: number; distance: number } | undefined
    for (const { mesh, ids } of this.batches.values()) {
      if (mesh.count === 0) continue
      const hits: THREE.Intersection[] = []
      mesh.raycast(raycaster, hits)
      for (const { distance, instanceId } of hits) {
        if (!nearest || distance < nearest.distance) nearest = { id: ids[instanceId!], distance }
      }
    }
    return nearest
  }

  dispose(): void {
    for (const { mesh } of this.batches.values()) {
      mesh.geometry.dispose()
      mesh.dispose()
    }
    this.material.dispose()
    this.depthMaterial.dispose()
  }

  private addWaves(shader: { vertexShader: string; uniforms: Record<string, THREE.IUniform> }): void {
    Object.assign(shader.uniforms, this.uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WAVE_GLSL}`)
      .replace(
        '#include <beginnormal_vertex>',
        // Mostly lit from above, with the waves still showing.
        /* glsl */ `#include <beginnormal_vertex>
        if (along >= 0.0) objectNormal = normalize(vec3(-0.5 * clothWave(position).y, 1.0, 0.5));`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        transformed.z += clothWave(position).x;`,
      )
  }

  private batchFor(type: string, count: number): Batch {
    const existing = this.batches.get(type)
    if (existing && existing.mesh.instanceMatrix.count >= count) return existing
    if (existing) {
      this.group.remove(existing.mesh)
      existing.mesh.dispose()
    }
    const geometry = existing?.mesh.geometry ?? flag(Object.hasOwn(CLOTHS, type) ? CLOTHS[type] : PLAIN)
    const mesh = new THREE.InstancedMesh(geometry, this.material, Math.max(16, count * 2))
    mesh.frustumCulled = false
    mesh.castShadow = mesh.receiveShadow = true
    mesh.customDepthMaterial = this.depthMaterial
    const batch: Batch = { mesh, ids: [] }
    this.batches.set(type, batch)
    this.group.add(mesh)
    return batch
  }
}

/** A pole on the origin with a cloth, which is flat until the shader makes waves. Shades are multiplied by the color of the team. */
function flag({ length, height, tall = () => 1, long = () => 1, isCheckered }: Cloth): THREE.BufferGeometry {
  const cloth = new THREE.PlaneGeometry(1, 1, COLUMNS, ROWS)
  const position = cloth.getAttribute('position')
  const alongs = new Float32Array(position.count)
  for (let i = 0; i < position.count; i++) {
    const along = position.getX(i) + 0.5
    const up = position.getY(i) * 2
    position.setXYZ(
      i,
      along * length * long(up),
      POLE_HEIGHT - height / 2 - 0.1 + (up * height * tall(along)) / 2,
      0,
    )
    alongs[i] = along
  }
  cloth.setAttribute('along', new THREE.BufferAttribute(alongs, 1))
  // Six vertices for each square, so that squares can differ.
  const squares = cloth.toNonIndexed()
  const shades = new Float32Array(squares.getAttribute('position').count * 3)
  for (let i = 0; i < shades.length / 3; i++) {
    const square = Math.floor(i / 6)
    const isDark = isCheckered && (Math.floor(square / COLUMNS) + Math.floor((square % COLUMNS) / 2)) % 2 === 1
    shades.fill(isDark ? 0.2 : 1, i * 3, i * 3 + 3)
  }
  squares.setAttribute('color', new THREE.BufferAttribute(shades, 3))

  const pole = new THREE.CylinderGeometry(0.1, 0.14, POLE_HEIGHT, 8).translate(0, POLE_HEIGHT / 2, 0).toNonIndexed()
  const poleShades = new Float32Array(pole.getAttribute('position').count * 3).fill(0.35)
  pole.setAttribute('color', new THREE.BufferAttribute(poleShades, 3))
  const none = new Float32Array(pole.getAttribute('position').count).fill(-1)
  pole.setAttribute('along', new THREE.BufferAttribute(none, 1))
  return mergeGeometries([squares, pole])
}
