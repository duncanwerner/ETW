import type { SelectedBeacon } from '../editor/selection.ts'
import { TeamSelect } from './TeamSelect.tsx'

/** Shows the selected beacon. */
export function BeaconPanel(props: {
  beacon: SelectedBeacon
  onTeam: (team: string) => void
  onRemove: () => void
  onClose: () => void
}) {
  return (
    <section class="panel entity-panel" aria-label="Selected beacon">
      <header>
        <h2>{props.beacon.type}</h2>
        <button type="button" aria-label="Close" title="Shortcut: Esc" onClick={() => props.onClose()}>
          ×
        </button>
      </header>
      <dl class="stats">
        <dt>Id</dt>
        <dd>{props.beacon.id}</dd>
        <dt>X (east)</dt>
        <dd>{props.beacon.x.toFixed(1)} m</dd>
        <dt>Z (south)</dt>
        <dd>{props.beacon.z.toFixed(1)} m</dd>
      </dl>
      <TeamSelect team={props.beacon.team} onChange={(team) => props.onTeam(team)} />
      <p class="hint">Known to all units of its team</p>
      <div class="buttons">
        <button type="button" title="Shortcut: Delete" onClick={() => props.onRemove()}>
          Remove
        </button>
      </div>
    </section>
  )
}
