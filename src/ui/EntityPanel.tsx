import type { EntityChange } from '../editor/adjuster.ts'
import type { SelectedEntity } from '../editor/selection.ts'
import { burnDuration } from '../effects/burn.ts'
import { STATUS, type Entity, type EntityField } from '../world/entities.ts'
import { entityType } from '../world/entity-types.ts'
import { toDegrees, toRadians, ValueSlider } from './ValueSlider.tsx'

/** The values that have a control of their own. */
type AdjustableField = 'rotation' | 'scale' | 'strength' | 'integrity' | 'combustible'

/** How to show each of the others. Adding a field to entities requires adding it here or above. */
const FIELDS: Record<Exclude<EntityField, AdjustableField>, { label: string; format: (value: number, entity: Entity) => string }> = {
  x: { label: 'X (east)', format: (value) => `${value.toFixed(1)} m` },
  z: { label: 'Z (south)', format: (value) => `${value.toFixed(1)} m` },
  status: { label: 'Status', format: describeStatus },
  burnTime: { label: 'Burned', format: describeBurn },
  burnPace: {
    label: 'Burn speed',
    format: (value, entity) => (hasBurned(entity) ? `${value.toFixed(2)}x` : '–'),
  },
}
const NAMES = Object.keys(FIELDS) as (keyof typeof FIELDS)[]

/** Shows everything stored for the selected entity, and what it has in common with its type. */
export function EntityPanel(props: {
  entity: SelectedEntity
  onAdjust: (change: EntityChange) => void
  /** The changes so far belong together, and nothing more comes. */
  onDone: () => void
  onRemove: () => void
  onClose: () => void
}) {
  const type = () => entityType(props.entity.type)
  return (
    <section class="panel entity-panel" aria-label="Selected entity">
      <header>
        <h2>{props.entity.type}</h2>
        <button type="button" aria-label="Close" title="Shortcut: Esc" onClick={() => props.onClose()}>
          ×
        </button>
      </header>
      <dl class="stats">
        <dt>Id</dt>
        <dd>{props.entity.id}</dd>
        {NAMES.map((name) => (
          <>
            <dt>{FIELDS[name].label}</dt>
            <dd>{FIELDS[name].format(props.entity[name], props.entity)}</dd>
          </>
        ))}
      </dl>
      <ValueSlider
        label="Rotation" min={0} max={359} unit="°"
        value={toDegrees(props.entity.rotation)}
        onInput={(value) => props.onAdjust({ rotation: toRadians(value) })}
        onDone={props.onDone}
      />
      <ValueSlider
        label="Scale" min={25} max={300} unit="%"
        value={props.entity.scale * 100}
        onInput={(value) => props.onAdjust({ scale: value / 100 })}
        onDone={props.onDone}
      />
      <ValueSlider
        label="Strength" min={0} max={100} unit="%"
        value={props.entity.strength * 100}
        onInput={(value) => props.onAdjust({ strength: value / 100 })}
        onDone={props.onDone}
      />
      <ValueSlider
        label="Integrity" min={1} max={100} unit="%"
        value={props.entity.integrity * 100}
        onInput={(value) => props.onAdjust({ integrity: value / 100 })}
        onDone={props.onDone}
      />
      <label class="toggle">
        <input
          type="checkbox"
          checked={props.entity.combustible !== 0}
          onChange={(e) => {
            props.onAdjust({ combustible: e.currentTarget.checked ? 1 : 0 })
            props.onDone()
          }}
        />
        Combustible
      </label>
      <h3>All of this type</h3>
      <dl class="stats">
        <dt>Tilts</dt>
        <dd>{type().tilts ? 'yes' : 'no'}</dd>
        <dt>Traversible</dt>
        <dd>{type().traversible ? 'yes' : 'no'}</dd>
        <dt>Size</dt>
        <dd>{type().model.size} m</dd>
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

function hasBurned({ status, burnTime }: Entity): boolean {
  return burnTime > 0 || (status & STATUS.burning) !== 0
}

/** The share that has burned, and how long all of it takes when the game runs at its usual speed. */
function describeBurn(burnTime: number, entity: Entity): string {
  if (!hasBurned(entity)) return '–'
  const { model, burnsAway } = entityType(entity.type)
  const duration = burnDuration(model.size, burnsAway)
  const percent = Math.floor((burnTime / duration) * 100)
  return `${percent}% of ${(duration / entity.burnPace).toFixed(0)} s`
}

export function describeStatus(status: number): string {
  const active = Object.entries(STATUS).filter(([, flag]) => status & flag)
  return active.map(([name]) => name).join(', ') || 'none'
}
