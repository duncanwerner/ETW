import * as THREE from 'three'
import { BurningTree } from '../effects/burning-tree.ts'
import { EffectLights, lightOnSmoke } from '../effects/effect-lights.ts'
import { EFFECTS } from '../effects/effect-types.ts'
import type { Effect } from '../effects/effect.ts'
import { ParticleRenderer } from '../effects/particle-renderer.ts'
import { loadSheet, type Sheet } from '../effects/sheets.ts'
import { variationAt } from '../game/fires.ts'
import { burnStage } from '../world/burning.ts'
import type { EntityStore } from '../world/entities.ts'
import type { Heightmap } from '../world/heightmap.ts'
import type { Daylight } from './daylight.ts'
import type { EntityModel } from './entity-models.ts'

const TREE_FIRE = EFFECTS.tree.animated
/** In meters per second, toward the east. */
const WIND = { x: 1, z: 0 }
/** Fires closer to the camera than this, in meters, compete for lights as equals. */
const NEAR = 20

interface FireMap {
  heightmap: Heightmap
  entities: EntityStore
  /** Returns undefined while the model is loading. */
  modelOf: (type: string) => EntityModel | undefined
}

/**
 * Draws entities that are partly burned, with their flames, smoke and light.
 * EntityRenderer draws all others, including those that are burned out.
 */
export class FireRenderer {
  /** Hidden outside of games, because its lights cost time even without fires. */
  readonly group = new THREE.Group()
  private readonly particles = new ParticleRenderer()
  private readonly lights = new EffectLights()
  private map: FireMap | undefined
  /** By entity id. */
  private readonly trees = new Map<number, BurningTree>()
  /** What is left in the air of fires that are over. */
  private fading: Effect[] = []
  private sheetsRequested = false

  constructor() {
    this.group.visible = false
    this.group.add(this.particles.mesh, ...this.lights.lights)
  }

  setMap(map: FireMap | undefined): void {
    for (const id of [...this.trees.keys()]) this.removeTree(id)
    this.fading = []
    this.map = map
  }

  /** Prepares the next frame. Takes the seconds of game time that passed. */
  update(dt: number, camera: THREE.Camera, { direct, ambient }: Daylight): void {
    if (!this.group.visible || !this.map) return
    if (!this.sheetsRequested) void this.loadSheets()
    this.updateTrees(this.map, dt)
    for (const effect of this.fading) effect.update(dt, WIND)
    this.fading = this.fading.filter((effect) => !effect.finished)

    const effects = [...this.fading]
    for (const { effect } of this.trees.values()) effects.push(effect)
    const { x, y, z } = camera.position
    this.lights.update(
      effects,
      (effect) => 1 / Math.max(Math.hypot(effect.x - x, effect.y - y, effect.z - z), NEAR) ** 2,
    )
    this.particles.setLight(lightOnSmoke(direct, ambient))
    this.particles.update(effects, camera)
  }

  dispose(): void {
    this.setMap(undefined)
    this.particles.dispose()
  }

  private updateTrees(map: FireMap, dt: number): void {
    const { entities, heightmap } = map
    const { x, z, burnTime } = entities.fields
    const present = new Set<number>()
    for (let slot = 0; slot < entities.count; slot++) {
      if (burnStage(entities, slot) !== 'partly burned') continue
      const id = entities.idAt(slot)
      const tree = this.trees.get(id) ?? this.addTree(map, slot, id)
      if (!tree) continue
      present.add(id)
      tree.setGround(heightmap.heightAt(x[slot], z[slot]))
      tree.show(burnTime[slot], dt, WIND)
    }
    for (const [id, { effect }] of this.trees) {
      if (present.has(id)) continue
      effect.stop()
      this.fading.push(effect)
      this.removeTree(id)
    }
  }

  private addTree({ entities, heightmap, modelOf }: FireMap, slot: number, id: number): BurningTree | undefined {
    const model = modelOf(entities.types[entities.typeIndex[slot]])
    if (!model) return undefined
    const { fields } = entities
    const x = fields.x[slot]
    const z = fields.z[slot]
    const tree = new BurningTree(model, TREE_FIRE, { x, y: heightmap.heightAt(x, z), z }, {
      scale: fields.scale[slot],
      amount: 1,
      rotation: fields.rotation[slot],
      // Swapped, to be unrelated to how fast it burns.
      ignition: variationAt(z, x),
    })
    this.trees.set(id, tree)
    this.group.add(tree.object)
    return tree
  }

  private removeTree(id: number): void {
    const tree = this.trees.get(id)
    if (!tree) return
    this.group.remove(tree.object)
    tree.dispose()
    this.trees.delete(id)
  }

  private async loadSheets(): Promise<void> {
    this.sheetsRequested = true
    const loaded = new Map<string, Sheet>()
    const names = new Set(TREE_FIRE.emitters.flatMap(({ sheets }) => sheets))
    await Promise.all([...names].map(async (name) => {
      try {
        loaded.set(name, await loadSheet(name))
      } catch (error) {
        console.warn(`Fires are missing their "${name}" sprites. See README.md.`, error)
      }
    }))
    this.particles.setSheets(loaded)
  }
}
