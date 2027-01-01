import type { SelectedEntity } from '../editor/selection.ts'
import { ENTITY_FIELDS, STATUS, type EntityField } from '../world/entities.ts'

/** How to show each value. Adding a field to entities requires adding it here. */
const FIELDS: Record<EntityField, { label: string; format: (value: number) => string }> = {
  x: { label: 'X (east)', format: (value) => `${value.toFixed(1)} m` },
  z: { label: 'Z (south)', format: (value) => `${value.toFixed(1)} m` },
  rotation: { label: 'Rotation', format: (value) => `${((value * 180) / Math.PI).toFixed(0)}°` },
  scale: { label: 'Scale', format: (value) => value.toFixed(2) },
  strength: { label: 'Strength', format: (value) => value.toFixed(2) },
  integrity: { label: 'Integrity', format: (value) => value.toFixed(2) },
  combustible: { label: 'Combustible', format: (value) => (value ? 'yes' : 'no') },
  status: { label: 'Status', format: describeStatus },
  burnTime: { label: 'Burn time', format: (value) => `${value.toFixed(1)} s` },
}
const NAMES = Object.keys(ENTITY_FIELDS) as EntityField[]

/** Shows everything stored for the selected entity. */
export function EntityPanel(props: { entity: SelectedEntity; onClose: () => void }) {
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
            <dd>{FIELDS[name].format(props.entity[name])}</dd>
          </>
        ))}
      </dl>
    </section>
  )
}

function describeStatus(status: number): string {
  const active = Object.entries(STATUS).filter(([, flag]) => status & flag)
  return active.map(([name]) => name).join(', ') || 'none'
}
