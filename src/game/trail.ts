import type { Marker } from './local-map.ts'

/** Distance between the places that are remembered, in meters. */
const SPACING = 4
/** Most places to remember. */
const LONGEST = 500
/** Places nearer than this are the same, in meters. */
const SAME_WITHIN = 5
/** A unit has to have been this far away since, in meters. */
const AWAY_BEYOND = 20
/** Cosine of the largest difference between directions that are the same. */
const SAME_DIRECTION = Math.cos(Math.PI / 4)

/** Visits are counted in squares of this size, in meters. */
const SQUARE = 16

interface Step {
  x: number
  z: number
  /** The direction in which it was passed, of length 1. */
  dx: number
  dz: number
}

/** Where a unit has been on its way to one target, to notice when it goes in circles. */
export class Trail {
  private steps: Step[] = []
  private last: { x: number; z: number } | undefined
  /** How often each square was entered. */
  private readonly visits = new Map<string, number>()
  private square = ''

  /**
   * Records where the unit is, and tells whether it was there before, going the
   * same way, and has been elsewhere since. Coming back from a dead end isn't a
   * circle, and neither is trying another way from the same place.
   */
  add(x: number, z: number): boolean {
    const { steps, last } = this
    const square = squareOf(x, z)
    if (square !== this.square) this.visits.set(square, (this.visits.get(square) ?? 0) + 1)
    this.square = square
    if (!last) {
      this.last = { x, z }
      return false
    }
    const length = Math.hypot(x - last.x, z - last.z)
    if (length < SPACING) return false
    const step = { x, z, dx: (x - last.x) / length, dz: (z - last.z) / length }
    this.last = { x, z }
    let farthest = 0
    for (let i = steps.length - 1; i >= 0; i--) {
      const before = steps[i]
      const distance = Math.hypot(before.x - x, before.z - z)
      farthest = Math.max(farthest, distance)
      if (farthest < AWAY_BEYOND || distance > SAME_WITHIN) continue
      if (before.dx * step.dx + before.dz * step.dz >= SAME_DIRECTION) return true
    }
    steps.push(step)
    if (steps.length > LONGEST) steps.shift()
    return false
  }

  /** How often the unit was in the square with a place, or one next to it, whichever is more. */
  visitsTo(x: number, z: number): number {
    let most = 0
    for (const dz of [-SQUARE, 0, SQUARE]) {
      for (const dx of [-SQUARE, 0, SQUARE]) most = Math.max(most, this.visits.get(squareOf(x + dx, z + dz)) ?? 0)
    }
    return most
  }

  /** Starts over with noticing circles, but still knows where the unit has been. */
  restart(): void {
    this.steps = []
    this.last = undefined
  }
}

function squareOf(x: number, z: number): string {
  return `${Math.floor(x / SQUARE)},${Math.floor(z / SQUARE)}`
}

/** Radius of a marker with no others around, in meters. */
const MARKER_RADIUS = 5
const LARGEST_MARKER = 20
/** Markers this near to each other are about the same circle, in meters. */
const RELATED_WITHIN = 40
/** With more than this, the oldest goes, in case it blocks the only way. */
const MOST_MARKERS = 12

/** How large the next marker near a place should be: larger each time that one didn't help. */
export function nextMarkerRadius(markers: readonly Marker[], x: number, z: number): number {
  const related = markers.filter((marker) => Math.hypot(marker.x - x, marker.z - z) < RELATED_WITHIN)
  return Math.min(MARKER_RADIUS * (1 + related.length), LARGEST_MARKER)
}

export function addMarker(markers: Marker[], marker: Marker): void {
  markers.push(marker)
  if (markers.length > MOST_MARKERS) markers.shift()
}
