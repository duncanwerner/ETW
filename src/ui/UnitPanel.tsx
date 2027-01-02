import type { UnitChange } from '../editor/adjuster.ts'
import type { SelectedUnit } from '../editor/selection.ts'
import type { LocalMapState } from '../render/game-view.ts'
import { SENSOR_COLORS } from '../render/sensor-view.ts'
import type { Lamp, Sensor } from '../world/sensors.ts'
import { isMobile, unitType, type Medium } from '../world/unit-types.ts'
import { describeStatus } from './EntityPanel.tsx'
import { LocalMapView } from './LocalMapView.tsx'
import { TeamSelect } from './TeamSelect.tsx'
import { toDegrees, toRadians, ValueSlider } from './ValueSlider.tsx'

const MEDIA: readonly Medium[] = ['land', 'water', 'air']

/** Shows everything stored for the selected unit, and what it has in common with its type. */
export function UnitPanel(props: {
  unit: SelectedUnit
  /** Reads the unit's own map, as it is now. */
  readMap: () => LocalMapState | undefined
  sensorView: boolean
  onSensorView: (show: boolean) => void
  /** Whether the camera follows it. */
  following: boolean
  onFollow: (isFollowing: boolean) => void
  onAdjust: (change: UnitChange) => void
  /** The changes so far belong together, and nothing more comes. */
  onDone: () => void
  onRemove: () => void
  onClose: () => void
}) {
  const type = () => unitType(props.unit.type)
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
      <div class="buttons">
        <button
          type="button"
          title="Show what its sensors see now. Dark ground is in reach, but hidden."
          aria-pressed={props.sensorView ? 'true' : 'false'}
          disabled={type().sensors.length === 0}
          onClick={() => props.onSensorView(!props.sensorView)}
        >
          Sensor view
        </button>
        <button
          type="button"
          title="Keep the camera behind it. Zoom, turn and tilt as usual. Moving the camera ends it."
          aria-pressed={props.following ? 'true' : 'false'}
          onClick={() => props.onFollow(!props.following)}
        >
          Follow
        </button>
      </div>
      <dl class="stats">
        <dt>Id</dt>
        <dd>{props.unit.id}</dd>
        <dt>X (east)</dt>
        <dd>{props.unit.x.toFixed(1)} m</dd>
        <dt>Z (south)</dt>
        <dd>{props.unit.z.toFixed(1)} m</dd>
        <dt>Speed</dt>
        <dd>{props.unit.speed.toFixed(1)} m/s</dd>
        <dt>Status</dt>
        <dd>{describeStatus(props.unit.status)}</dd>
      </dl>
      <TeamSelect
        team={props.unit.team}
        onChange={(team) => {
          props.onAdjust({ team })
          props.onDone()
        }}
      />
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
      <label class="toggle">
        <input
          type="checkbox"
          checked={props.unit.lamp}
          disabled={type().lamp === undefined}
          onChange={(e) => {
            props.onAdjust({ lamp: e.currentTarget.checked })
            props.onDone()
          }}
        />
        Lamp on
      </label>
      <h3>All of this type</h3>
      <dl class="stats">
        <dt>Operates on</dt>
        <dd>{media().join(', ')}</dd>
        <dt>Top speed</dt>
        <dd>{isMobile(type()) ? `${media().map((medium) => type().maxSpeed[medium]).join(', ')} m/s` : 'immobile'}</dd>
        {type().sensors.map((sensor) => (
          <>
            <dt class="sensor">
              <span class="swatch" style={{ background: SENSOR_COLORS[sensor.kind] }} />
              {sensor.kind}
            </dt>
            <dd>
              {sensor.range} m, {sensor.fieldOfView}°
              <br />
              {describeDirection(sensor)}
            </dd>
          </>
        ))}
        <dt>Lamp</dt>
        <dd>{describeLamp(type().lamp)}</dd>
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

function describeLamp(lamp: Lamp | undefined): string {
  return lamp ? `${lamp.range} m, ${lamp.fieldOfView}°` : 'none'
}

function describeDirection({ direction, sweep }: Sensor): string {
  if (sweep && sweep.angle >= 360) return `turns in ${sweep.period} s`
  const middle = direction === 0 ? 'ahead' : `at ${direction}°`
  return sweep ? `${middle} ±${sweep.angle / 2}°` : middle
}

function describeDepth({ operatesOn, minDepth, maxDepth }: ReturnType<typeof unitType>): string {
  if (operatesOn.air || (operatesOn.land && operatesOn.water && maxDepth >= minDepth)) return 'any'
  if (operatesOn.water) return `from ${minDepth} m`
  return maxDepth > 0 ? `up to ${maxDepth} m` : 'none'
}
