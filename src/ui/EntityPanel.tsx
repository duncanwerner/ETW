import type { SelectedEntity } from '../editor/selection.ts'
import { burnDuration } from '../effects/burn.ts'
import { ENTITY_FIELDS, STATUS, type Entity, type EntityField } from '../world/entities.ts'
import { entityType } from '../world/entity-types.ts'

/** How to show each value. Adding a field to entities requires adding it here. */
const FIELDS: Record<EntityField, { label: string; format: (value: number, entity: Entity) => string }> = {
  x: { label: 'X (east)', format: (value) => `${value.toFixed(1)} m` },
  z: { label: 'Z (south)', format: (value) => `${value.toFixed(1)} m` },
  rotation: { label: 'Rotation', format: (value) => `${((value * 180) / Math.PI).toFixed(0)}°` },
  scale: { label: 'Scale', format: (value) => value.toFixed(2) },
  strength: { label: 'Strength', format: (value) => value.toFixed(2) },
  integrity: { label: 'Integrity', format: (value) => value.toFixed(2) },
  combustible: { label: 'Combustible', format: (value) => (value ? 'yes' : 'no') },
  status: { label: 'Status', format: describeStatus },
  burnTime: { label: 'Burned', format: describeBurn },
  burnPace: {
    label: 'Burn speed',
    format: (value, entity) => (hasBurned(entity) ? `${value.toFixed(2)}x` : '–'),
  },
}
const NAMES = Object.keys(ENTITY_FIELDS) as EntityField[]

/** Shows everything stored for the selected entity, and what it has in common with its type. */
export function EntityPanel(props: { entity: SelectedEntity; onClose: () => void }) {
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

function describeStatus(status: number): string {
  const active = Object.entries(STATUS).filter(([, flag]) => status & flag)
  return active.map(([name]) => name).join(', ') || 'none'
}
