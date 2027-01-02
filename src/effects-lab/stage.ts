import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { BurningTree } from '../effects/burning-tree.ts'
import { EffectLights, lightOnSmoke } from '../effects/effect-lights.ts'
import { Effect, type EffectType } from '../effects/effect.ts'
import { createStrands, Lightning } from '../effects/lightning.ts'
import { ParticleRenderer } from '../effects/particle-renderer.ts'
import { loadSheet, type Sheet } from '../effects/sheets.ts'
import { Daylight } from '../render/daylight.ts'
import { loadEntityModel } from '../render/entity-models.ts'

export interface StageSettings {
  type: EffectType
  /** The entity type to set on fire, for effects that burn a tree. */
  tree?: string
  /** Whether a bolt of lightning comes with the effect. */
  lightning: boolean
  /** Whether lightning lights up everything for a moment. */
  skyFlash: boolean
  /** Whether the effect ends by itself. If so, it is repeated. */
  ends: boolean
  scale: number
  amount: number
  /** Multiplies the size of shock rings. */
  ringScale: number
  /** Whether the brightest effect's light casts shadows. */
  lightShadows: boolean
  /** How many run at once, side by side. */
  copies: number
  /** In meters per second, toward the east. */
  wind: number
  /** 1 is real time. */
  speed: number
  /** Time of day, from 0 to 24. */
  hour: number
}

export interface StageStats {
  fps: number
  cpuMs: number
  particles: number
  drawCalls: number
}

const STATS_INTERVAL_MS = 500
/** Time between repeats of an effect that ends. */
const REPEAT_SECONDS = 3
/** Where lightning comes from: the height of the clouds, and how far to the side, in meters. */
const BOLT_HEIGHT = 180
const BOLT_LEAN = [30, 60] as const
/** How much brighter the sky gets when lightning strikes. */
const SKY_FLASH = 2
/** How much trees differ, as factors of the usual size and speed. */
const TREE_SIZES = [0.7, 1.3] as const
const TREE_PACES = [0.6, 1.5] as const
/** Trees placed together catch fire within this many seconds. */
const TREE_DELAY = 5
/** Pointer movement in pixels that makes a click a drag. */
const DRAG_DISTANCE = 5

/** A small scene to watch effects in, at the real scale of the game. */
export class Stage {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.5, 2000)
  private readonly controls: OrbitControls
  private readonly daylight = new Daylight()
  private readonly ground: THREE.Mesh
  private readonly lights = new EffectLights()
  private readonly particles = new ParticleRenderer()
  private readonly observer: ResizeObserver
  private readonly events = new AbortController()
  private readonly onStats: (stats: StageStats) => void
  private readonly onError: (message: string) => void
  private settings: StageSettings
  private effects: Effect[] = []
  private trees: BurningTree[] = []
  private bolts: Lightning[] = []
  private untilRepeat = 0
  /** The effect whose sheets are loaded or loading. */
  private sheetsFor: EffectType | undefined
  private lastFrame = performance.now()
  private statsStart = this.lastFrame
  private frames = 0
  private cpuTotal = 0
  private pressed: { x: number; y: number } | undefined

  constructor(
    canvas: HTMLCanvasElement,
    settings: StageSettings,
    on: { stats: (stats: StageStats) => void; error: (message: string) => void },
  ) {
    this.settings = settings
    this.onStats = on.stats
    this.onError = on.error
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.scene.background = new THREE.Color(0x10151c)

    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: 0x5d7a3c }),
    )
    this.ground.receiveShadow = true
    this.scene.add(this.ground, this.particles.mesh, ...this.lights.lights)
    this.addSun()
    const { shadow } = this.lights.lights[0]
    shadow.mapSize.set(1024, 1024)
    shadow.camera.far = 100
    shadow.normalBias = 0.05
    void this.addScenery()

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.target.set(0, 3, 0)
    this.controls.maxPolarAngle = Math.PI / 2 - 0.05
    this.controls.maxDistance = 600
    this.setDistance(22)

    const { signal } = this.events
    canvas.addEventListener('pointerdown', (event) => {
      this.pressed = event.button === 0 ? { x: event.clientX, y: event.clientY } : undefined
    }, { signal })
    canvas.addEventListener('pointerup', this.onPointerUp, { signal })

    this.observer = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = canvas
      if (!clientWidth || !clientHeight) return
      this.renderer.setSize(clientWidth, clientHeight, false)
      this.camera.aspect = clientWidth / clientHeight
      this.camera.updateProjectionMatrix()
    })
    this.observer.observe(canvas)
    this.restart()
    this.renderer.setAnimationLoop(this.frame)
  }

  configure(settings: StageSettings): void {
    const { type, tree, scale, amount, ringScale, copies } = this.settings
    this.settings = settings
    if (
      type !== settings.type || tree !== settings.tree || scale !== settings.scale ||
      amount !== settings.amount || ringScale !== settings.ringScale ||
      copies !== settings.copies
    ) this.restart()
  }

  /** Starts the effect over, in every position. */
  restart(): void {
    this.effects = []
    this.removeTrees()
    this.removeBolts(() => true)
    if (this.settings.type !== this.sheetsFor) this.loadSheets(this.settings.type)
    this.sheetsFor = this.settings.type
    this.startAll()
  }

  /** Looks at the center from the game's usual angle, this many meters away. */
  setDistance(distance: number): void {
    const pitch = THREE.MathUtils.degToRad(40)
    const { target } = this.controls
    target.set(0, 3, 0)
    this.camera.position.set(0, Math.sin(pitch), Math.cos(pitch)).multiplyScalar(distance).add(target)
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null)
    this.removeTrees()
    this.removeBolts(() => true)
    this.events.abort()
    this.observer.disconnect()
    this.controls.dispose()
    this.particles.dispose()
    this.daylight.direct.dispose()
    this.renderer.dispose()
  }

  private addSun(): void {
    const { direct, ambient } = this.daylight
    direct.castShadow = true
    direct.shadow.mapSize.set(2048, 2048)
    const { camera } = direct.shadow
    camera.left = camera.bottom = -50
    camera.right = camera.top = 50
    camera.far = 300
    direct.shadow.normalBias = 0.05
    this.scene.add(direct, direct.target, ambient)
  }

  /** Things of known size, to judge the effects by. */
  private async addScenery(): Promise<void> {
    const grid = new THREE.GridHelper(100, 50, 0x000000, 0x000000)
    grid.material.transparent = true
    grid.material.opacity = 0.12
    grid.position.y = 0.02
    const house = new THREE.Mesh(
      new THREE.BoxGeometry(6, 4, 5),
      new THREE.MeshLambertMaterial({ color: 0xb9a68a }),
    )
    house.position.set(-13, 2, -5)
    // Close to the effect, to catch its light and cast shadows.
    const crate = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 1.5), house.material)
    crate.position.set(-4, 0.75, 2)
    this.scene.add(grid, house, crate)
    const spots = [
      ['common tree', 11, -7], ['common tree 3', 15, -2], ['dead tree', -7, -13], ['medium rock', 5, 4],
    ] as const
    for (const [type, x, z] of spots) {
      const { geometry, material } = await loadEntityModel(type)
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.set(x, 0, z)
      this.scene.add(mesh)
    }
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh && object !== this.ground && object !== this.particles.mesh) {
        object.castShadow = object.receiveShadow = true
      }
    })
  }

  private loadSheets(type: EffectType): void {
    const { emitters } = type
    const loaded = new Map<string, Sheet>()
    const names = new Set(emitters.flatMap(({ sheets }) => sheets))
    const loads = [...names].map((name) =>
      loadSheet(name).then(
        (sheet) => void loaded.set(name, sheet),
        (reason) => this.onError(`The "${name}" sprites are missing. ${messageOf(reason)}`),
      ),
    )
    void Promise.all(loads).then(() => {
      // Another effect may have been chosen in the meantime.
      if (this.settings.type === type) this.particles.setSheets(loaded)
    })
  }

  private startAll(): void {
    const { copies, scale } = this.settings
    const columns = Math.ceil(Math.sqrt(copies))
    const spacing = 12 * scale
    for (let i = 0; i < copies; i++) {
      const column = i % columns
      const row = Math.floor(i / columns)
      const offset = (columns - 1) / 2
      const delay = copies > 1 ? Math.random() * TREE_DELAY : 0
      this.start((column - offset) * spacing, (row - offset) * spacing, delay)
    }
    this.untilRepeat = REPEAT_SECONDS
  }

  private removeTrees(): void {
    for (const tree of this.trees) {
      this.scene.remove(tree.object)
      tree.dispose()
    }
    this.trees = []
  }

  private removeBolts(which: (bolt: Lightning) => boolean): void {
    for (const bolt of this.bolts.filter(which)) {
      this.scene.remove(bolt.mesh)
      bolt.dispose()
    }
    this.bolts = this.bolts.filter((bolt) => !which(bolt))
  }

  private strike(x: number, z: number): void {
    const { amount, scale } = this.settings
    const angle = Math.random() * 2 * Math.PI
    const lean = between(BOLT_LEAN)
    const from = { x: x + Math.cos(angle) * lean, y: BOLT_HEIGHT, z: z + Math.sin(angle) * lean }
    const bolt = new Lightning(createStrands(from, { x, y: 0, z }, amount), scale)
    this.bolts.push(bolt)
    this.scene.add(bolt.mesh)
  }

  /** The delay is for trees only. */
  private start(x: number, z: number, delay = 0): void {
    const { settings } = this
    const { type, tree, scale, amount, ringScale } = settings
    if (tree) {
      void loadEntityModel(tree).then((model) => {
        // Something else may have been chosen in the meantime.
        if (this.settings.type !== type || this.settings.tree !== tree) return
        const burning = new BurningTree(model, type, { x, y: 0, z }, {
          scale: scale * between(TREE_SIZES),
          amount,
          pace: between(TREE_PACES),
          delay,
        })
        this.trees.push(burning)
        this.scene.add(burning.object)
      })
      return
    }
    if (settings.lightning) this.strike(x, z)
    this.effects.push(new Effect(type, { x, y: 0, z }, { scale, amount, ringScale }))
  }

  private onPointerUp = (event: PointerEvent): void => {
    const { pressed } = this
    this.pressed = undefined
    if (!pressed) return
    if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > DRAG_DISTANCE) return
    const rect = this.renderer.domElement.getBoundingClientRect()
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2,
    )
    const raycaster = new THREE.Raycaster()
    raycaster.setFromCamera(pointer, this.camera)
    const [hit] = raycaster.intersectObject(this.ground)
    if (hit) this.start(hit.point.x, hit.point.z)
  }

  private get running(): Effect[] {
    return [...this.effects, ...this.trees.map(({ effect }) => effect)]
  }

  private frame = (): void => {
    const start = performance.now()
    const { speed, wind, ends, hour } = this.settings
    const dt = Math.min((start - this.lastFrame) / 1000, 0.1) * speed
    this.lastFrame = start

    for (const effect of this.effects) effect.update(dt, { x: wind, z: 0 })
    this.effects = this.effects.filter((effect) => !effect.finished)
    for (const tree of this.trees) tree.update(dt, { x: wind, z: 0 })
    const pixelSize = (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) / this.renderer.domElement.clientHeight
    for (const bolt of this.bolts) bolt.update(dt, pixelSize)
    this.removeBolts((bolt) => bolt.finished)
    if (ends) {
      this.untilRepeat -= dt
      if (this.untilRepeat <= 0) this.startAll()
    }
    this.updateLight(hour)
    this.controls.update()
    this.camera.updateMatrixWorld()
    this.particles.update(this.running, this.camera)
    this.renderer.render(this.scene, this.camera)

    const end = performance.now()
    this.frames++
    this.cpuTotal += end - start
    if (end - this.statsStart >= STATS_INTERVAL_MS) this.reportStats(end)
  }

  private updateLight(hour: number): void {
    this.daylight.setHour(hour)
    const { direct, ambient, direction } = this.daylight
    if (this.settings.skyFlash) {
      ambient.intensity += SKY_FLASH * Math.max(0, ...this.bolts.map((bolt) => bolt.skyBrightness))
    }
    direct.position.copy(direction).multiplyScalar(150)
    this.particles.setLight(lightOnSmoke(direct, ambient))
    // Shadows from a light in all directions take six more views of the scene,
    // so only the brightest has them.
    this.lights.lights[0].castShadow = this.settings.lightShadows
    this.lights.update(this.running)
  }

  private reportStats(now: number): void {
    this.onStats({
      fps: (this.frames * 1000) / (now - this.statsStart),
      cpuMs: this.cpuTotal / this.frames,
      particles: this.particles.count,
      drawCalls: this.renderer.info.render.calls,
    })
    this.statsStart = now
    this.frames = 0
    this.cpuTotal = 0
  }
}

function between([from, to]: readonly [number, number]): number {
  return from + (to - from) * Math.random()
}

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : 'Could not load the file'
}
