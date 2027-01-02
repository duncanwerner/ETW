import { createSignal, onSettled, Show } from 'solid-js'
import { Color } from 'three'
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
import { beaconType } from '../world/beacons.ts'
import { CELL_SIZE } from '../world/ground-grid.ts'
import { unitType } from '../world/unit-types.ts'
import { toDegrees } from './ValueSlider.tsx'

/** Pixels along each side of the drawing, which is scaled to fit the panel. */
const SIZE = 400
const PIXELS_PER_METER = SIZE / (2 * MAP_REACH)
const REDRAW_MS = 100
const UNKNOWN = '#0d1319'
/** Red, green and blue. They fade as the unit becomes less sure. */
const CLEAR_GROUND = [92, 128, 102] as const
const PATH = [206, 196, 164] as const
const OBSTACLE = [214, 142, 54] as const
const TOO_DEEP = [38, 84, 128] as const
/** Too steep, or too shallow for a boat. */
const IMPASSABLE = [122, 58, 50] as const
/** Places that the unit stays away from because it went in circles there. */
const MARKER = '#ff6b57'
const MARKER_FILL = 'rgb(255 107 87 / 30%)'
/** As in the world. */
const ROUTE = '#ffd34d'
const UNKNOWN_TEAM = '#e6e9ed'
/** Most beacons to list. All are on the map. */
const MAX_LISTED = 6
const BAR_WIDTH = 30
const WHITE = new Color(0xffffff)
/** Like the needle of the compass. */
const NORTH = '#ff6b57'

/** Holds the ground at one pixel per cell, to be scaled up. */
const groundContext = new OffscreenCanvas(MAP_SIDE, MAP_SIDE).getContext('2d')!

/** What a unit believes about its surroundings, turned the same way as the view of the world. */
export function LocalMapView(props: { read: () => LocalMapState | undefined }) {
  let canvas!: HTMLCanvasElement
  const [beacons, setBeacons] = createSignal<BeaconRow[]>([])
  let shownBeacons = ''
  const [activity, setActivity] = createSignal<string>()
  const [summary, setSummary] = createSignal('')
  onSettled(() => {
    let drawnAt = -Infinity
    let drawnYaw = 0
    let request = 0
    const update = () => {
      request = requestAnimationFrame(update)
      const state = props.read()
      const now = performance.now()
      // At once when the camera turns, to stay in line with the world.
      if (!state || (state.yaw === drawnYaw && now - drawnAt < REDRAW_MS)) return
      drawnAt = now
      drawnYaw = state.yaw
      setSummary(draw(canvas, state))
      setActivity(state.activity)
      const rows = describeBeacons(state)
      // Most of the time nothing changes, and the list can stay as it is.
      if (JSON.stringify(rows) === shownBeacons) return
      shownBeacons = JSON.stringify(rows)
      setBeacons(rows)
    }
    update()
    return () => cancelAnimationFrame(request)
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
      <Show when={activity()}>
        <p class="activity">{activity()}</p>
      </Show>
      <dl class="stats beacons">
        {beacons().slice(0, MAX_LISTED).map(({ symbol, type, turn, degrees, meters }) => (
          <>
            <dt>
              {symbol} {type}
            </dt>
            <dd>
              <span class="arrow" style={{ transform: `rotate(${turn}deg)` }}>↑</span> {meters} m, {degrees}°
            </dd>
          </>
        ))}
      </dl>
      <Show when={beacons().length > MAX_LISTED}>
        <p class="hint">and {beacons().length - MAX_LISTED} more</p>
      </Show>
    </figure>
  )
}

/** A beacon in the list. */
interface BeaconRow {
  symbol: string
  type: string
  /** Direction on the screen, clockwise from up. */
  turn: number
  degrees: number
  meters: number
}

function describeBeacons({ beacons, yaw }: LocalMapState): BeaconRow[] {
  return beacons.map(({ type, heading, distance }) => ({
    symbol: beaconType(type).symbol,
    type,
    turn: toDegrees(heading + yaw),
    degrees: toDegrees(heading),
    meters: Math.round(distance),
  }))
}

/** Draws the map and returns a summary of it. */
function draw(canvas: HTMLCanvasElement, { map, unit, beacons, now, yaw, route }: LocalMapState): string {
  const context = canvas.getContext('2d')
  if (!context) return ''
  const { corner } = map
  const type = unitType(unit.type)
  const toPixels = ({ x, z }: { x: number; z: number }) =>
    [(x - corner.x) * PIXELS_PER_METER, (z - corner.z) * PIXELS_PER_METER] as const

  context.globalAlpha = 1
  context.fillStyle = UNKNOWN
  context.fillRect(0, 0, SIZE, SIZE)
  // Everything turns around the unit, so that up is where the camera looks.
  const [x, y] = toPixels(unit)
  context.save()
  context.translate(x, y)
  context.rotate(yaw)
  context.translate(-x, -y)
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
      // Ground that is passable for others may not be for this type.
      const problem = ground.isObstacle ? undefined : map.problemAt(x, z, type)
      if (problem) color = problem === 'too deep' ? TOO_DEEP : IMPASSABLE
      else if (!ground.isObstacle && sureOfPath > 0) {
        color = PATH
        sure = sureOfPath
      }
      image.data.set([...color, 255 * (0.15 + 0.85 * sure)], (row * MAP_SIDE + column) * 4)
    }
  }
  groundContext.putImageData(image, 0, 0)
  context.imageSmoothingEnabled = false
  context.drawImage(groundContext.canvas, 0, 0, SIZE, SIZE)

  context.strokeStyle = 'rgb(230 233 237 / 22%)'
  context.lineWidth = 2
  for (const meters of [MAP_REACH / 2, MAP_REACH]) {
    context.beginPath()
    context.arc(x, y, meters * PIXELS_PER_METER, 0, 2 * Math.PI)
    context.stroke()
  }
  context.strokeStyle = MARKER
  context.fillStyle = MARKER_FILL
  context.lineWidth = 3
  for (const marker of map.markers) {
    context.beginPath()
    context.arc(...toPixels(marker), marker.radius * PIXELS_PER_METER, 0, 2 * Math.PI)
    context.fill()
    context.stroke()
  }
  if (route) {
    context.strokeStyle = ROUTE
    context.lineWidth = 4
    context.beginPath()
    context.moveTo(x, y)
    for (const point of route) context.lineTo(...toPixels(point))
    context.stroke()
  }
  for (const contact of map.contacts.values()) drawContact(context, contact, now, yaw, toPixels)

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
  context.restore()

  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.font = '26px system-ui, sans-serif'
  context.lineWidth = 5
  context.strokeStyle = UNKNOWN
  context.fillStyle = teamColor(unit.team).lerp(WHITE, 0.45).getStyle()
  for (const { type, heading, distance } of beacons) {
    // Those out of reach are at the edge, to show the direction.
    const away = Math.min(distance, MAP_REACH * 0.93) * PIXELS_PER_METER
    const at = [x + Math.sin(heading + yaw) * away, y - Math.cos(heading + yaw) * away] as const
    context.strokeText(beaconType(type).symbol, ...at)
    context.fillText(beaconType(type).symbol, ...at)
  }

  const toNorth = MAP_REACH * 0.92 * PIXELS_PER_METER
  context.font = 'bold 24px system-ui, sans-serif'
  context.fillStyle = NORTH
  context.fillText('N', x + Math.sin(yaw) * toNorth, y - Math.cos(yaw) * toNorth)

  const count = map.contacts.size
  if (known === 0 && count === 0) return `Nothing known within ${MAP_REACH} m`
  const share = Math.max(Math.round((known / (MAP_SIDE * MAP_SIDE)) * 100), known ? 1 : 0)
  return `${share}% of the ground, ${count} ${count === 1 ? 'contact' : 'contacts'}`
}

/**
 * A dot, with a line to where it would be in 2 seconds if its velocity is known.
 * A bar below shows its integrity: solid as far as it is certain, and pale for what it may be.
 */
function drawContact(
  context: CanvasRenderingContext2D,
  { position, velocity, team, integrity }: Contact,
  now: number,
  yaw: number,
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
  if (!integrity) return
  const { low, high } = integrity.value
  const bar = (share: number, color: string) => {
    context.fillStyle = color
    context.fillRect(-BAR_WIDTH / 2, 12, BAR_WIDTH * share, 6)
  }
  const hue = 60 * (low + high) // From red to green.
  // Level on the screen, though the map is turned.
  context.save()
  context.translate(x, y)
  context.rotate(-yaw)
  bar(1, '#000000')
  bar(high, `hsl(${hue} 70% 32%)`)
  bar(low, `hsl(${hue} 80% 55%)`)
  context.restore()
}
