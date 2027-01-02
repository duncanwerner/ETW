import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { SEA_LEVEL, type Heightmap } from '../world/heightmap.ts'
import { cornersOf, type Point, type ZoneStore } from '../world/zones.ts'
import { teamColor } from './team-colors.ts'

const HEIGHT = 5
const RADIUS = 0.25
const KNOB_RADIUS = 0.65

/** A zone that is still being drawn. */
export interface ZoneDraft {
  corners: readonly Point[]
  team: string
}

/** Draws a post at every corner of every zone, in the color of its team. */
export class ZonePosts {
  readonly group = new THREE.Group()
  private readonly heightmap: Heightmap
  private readonly zones: ZoneStore
  private readonly geometry = createPost()
  private readonly material = new THREE.MeshLambertMaterial()
  private mesh: THREE.InstancedMesh | undefined
  /** The corner that each post is for. Those of the draft come after these. */
  private posts: { id: number; corner: number }[] = []
  /** What is drawn. The revision is undefined when the ground changed. */
  private drawn: { revision?: number; corners?: readonly Point[]; team?: string } = {}

  constructor(heightmap: Heightmap, zones: ZoneStore) {
    this.heightmap = heightmap
    this.zones = zones
  }

  /** Call when the ground changed. */
  invalidate(): void {
    this.drawn = {}
  }

  /** Call every frame. */
  update({ corners, team }: ZoneDraft): void {
    const { drawn, zones, heightmap } = this
    if (drawn.revision === zones.revision && drawn.corners === corners && drawn.team === team) return
    this.drawn = { revision: zones.revision, corners, team }
    this.posts = []
    const places: (Point & { team: string })[] = []
    for (const [id, zone] of zones.entries()) {
      cornersOf(zone).forEach((at, corner) => {
        this.posts.push({ id, corner })
        places.push({ ...at, team: zone.team })
      })
    }
    for (const at of corners) places.push({ ...at, team })

    const mesh = this.meshFor(places.length)
    mesh.count = places.length
    mesh.visible = places.length > 0 // Drawing none would still take a draw call.
    const matrix = new THREE.Matrix4()
    places.forEach((at, i) => {
      const y = Math.max(heightmap.heightAt(at.x, at.z), SEA_LEVEL)
      mesh.setMatrixAt(i, matrix.makeTranslation(at.x, y, at.z))
      mesh.setColorAt(i, teamColor(at.team))
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.boundingSphere = null // Measured again when it is next needed.
  }

  /** Finds the first post of a finished zone that a ray hits. */
  pick(raycaster: THREE.Raycaster): { id: number; corner: number; distance: number } | undefined {
    const { mesh, posts } = this
    if (!mesh || posts.length === 0) return undefined
    const hits: THREE.Intersection[] = []
    mesh.raycast(raycaster, hits)
    let nearest: { id: number; corner: number; distance: number } | undefined
    for (const { distance, instanceId } of hits) {
      const post = posts[instanceId!]
      if (post && (!nearest || distance < nearest.distance)) nearest = { ...post, distance }
    }
    return nearest
  }

  dispose(): void {
    this.mesh?.dispose()
    this.geometry.dispose()
    this.material.dispose()
  }

  private meshFor(count: number): THREE.InstancedMesh {
    const { mesh: existing } = this
    if (existing && existing.instanceMatrix.count >= count) return existing
    if (existing) this.group.remove(existing)
    existing?.dispose()
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(32, count * 2))
    mesh.frustumCulled = false
    mesh.castShadow = mesh.receiveShadow = true
    this.mesh = mesh
    this.group.add(mesh)
    return mesh
  }
}

/** A pole with a knob on top, standing on the origin. */
function createPost(): THREE.BufferGeometry {
  // Starts below the ground, for slopes.
  const pole = new THREE.CylinderGeometry(RADIUS, RADIUS, HEIGHT + 1, 8).translate(0, (HEIGHT - 1) / 2, 0)
  const knob = new THREE.SphereGeometry(KNOB_RADIUS, 12, 8).translate(0, HEIGHT, 0)
  return mergeGeometries([pole, knob])
}
