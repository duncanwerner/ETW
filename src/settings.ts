import type { BeaconSettings } from './editor/beacon-placer.ts'
import type { ScatterSettings } from './editor/scatterer.ts'
import { TOOL_IDS, type Tool } from './editor/terrain-editor.ts'
import type { UnitSettings } from './editor/unit-placer.ts'
import type { ZoneSettings } from './editor/zone-drawer.ts'
import type { ClockSettings } from './game/game-clock.ts'
import { BEACON_TYPES } from './world/beacons.ts'
import { ENTITY_TYPES } from './world/entity-types.ts'
import { MIN_PATH_DENSITY } from './world/paths.ts'
import { UNIT_TYPES } from './world/unit-types.ts'

/** View state that survives a page refresh, kept in the browser's localStorage. */
export interface Settings {
  showContours: boolean
  /** Shows clouds and their shadows. */
  showClouds: boolean
  /** Lights up the whole map for a moment when lightning strikes. */
  skyFlash: boolean
  /** Shows zones at all times, and not only when they matter. */
  showZones: boolean
  brush: BrushSettings
  scatter: ScatterSettings
  unit: UnitSettings
  beacon: BeaconSettings
  zone: ZoneSettings
  overlay: OverlaySettings
  time: ClockSettings
  /** Keeps the sun where it is when a game starts, while time passes. */
  lockSun: boolean
  /** Absent until a camera has been saved for the current map. */
  camera?: CameraState
}

export interface BrushSettings {
  /** Null when moving the camera instead. */
  tool: Tool | null
  /** In meters. */
  radius: number
  /** From 0 to 1. */
  strength: number
  /** Share of entities that the erase tool removes, above 0 and up to 1. */
  eraseDensity: number
  /** Whether the path tool removes paths instead of painting them. */
  removePath: boolean
  /** Share of the stones of a full path that the path tool lays. */
  pathDensity: number
}

/** Ground within both limits is shown as usable. */
export interface OverlaySettings {
  visible: boolean
  /** In degrees. */
  maxSlope: number
  /** Deepest usable water, in meters. */
  maxDepth: number
}

export const MIN_DAY_MINUTES = 1
export const MAX_DAY_MINUTES = 60

export const MIN_RADIUS = 2
export const MAX_RADIUS = 150
export const MIN_SPACING = 2
export const MAX_SPACING = 40
export const MAX_VARIATION = 0.5

export interface CameraState {
  /** The ground point the camera orbits, in meters. */
  x: number
  z: number
  distance: number
  /** Angles in radians. */
  yaw: number
  pitch: number
}

const STORAGE_KEY = 'tower-defense:settings'

export function loadSettings(defaults: Settings): Settings {
  try {
    return parseSettings(localStorage.getItem(STORAGE_KEY), defaults)
  } catch {
    return defaults // Storage is blocked.
  }
}

let lastSaved = ''

/** Writes the settings if they changed since this page last wrote them. */
export function saveSettings(settings: Settings): void {
  const json = JSON.stringify(settings)
  if (json === lastSaved) return
  lastSaved = json
  try {
    localStorage.setItem(STORAGE_KEY, json)
  } catch (error) {
    console.warn('Could not save settings', error)
  }
}

/** Reads saved settings, using defaults for anything missing or malformed. */
export function parseSettings(json: string | null, defaults: Settings): Settings {
  let saved: unknown
  try {
    saved = JSON.parse(json ?? '')
  } catch {
    return { ...defaults }
  }
  if (typeof saved !== 'object' || saved === null) return { ...defaults }
  const { showContours, showClouds, skyFlash, showZones, overlay, time, lockSun, camera, ...rest } = saved as Record<string, unknown>
  // Settings saved by earlier versions lack the newer fields of these.
  const brush = { ...defaults.brush, ...(rest.brush as object | undefined) }
  const unit = { ...defaults.unit, ...(rest.unit as object | undefined) }
  const beacon = { ...defaults.beacon, ...(rest.beacon as object | undefined) }
  const scatter = { ...defaults.scatter, ...(rest.scatter as object | undefined) }
  return {
    showContours: typeof showContours === 'boolean' ? showContours : defaults.showContours,
    showClouds: typeof showClouds === 'boolean' ? showClouds : defaults.showClouds,
    skyFlash: typeof skyFlash === 'boolean' ? skyFlash : defaults.skyFlash,
    showZones: typeof showZones === 'boolean' ? showZones : defaults.showZones,
    brush: isBrush(brush) ? brush : defaults.brush,
    scatter: isScatter(scatter) ? scatter : defaults.scatter,
    unit: isTeamThing(unit, UNIT_TYPES) ? unit : defaults.unit,
    zone: isZone(rest.zone) ? { team: rest.zone.team } : defaults.zone,
    beacon: isTeamThing(beacon, BEACON_TYPES) ? beacon : defaults.beacon,
    overlay: isOverlay(overlay) ? overlay : defaults.overlay,
    time: isTime(time) ? time : defaults.time,
    lockSun: typeof lockSun === 'boolean' ? lockSun : defaults.lockSun,
    camera: isCameraState(camera) ? camera : defaults.camera,
  }
}

function isBrush(value: unknown): value is BrushSettings {
  if (typeof value !== 'object' || value === null) return false
  const { tool, radius, strength, eraseDensity, removePath, pathDensity } = value as Record<string, unknown>
  return (
    (tool === null || TOOL_IDS.includes(tool as Tool)) &&
    typeof radius === 'number' && radius >= MIN_RADIUS && radius <= MAX_RADIUS &&
    typeof strength === 'number' && strength > 0 && strength <= 1 &&
    isDensity(eraseDensity) &&
    typeof removePath === 'boolean' &&
    typeof pathDensity === 'number' && pathDensity >= MIN_PATH_DENSITY && pathDensity <= 1
  )
}

function isDensity(value: unknown): value is number {
  return typeof value === 'number' && value > 0 && value <= 1
}

function isScatter(value: unknown): value is ScatterSettings {
  if (typeof value !== 'object' || value === null) return false
  const { type, spacing, density, variation } = value as Record<string, unknown>
  return (
    ENTITY_TYPES.some(({ name }) => name === type) &&
    typeof spacing === 'number' && spacing >= MIN_SPACING && spacing <= MAX_SPACING &&
    isDensity(density) &&
    typeof variation === 'number' && variation >= 0 && variation <= MAX_VARIATION
  )
}

/** Whether these are settings for placing something of a team, with one of these types. */
function isTeamThing(value: unknown, types: readonly { name: string }[]): value is { type: string; team: string } {
  if (typeof value !== 'object' || value === null) return false
  const { type, team } = value as Record<string, unknown>
  return types.some(({ name }) => name === type) && typeof team === 'string' && team !== ''
}

function isZone(value: unknown): value is ZoneSettings {
  const team = typeof value === 'object' && value !== null && (value as Record<string, unknown>).team
  return typeof team === 'string' && team !== ''
}

function isOverlay(value: unknown): value is OverlaySettings {
  if (typeof value !== 'object' || value === null) return false
  const { visible, maxSlope, maxDepth } = value as Record<string, unknown>
  return typeof visible === 'boolean' && Number.isFinite(maxSlope) && Number.isFinite(maxDepth)
}

function isTime(value: unknown): value is ClockSettings {
  if (typeof value !== 'object' || value === null) return false
  const { hour, dayMinutes } = value as Record<string, unknown>
  return (
    typeof hour === 'number' && hour >= 0 && hour < 24 &&
    typeof dayMinutes === 'number' && dayMinutes >= MIN_DAY_MINUTES && dayMinutes <= MAX_DAY_MINUTES
  )
}

function isCameraState(value: unknown): value is CameraState {
  if (typeof value !== 'object' || value === null) return false
  const camera = value as Record<string, unknown>
  return ['x', 'z', 'distance', 'yaw', 'pitch'].every((key) => Number.isFinite(camera[key]))
}
