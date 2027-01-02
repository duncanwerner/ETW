import { Show } from 'solid-js'
import { MAX_PATH_SLOPE } from '../editor/path-painter.ts'
import type { BeaconSettings } from '../editor/beacon-placer.ts'
import type { ScatterSettings } from '../editor/scatterer.ts'
import type { RampSize, Tool } from '../editor/terrain-editor.ts'
import {
  MAX_RADIUS,
  MAX_SPACING,
  MAX_VARIATION,
  MIN_RADIUS,
  MIN_SPACING,
  type BrushSettings,
} from '../settings.ts'
import type { UnitSettings } from '../editor/unit-placer.ts'
import type { ZoneSettings } from '../editor/zone-drawer.ts'
import { BEACON_TYPES } from '../world/beacons.ts'
import { ENTITY_TYPES } from '../world/entity-types.ts'
import { MIN_PATH_DENSITY } from '../world/paths.ts'
import type { PlacementProblem } from '../world/unit-placement.ts'
import { UNIT_TYPES } from '../world/unit-types.ts'
import { TeamSelect } from './TeamSelect.tsx'

export const TOOLS: readonly { id: Tool; label: string; key: string; gameOnly?: boolean }[] = [
  { id: 'raise', label: 'Raise', key: '1' },
  { id: 'lower', label: 'Lower', key: '2' },
  { id: 'smooth', label: 'Smooth', key: '3' },
  { id: 'flatten', label: 'Flatten', key: '4' },
  { id: 'ramp', label: 'Ramp', key: '5' },
  { id: 'scatter', label: 'Scatter', key: '6' },
  { id: 'erase', label: 'Erase', key: '7' },
  { id: 'ignite', label: 'Ignite', key: '8', gameOnly: true },
  { id: 'explode', label: 'Explode', key: '9', gameOnly: true },
  { id: 'lightning', label: 'Lightning', key: 'l', gameOnly: true },
  { id: 'path', label: 'Path', key: '0' },
  { id: 'unit', label: 'Unit', key: 'u' },
  { id: 'beacon', label: 'Beacon', key: 'b' },
  { id: 'zone', label: 'Zone', key: 'z' },
]

/** The shortcut of the select tool, which isn't among the numbered ones. */
export const SELECT_KEY = 'v'

/** Tools without a brush. */
const SIZELESS_TOOLS: readonly Tool[] = ['select', 'unit', 'beacon', 'zone']
const GRADUAL_TOOLS: readonly (Tool | null)[] = ['raise', 'lower', 'smooth', 'flatten']

const ALT_KEY = navigator.userAgent.includes('Mac') ? 'Option' : 'Alt'

export function EditPanel(props: {
  brush: BrushSettings
  /** Shows the tools that only work during a game. */
  inGame: boolean
  scatter: ScatterSettings
  unit: UnitSettings
  beacon: BeaconSettings
  zone: ZoneSettings
  /** Whether the select tool has something to move. */
  hasSelection: boolean
  /** Why a unit, or what is being moved, can't go where the pointer is. */
  placementProblem: PlacementProblem | undefined
  ramp: RampSize | undefined
  canUndo: boolean
  canRedo: boolean
  onBrush: (change: Partial<BrushSettings>) => void
  onScatter: (change: Partial<ScatterSettings>) => void
  onUnit: (change: Partial<UnitSettings>) => void
  onBeacon: (change: Partial<BeaconSettings>) => void
  onZone: (change: Partial<ZoneSettings>) => void
  onUndo: () => void
  onRedo: () => void
}) {
  return (
    <section class="edit">
      <div class="tools">
        <button
          type="button"
          title="Drag to move the camera. Shortcut: Esc"
          aria-pressed={props.brush.tool === null ? 'true' : 'false'}
          onClick={() => props.onBrush({ tool: null })}
        >
          Move
        </button>
        <button
          type="button"
          title={`Click an entity to see its data. Shortcut: ${SELECT_KEY.toUpperCase()}`}
          aria-pressed={props.brush.tool === 'select' ? 'true' : 'false'}
          onClick={() => props.onBrush({ tool: 'select' })}
        >
          Select
        </button>
        {TOOLS.map((tool) => (
          <Show when={props.inGame || !tool.gameOnly}>
            <button
              type="button"
              title={`Shortcut: ${tool.key.toUpperCase()}`}
              aria-pressed={props.brush.tool === tool.id ? 'true' : 'false'}
              onClick={() => props.onBrush({ tool: tool.id })}
            >
              {tool.label}
            </button>
          </Show>
        ))}
      </div>
      <Show when={props.brush.tool !== null && !SIZELESS_TOOLS.includes(props.brush.tool)}>
        <label class="slider">
          Size
          <input
            type="range"
            min={MIN_RADIUS}
            max={MAX_RADIUS}
            value={props.brush.radius}
            onInput={(e) => props.onBrush({ radius: e.currentTarget.valueAsNumber })}
          />
          <output>{props.brush.radius}m</output>
        </label>
      </Show>
      <Show when={props.brush.tool === null}>
        <p class="hint">Turn: right-drag, {ALT_KEY}-drag, or Q E R F</p>
        <p class="hint">Zoom: scroll, pinch or Shift-drag</p>
      </Show>
      <Show when={props.brush.tool === 'select'}>
        <p class="hint">{selectHint(props.placementProblem, props.hasSelection)}</p>
      </Show>
      <Show when={props.brush.tool === 'ramp'}>
        <p class="hint">
          {props.ramp ? describeRamp(props.ramp) : 'Drag from one end to the other'}
        </p>
      </Show>
      <Show when={props.brush.tool === 'scatter'}>
        <label class="slider">
          Type
          <select
            onChange={(e) => {
              props.onScatter({ type: ENTITY_TYPES[e.currentTarget.selectedIndex].name })
              e.currentTarget.blur() // Gives the keyboard back to the camera.
            }}
          >
            {ENTITY_TYPES.map(({ name }) => (
              <option selected={name === props.scatter.type}>{name}</option>
            ))}
          </select>
        </label>
        <label class="slider">
          Spacing
          <input
            type="range"
            min={MIN_SPACING}
            max={MAX_SPACING}
            value={props.scatter.spacing}
            onInput={(e) => props.onScatter({ spacing: e.currentTarget.valueAsNumber })}
          />
          <output>{props.scatter.spacing}m</output>
        </label>
        <label class="slider">
          Density
          <input
            type="range"
            min={1}
            max={100}
            value={Math.round(props.scatter.density * 100)}
            onInput={(e) => props.onScatter({ density: e.currentTarget.valueAsNumber / 100 })}
          />
          <output>{Math.round(props.scatter.density * 100)}%</output>
        </label>
        <label class="slider">
          Variation
          <input
            type="range"
            min={0}
            max={MAX_VARIATION * 100}
            value={Math.round(props.scatter.variation * 100)}
            onInput={(e) => props.onScatter({ variation: e.currentTarget.valueAsNumber / 100 })}
          />
          <output>{Math.round(props.scatter.variation * 100)}%</output>
        </label>
      </Show>
      <Show when={props.brush.tool === 'unit'}>
        <label class="slider">
          Type
          <select
            onChange={(e) => {
              props.onUnit({ type: UNIT_TYPES[e.currentTarget.selectedIndex].name })
              e.currentTarget.blur() // Gives the keyboard back to the camera.
            }}
          >
            {UNIT_TYPES.map(({ name }) => (
              <option selected={name === props.unit.type}>{name}</option>
            ))}
          </select>
        </label>
        <TeamSelect team={props.unit.team} onChange={(team) => props.onUnit({ team })} />
        <p class="hint">
          {props.placementProblem ? `Can't go here: ${props.placementProblem}` : 'Click to place, drag to turn'}
        </p>
      </Show>
      <Show when={props.brush.tool === 'beacon'}>
        <label class="slider">
          Type
          <select
            onChange={(e) => {
              props.onBeacon({ type: BEACON_TYPES[e.currentTarget.selectedIndex].name })
              e.currentTarget.blur()
            }}
          >
            {BEACON_TYPES.map(({ name }) => (
              <option selected={name === props.beacon.type}>{name}</option>
            ))}
          </select>
        </label>
        <TeamSelect team={props.beacon.team} onChange={(team) => props.onBeacon({ team })} />
        <p class="hint">Click to place</p>
      </Show>
      <Show when={props.brush.tool === 'zone'}>
        <TeamSelect team={props.zone.team} onChange={(team) => props.onZone({ team })} />
        <p class="hint">Click each corner, then the first one again. Backspace takes one back, Esc stops</p>
      </Show>
      <Show when={props.brush.tool === 'path'}>
        <label class="toggle">
          <input
            type="checkbox"
            checked={props.brush.removePath}
            onChange={(e) => props.onBrush({ removePath: e.currentTarget.checked })}
          />
          Remove path
        </label>
        <Show when={!props.brush.removePath}>
          <label class="slider" title="With fewer stones, the ground shows between them">
            Density
            <input
              type="range"
              min={MIN_PATH_DENSITY * 100}
              max={100}
              value={Math.round(props.brush.pathDensity * 100)}
              onInput={(e) => props.onBrush({ pathDensity: e.currentTarget.valueAsNumber / 100 })}
            />
            <output>{Math.round(props.brush.pathDensity * 100)}%</output>
          </label>
          <p class="hint">Skips slopes over {MAX_PATH_SLOPE}°</p>
        </Show>
      </Show>
      <Show when={props.brush.tool === 'erase'}>
        <label class="slider">
          Density
          <input
            type="range"
            min={1}
            max={100}
            value={Math.round(props.brush.eraseDensity * 100)}
            onInput={(e) => props.onBrush({ eraseDensity: e.currentTarget.valueAsNumber / 100 })}
          />
          <output>{Math.round(props.brush.eraseDensity * 100)}%</output>
        </label>
      </Show>
      <Show when={GRADUAL_TOOLS.includes(props.brush.tool)}>
        <label class="slider">
          Strength
          <input
            type="range"
            min={1}
            max={100}
            value={Math.round(props.brush.strength * 100)}
            onInput={(e) => props.onBrush({ strength: e.currentTarget.valueAsNumber / 100 })}
          />
          <output>{Math.round(props.brush.strength * 100)}%</output>
        </label>
      </Show>
      <div class="buttons">
        <button type="button" title="Ctrl+Z" disabled={!props.canUndo} onClick={() => props.onUndo()}>
          Undo
        </button>
        <button type="button" title="Ctrl+Shift+Z" disabled={!props.canRedo} onClick={() => props.onRedo()}>
          Redo
        </button>
      </div>
    </section>
  )
}

function selectHint(problem: PlacementProblem | undefined, hasSelection: boolean): string {
  if (problem) return `Can't go here: ${problem}`
  return hasSelection ? 'Drag what is selected to move it' : 'Click to select'
}

function describeRamp({ length, rise }: RampSize): string {
  const angle = (Math.atan2(Math.abs(rise), length) * 180) / Math.PI
  const direction = rise < 0 ? 'down' : 'up'
  return `${length.toFixed(0)}m long, ${Math.abs(rise).toFixed(1)}m ${direction}, ${angle.toFixed(0)}° slope`
}
