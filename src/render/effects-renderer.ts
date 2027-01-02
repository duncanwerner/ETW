import * as THREE from 'three'
import { BurningTree } from '../effects/burning-tree.ts'
import { EffectLights, lightOnSmoke } from '../effects/effect-lights.ts'
import { EFFECTS } from '../effects/effect-types.ts'
import { Effect, type EffectType } from '../effects/effect.ts'
import { strike, type Lightning } from '../effects/lightning.ts'
import { ParticleRenderer } from '../effects/particle-renderer.ts'
import { loadSheet, type Sheet } from '../effects/sheets.ts'
import { variationAt } from '../game/fires.ts'
import { burnStage } from '../world/burning.ts'
import type { EntityStore } from '../world/entities.ts'
import { SEA_LEVEL, type Heightmap } from '../world/heightmap.ts'
import { CLOUD_HEIGHT } from './clouds.ts'
import type { Daylight } from './daylight.ts'
import type { EntityModel } from './entity-models.ts'

const TREE_FIRE = EFFECTS.tree.animated
const EXPLOSION = EFFECTS.explosion.animated
/** Uses the same sprites as the explosion. */
const LIGHTNING = EFFECTS.lightning.animated
/** How far the shock ring of the explosion goes at scale 1, in meters. */
const EXPLOSION_RADIUS = 9
/** In meters per second, toward the east. */
const WIND = { x: 1, z: 0 }
/** Fires closer to the camera than this, in meters, compete for lights as equals. */
const NEAR = 20

interface EffectsMap {
  heightmap: Heightmap
  entities: EntityStore
  /** Returns undefined while the model is loading. */
  modelOf: (type: string) => EntityModel | undefined
}

/**
 * Draws explosions, lightning, and entities that are partly burned, with their flames, smoke
 * and light. EntityRenderer draws all other entities, including burned out ones.
 */
export class EffectsRenderer {
  /** Hidden outside of games, because its lights cost time even without effects. */
  readonly group = new THREE.Group()
  private readonly particles = new ParticleRenderer()
  private readonly lights = new EffectLights()
  private map: EffectsMap | undefined
  /** By entity id. */
  private readonly trees = new Map<number, BurningTree>()
  /** Explosions, and what is left in the air of fires that are over. */
  private loose: Effect[] = []
  private bolts: Lightning[] = []
  private sheetsRequested = false

  constructor() {
    this.group.visible = false
    this.group.add(this.particles.mesh, ...this.lights.lights)
  }

  setMap(map: EffectsMap | undefined): void {
    for (const id of [...this.trees.keys()]) this.removeTree(id)
    this.loose = []
    this.removeBolts(() => true)
    this.map = map
  }

  /** Shows an explosion whose blast reaches a radius in meters. */
  explode(x: number, z: number, radius: number): void {
    this.startBlast(EXPLOSION, x, z, radius)
  }

  /** Shows a bolt of lightning that causes such an explosion. */
  strike(x: number, z: number, radius: number): void {
    const blast = this.startBlast(LIGHTNING, x, z, radius)
    if (!blast) return
    const bolt = strike(blast, CLOUD_HEIGHT, 1, blast.options.scale)
    this.bolts.push(bolt)
    this.group.add(bolt.mesh)
  }

  /** The bolt that lights up the sky the most now, if there is any. */
  get brightestBolt(): Lightning | undefined {
    return this.bolts.reduce<Lightning | undefined>(
      (best, bolt) => (best && best.skyBrightness >= bolt.skyBrightness ? best : bolt), undefined,
    )
  }

  private removeBolts(which: (bolt: Lightning) => boolean): void {
    for (const bolt of this.bolts.filter(which)) {
      this.group.remove(bolt.mesh)
      bolt.dispose()
    }
    this.bolts = this.bolts.filter((bolt) => !which(bolt))
  }

  private startBlast(type: EffectType, x: number, z: number, radius: number): Effect | undefined {
    if (!this.map) return undefined
    const { heightmap } = this.map
    const height = (x: number, z: number) => Math.max(heightmap.heightAt(x, z), SEA_LEVEL)
    // Measured halfway out, to suit most of the ring.
    const slope = {
      x: (height(x + radius / 2, z) - height(x - radius / 2, z)) / radius,
      z: (height(x, z + radius / 2) - height(x, z - radius / 2)) / radius,
    }
    const size = radius / EXPLOSION_RADIUS
    // The fireball grows less than the ring, or large ones would hide everything.
    const scale = Math.sqrt(size)
    const options = { scale, amount: 1, ringScale: size / scale, slope }
    const blast = new Effect(type, { x, y: height(x, z), z }, options)
    this.loose.push(blast)
    return blast
  }

  /**
   * Prepares the next frame. Takes the seconds of game time that passed, and the
   * height of a pixel as a share of its distance.
   */
  update(dt: number, camera: THREE.Camera, { direct, ambient }: Daylight, pixelSize: number): void {
    if (!this.group.visible || !this.map) return
    if (!this.sheetsRequested) void this.loadSheets()
    this.updateTrees(this.map, dt)
    for (const effect of this.loose) effect.update(dt, WIND)
    this.loose = this.loose.filter((effect) => !effect.finished)
    for (const bolt of this.bolts) bolt.update(dt, pixelSize)
    this.removeBolts((bolt) => bolt.finished)

    const effects = [...this.loose]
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

  private updateTrees(map: EffectsMap, dt: number): void {
    const { entities, heightmap } = map
    const { x, z, rotation, scale, burnTime } = entities.fields
    const present = new Set<number>()
    for (let slot = 0; slot < entities.count; slot++) {
      if (burnStage(entities, slot) !== 'partly burned') continue
      const id = entities.idAt(slot)
      if (!this.trees.get(id)?.isAt(x[slot], z[slot], rotation[slot], scale[slot])) this.removeTree(id)
      const tree = this.trees.get(id) ?? this.addTree(map, slot, id)
      if (!tree) continue
      present.add(id)
      tree.setGround(heightmap.heightAt(x[slot], z[slot]))
      tree.show(burnTime[slot], dt, WIND)
    }
    for (const [id, { effect }] of this.trees) {
      if (present.has(id)) continue
      effect.stop()
      this.loose.push(effect)
      this.removeTree(id)
    }
  }

  private addTree({ entities, heightmap, modelOf }: EffectsMap, slot: number, id: number): BurningTree | undefined {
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
    const names = new Set(
      [TREE_FIRE, EXPLOSION].flatMap(({ emitters }) => emitters.flatMap(({ sheets }) => sheets)),
    )
    await Promise.all([...names].map(async (name) => {
      try {
        loaded.set(name, await loadSheet(name))
      } catch (error) {
        console.warn(`Effects are missing their "${name}" sprites. See README.md.`, error)
      }
    }))
    this.particles.setSheets(loaded)
  }
}
