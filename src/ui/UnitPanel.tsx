import type { UnitChange } from '../editor/adjuster.ts'
import type { SelectedUnit } from '../editor/selection.ts'
import type { LocalMapState } from '../render/game-view.ts'
import { TEAM_COLORS } from '../render/team-colors.ts'
import { isMobile, unitType, type Medium } from '../world/unit-types.ts'
import { describeStatus } from './EntityPanel.tsx'
import { LocalMapView } from './LocalMapView.tsx'
import { toDegrees, toRadians, ValueSlider } from './ValueSlider.tsx'

const MEDIA: readonly Medium[] = ['land', 'water', 'air']

/** Shows everything stored for the selected unit, and what it has in common with its type. */
export function UnitPanel(props: {
  unit: SelectedUnit
  /** Reads the unit's own map, as it is now. */
  readMap: () => LocalMapState | undefined
  onAdjust: (change: UnitChange) => void
  /** The changes so far belong together, and nothing more comes. */
  onDone: () => void
  onRemove: () => void
  onClose: () => void
}) {
  const type = () => unitType(props.unit.type)
  // A map can have teams that the editor doesn't offer.
  const teams = () => [...new Set([...Object.keys(TEAM_COLORS), props.unit.team])]
  const media = () => MEDIA.filter((medium) => type().operatesOn[medium])
  return (
    <section class="panel entity-panel" aria-label="Selected unit">
      <header>
        <h2>{props.unit.type}</h2>
        <button type="button" aria-label="Close" title="Shortcut: Esc" onClick={() => props.onClose()}>
          ×
        </button>
      </header>
      <LocalMapView read={() => props.readMap()} />
      <dl class="stats">
        <dt>Id</dt>
        <dd>{props.unit.id}</dd>
        <dt>X (east)</dt>
        <dd>{props.unit.x.toFixed(1)} m</dd>
        <dt>Z (south)</dt>
        <dd>{props.unit.z.toFixed(1)} m</dd>
        <dt>Status</dt>
        <dd>{describeStatus(props.unit.status)}</dd>
      </dl>
      <label class="slider">
        Team
        <select
          onChange={(e) => {
            props.onAdjust({ team: teams()[e.currentTarget.selectedIndex] })
            props.onDone()
            e.currentTarget.blur() // Gives the keyboard back to the camera.
          }}
        >
          {teams().map((team) => (
            <option selected={team === props.unit.team}>{team}</option>
          ))}
        </select>
      </label>
      <ValueSlider
        label="Heading" min={0} max={359} unit="°"
        value={toDegrees(props.unit.heading)}
        onInput={(value) => props.onAdjust({ heading: toRadians(value) })}
        onDone={props.onDone}
      />
      <ValueSlider
        label="Integrity" min={1} max={100} unit="%"
        value={props.unit.integrity * 100}
        onInput={(value) => props.onAdjust({ integrity: value / 100 })}
        onDone={props.onDone}
      />
      <h3>All of this type</h3>
      <dl class="stats">
        <dt>Operates on</dt>
        <dd>{media().join(', ')}</dd>
        <dt>Top speed</dt>
        <dd>{isMobile(type()) ? `${media().map((medium) => type().maxSpeed[medium]).join(', ')} m/s` : 'immobile'}</dd>
        <dt>Strength</dt>
        <dd>{type().strength.toFixed(2)}</dd>
        <dt>Combustible</dt>
        <dd>{type().combustible ? 'yes' : 'no'}</dd>
        <dt>Steepest</dt>
        <dd>{type().operatesOn.land ? `${type().maxSlope}°` : '–'}</dd>
        <dt>Water depth</dt>
        <dd>{describeDepth(type())}</dd>
        <dt>Footprint</dt>
        <dd>{type().footprint} m</dd>
      </dl>
      <div class="buttons">
        <button type="button" title="Shortcut: Delete" onClick={() => props.onRemove()}>
          Remove
        </button>
      </div>
    </section>
  )
}

function describeDepth({ operatesOn, minDepth, maxDepth }: ReturnType<typeof unitType>): string {
  if (operatesOn.air || (operatesOn.land && operatesOn.water && maxDepth >= minDepth)) return 'any'
  if (operatesOn.water) return `from ${minDepth} m`
  return maxDepth > 0 ? `up to ${maxDepth} m` : 'none'
}
