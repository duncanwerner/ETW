import { createSignal, onSettled } from 'solid-js'
import {
  confidence,
  CONTACT_LASTS,
  GROUND_LASTS,
  MAP_REACH,
  MAP_SIDE,
  type Contact,
} from '../game/local-map.ts'
import type { LocalMapState } from '../render/game-view.ts'
import { teamColor } from '../render/team-colors.ts'
import { CELL_SIZE } from '../world/ground-grid.ts'

/** Pixels along each side of the drawing, which is scaled to fit the panel. */
const SIZE = 400
const PIXELS_PER_METER = SIZE / (2 * MAP_REACH)
const REDRAW_MS = 100
const UNKNOWN = '#0d1319'
/** Red, green and blue. They fade as the unit becomes less sure. */
const CLEAR_GROUND = [92, 128, 102] as const
const PATH = [206, 196, 164] as const
const OBSTACLE = [214, 142, 54] as const
const UNKNOWN_TEAM = '#e6e9ed'

/** Holds the ground at one pixel per cell, to be scaled up. */
const groundContext = new OffscreenCanvas(MAP_SIDE, MAP_SIDE).getContext('2d')!

/** What a unit believes about its surroundings, with north at the top. */
export function LocalMapView(props: { read: () => LocalMapState | undefined }) {
  let canvas!: HTMLCanvasElement
  const [summary, setSummary] = createSignal('')
  onSettled(() => {
    const redraw = () => {
      const state = props.read()
      if (state) setSummary(draw(canvas, state))
    }
    redraw()
    const timer = setInterval(redraw, REDRAW_MS)
    return () => clearInterval(timer)
  })
  return (
    <figure class="local-map">
      <canvas
        ref={(el) => (canvas = el)}
        width={SIZE}
        height={SIZE}
        role="img"
        aria-label="What the unit knows of its surroundings"
      />
      <figcaption>{summary()}</figcaption>
    </figure>
  )
}

/** Draws the map and returns a summary of it. */
function draw(canvas: HTMLCanvasElement, { map, unit, now }: LocalMapState): string {
  const context = canvas.getContext('2d')
  if (!context) return ''
  const { corner } = map
  const toPixels = ({ x, z }: { x: number; z: number }) =>
    [(x - corner.x) * PIXELS_PER_METER, (z - corner.z) * PIXELS_PER_METER] as const

  context.globalAlpha = 1
  context.fillStyle = UNKNOWN
  context.fillRect(0, 0, SIZE, SIZE)
  let known = 0
  const image = groundContext.createImageData(MAP_SIDE, MAP_SIDE)
  for (let row = 0; row < MAP_SIDE; row++) {
    for (let column = 0; column < MAP_SIDE; column++) {
      const x = corner.x + (column + 0.5) * CELL_SIZE
      const z = corner.z + (row + 0.5) * CELL_SIZE
      const ground = map.groundAt(x, z)
      let sure = ground ? confidence(ground.seenAt, now, GROUND_LASTS) : 0
      if (!ground || sure === 0) continue
      known++
      let color: readonly number[] = ground.isObstacle ? OBSTACLE : CLEAR_GROUND
      const path = map.pathAt(x, z)
      const sureOfPath = path?.value ? confidence(path.seenAt, now, GROUND_LASTS) : 0
      if (!ground.isObstacle && sureOfPath > 0) {
        color = PATH
        sure = sureOfPath
      }
      image.data.set([...color, 255 * (0.15 + 0.85 * sure)], (row * MAP_SIDE + column) * 4)
    }
  }
  groundContext.putImageData(image, 0, 0)
  context.imageSmoothingEnabled = false
  context.drawImage(groundContext.canvas, 0, 0, SIZE, SIZE)

  const [x, y] = toPixels(unit)
  context.strokeStyle = 'rgb(230 233 237 / 22%)'
  context.lineWidth = 2
  for (const meters of [MAP_REACH / 2, MAP_REACH]) {
    context.beginPath()
    context.arc(x, y, meters * PIXELS_PER_METER, 0, 2 * Math.PI)
    context.stroke()
  }
  for (const contact of map.contacts.values()) drawContact(context, contact, now, toPixels)

  context.globalAlpha = 1
  context.save()
  context.translate(x, y)
  context.rotate(unit.heading)
  context.beginPath()
  context.moveTo(0, -14)
  context.lineTo(9, 10)
  context.lineTo(0, 5)
  context.lineTo(-9, 10)
  context.closePath()
  context.fillStyle = teamColor(unit.team).getStyle()
  context.fill()
  context.strokeStyle = '#ffffff'
  context.stroke()
  context.restore()

  const count = map.contacts.size
  if (known === 0 && count === 0) return `Nothing known within ${MAP_REACH} m`
  const share = Math.max(Math.round((known / (MAP_SIDE * MAP_SIDE)) * 100), known ? 1 : 0)
  return `${share}% of the ground, ${count} ${count === 1 ? 'contact' : 'contacts'}`
}

/** A dot, with a line to where it would be in 2 seconds if its velocity is known. */
function drawContact(
  context: CanvasRenderingContext2D,
  { position, velocity, team }: Contact,
  now: number,
  toPixels: (point: { x: number; z: number }) => readonly [number, number],
): void {
  const [x, y] = toPixels(position.value)
  context.globalAlpha = 0.25 + 0.75 * confidence(position.seenAt, now, CONTACT_LASTS)
  context.fillStyle = context.strokeStyle = team ? teamColor(team.value).getStyle() : UNKNOWN_TEAM
  context.lineWidth = 3
  if (velocity) {
    context.beginPath()
    context.moveTo(x, y)
    context.lineTo(...toPixels({
      x: position.value.x + velocity.value.x * 2,
      z: position.value.z + velocity.value.z * 2,
    }))
    context.stroke()
  }
  context.beginPath()
  context.arc(x, y, 7, 0, 2 * Math.PI)
  // Hollow while it isn't known whose side it is on.
  if (team) context.fill()
  else context.stroke()
}
