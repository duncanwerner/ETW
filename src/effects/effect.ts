/** Values over a particle's life, as [time from 0 to 1, value] in order of time. */
export type Curve = readonly (readonly [number, number])[]
/** A random value from the first to the second. */
export type Range = readonly [number, number]
export type Color = readonly [number, number, number]

/** A source of particles. Lengths are in meters and times in seconds. */
export interface Emitter {
  /** Sprite sheets by name. Each particle picks one. Rings don't need any. */
  sheets: readonly string[]
  /** Particles per second, for as long as the effect runs. */
  rate?: number
  /** Particles released at once at the start. */
  burst?: number
  /** Time before the emitter starts. */
  delay?: number
  life: Range
  /** Seconds that it continues after flames, in effects that burn something. */
  lingers?: number
  /** Height of the sprite. */
  size: Range
  /** Multiplies the size. */
  grow?: Curve
  /** Radius of the disc that particles start in. */
  radius?: number
  /** Starting height above the ground. */
  height?: Range
  /** Starting speed upward. */
  rise?: Range
  /** Starting speed away from the center. */
  spread?: Range
  /** Upward acceleration. Negative for gravity. */
  lift?: number
  /** How quickly particles slow down to the speed of the air, per second. */
  drag?: number
  /** Turning speed in radians per second, in either direction. */
  spin?: number
  /** Whether sprites start at a random angle. */
  turned?: boolean
  /** Stands the sprite on its position, instead of centering it there. */
  standing?: boolean
  /**
   * Draws a flat ring on the ground instead of a sprite, as wide as the size.
   * The values are the thickness of its band, as a share of the radius.
   */
  ring?: Curve
  /**
   * Which frame of the sheet to show: one at random, all of them once over the
   * particle's life, or a loop at a number of frames per second.
   */
  frames: 'random' | 'once' | number
  /** Tint, in linear color. Values above 1 brighten. */
  color?: Color
  /** Tint at the end of life, if it changes. */
  endColor?: Color
  opacity: Curve
  /** From 0, lit by the scene, to 1, glowing by itself. */
  glow?: Curve
  /** From 0, covering what is behind, to 1, only adding light to it. */
  additive?: number
}

export interface EffectLight {
  color: Color
  intensity: number
  height: number
  /** Brightness over this time, once. Without it, the light flickers forever. */
  fade?: { duration: number; curve: Curve }
}

export interface EffectType {
  emitters: readonly Emitter[]
  light?: EffectLight
}

export interface Particle {
  emitter: Emitter
  /** Undefined for rings. */
  sheet: string | undefined
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  size: number
  age: number
  life: number
  rotation: number
  spin: number
  /** For rings: how much the ground rises per meter toward +x and +z. */
  slope?: { x: number; z: number }
  /** Picks the frame, or the starting frame of a loop, from 0 to 1. */
  phase: number
}

export interface EffectOptions {
  /** Multiplies all lengths, including speeds. */
  scale: number
  /** Multiplies the number of particles. */
  amount: number
  /** Multiplies the size of rings, on top of the scale. */
  ringScale?: number
  /** How much the ground rises per meter toward +x and +z. Rings follow it. */
  slope?: { x: number; z: number }
}

export interface Wind {
  x: number
  z: number
}

export function sampleCurve(curve: Curve, time: number): number {
  // Runs several times per particle and frame, so it avoids creating objects.
  let next = 0
  while (next < curve.length && time >= curve[next][0]) next++
  if (next === 0) return curve[0][1]
  const last = curve[next - 1]
  if (next === curve.length) return last[1]
  const share = (time - last[0]) / (curve[next][0] - last[0])
  return last[1] + (curve[next][1] - last[1]) * share
}

/** One running effect. Simulates its particles, and leaves drawing to others. */
export class Effect {
  readonly type: EffectType
  readonly particles: Particle[] = []
  readonly x: number
  /** Height of the ground, which may change. */
  y: number
  readonly z: number
  readonly options: EffectOptions
  age = 0
  /** Multiplies the light. */
  brightness = 1
  /**
   * Chooses where a particle starts, in place of the effect's own position.
   * Returns undefined to leave it out.
   */
  place: ((emitter: Emitter) => { x: number; y: number; z: number } | undefined) | undefined
  private readonly random: () => number
  /** Particles due from each emitter, including fractions. */
  private readonly due: number[]
  private stopped = false

  constructor(
    type: EffectType,
    position: { x: number; y: number; z: number },
    options: EffectOptions = { scale: 1, amount: 1 },
    random: () => number = Math.random,
  ) {
    this.type = type
    this.x = position.x
    this.y = position.y
    this.z = position.z
    this.options = options
    this.random = random
    // A random start keeps neighboring effects from emitting in step.
    this.due = type.emitters.map(({ burst }) => (burst ? 0 : random()))
  }

  /** Whether nothing is left to show, now or later. */
  get finished(): boolean {
    if (this.particles.length > 0) return false
    return this.type.emitters.every(({ rate, delay = 0 }) =>
      rate ? this.stopped : this.stopped || this.age > delay,
    )
  }

  /** Brightness of the light without its flicker, to compare effects by. */
  get steadyLightIntensity(): number {
    const { light } = this.type
    return light && !light.fade && !this.stopped
      ? light.intensity * this.options.scale ** 2 * this.brightness
      : this.lightIntensity
  }

  /** Brightness of the effect's light now. */
  get lightIntensity(): number {
    const { light } = this.type
    if (!light) return 0
    const { age, x } = this
    // Light from a source of twice the size reaches twice as far.
    const intensity = light.intensity * this.options.scale ** 2 * this.brightness
    if (light.fade) return intensity * sampleCurve(light.fade.curve, age / light.fade.duration)
    if (this.stopped) return 0
    const flicker = Math.sin(age * 11 + x) + Math.sin(age * 17.3 + x * 2) + Math.sin(age * 29.1)
    return intensity * (1 + flicker * 0.08)
  }

  /** Releases no more particles. Those that exist live on. */
  stop(): void {
    this.stopped = true
  }

  update(dt: number, wind: Wind): void {
    const before = this.age
    this.age += dt
    this.move(dt, wind)
    if (this.stopped) return
    this.type.emitters.forEach((emitter, index) => {
      const { rate = 0, burst = 0, delay = 0 } = emitter
      if (this.age <= delay) return
      // A delay of 0 is passed on the first update.
      const starts = before <= delay && burst > 0
      if (starts) this.due[index] += Math.max(Math.round(burst * this.options.amount), 1)
      this.due[index] += rate * this.options.amount * (this.age - Math.max(before, delay))
      for (; this.due[index] >= 1; this.due[index]--) this.emit(emitter)
    })
  }

  private move(dt: number, wind: Wind): void {
    const { particles } = this
    const { scale } = this.options
    let kept = 0
    for (const particle of particles) {
      particle.age += dt
      if (particle.age >= particle.life) continue
      const { lift = 0, drag = 0 } = particle.emitter
      const slowing = 1 - Math.exp(-drag * dt)
      particle.vx += (wind.x - particle.vx) * slowing
      particle.vz += (wind.z - particle.vz) * slowing
      particle.vy += lift * scale * dt - particle.vy * slowing
      particle.x += particle.vx * dt
      particle.y += particle.vy * dt
      particle.z += particle.vz * dt
      if (particle.y < this.y && particle.vy < 0) {
        particle.y = this.y
        particle.vx = particle.vy = particle.vz = 0
      }
      particle.rotation += particle.spin * dt
      particles[kept++] = particle
    }
    particles.length = kept
  }

  private emit(emitter: Emitter): void {
    const { random } = this
    const origin = this.place ? this.place(emitter) : this
    if (!origin) return
    const { scale, ringScale = 1 } = this.options
    const within = ([from, to]: Range) => from + (to - from) * random()
    const { radius = 0, height = [0, 0], rise = [0, 0], spread = [0, 0], spin = 0 } = emitter
    const angle = random() * 2 * Math.PI
    const distance = Math.sqrt(random()) * radius * scale
    const outward = within(spread) * scale
    this.particles.push({
      emitter,
      sheet: emitter.sheets[Math.floor(random() * emitter.sheets.length)],
      x: origin.x + Math.cos(angle) * distance,
      y: origin.y + within(height) * scale,
      z: origin.z + Math.sin(angle) * distance,
      vx: Math.cos(angle) * outward,
      vy: within(rise) * scale,
      vz: Math.sin(angle) * outward,
      size: within(emitter.size) * scale * (emitter.ring ? ringScale : 1),
      age: 0,
      life: within(emitter.life),
      rotation: emitter.turned ? random() * 2 * Math.PI : 0,
      spin: (random() * 2 - 1) * spin,
      phase: random(),
      slope: emitter.ring && this.options.slope,
    })
  }
}
