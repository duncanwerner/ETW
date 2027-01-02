import { Show } from 'solid-js'
import type { SelectedZone } from '../editor/selection.ts'
import { MIN_CORNERS, zoneArea } from '../world/zones.ts'
import { TeamSelect } from './TeamSelect.tsx'

/** Shows the selected zone. */
export function ZonePanel(props: {
  zone: SelectedZone
  onTeam: (team: string) => void
  /** Removes the corner that is selected. */
  onRemoveCorner: () => void
  onRemove: () => void
  onClose: () => void
}) {
  return (
    <section class="panel entity-panel" aria-label="Selected zone">
      <header>
        <h2>exclusive zone</h2>
        <button type="button" aria-label="Close" title="Shortcut: Esc" onClick={() => props.onClose()}>
          ×
        </button>
      </header>
      <dl class="stats">
        <dt>Id</dt>
        <dd>{props.zone.id}</dd>
        <dt>Corners</dt>
        <dd>
          {props.zone.corner === undefined ? '' : `${props.zone.corner + 1} of `}
          {props.zone.corners.length}
        </dd>
        <dt>Area</dt>
        <dd>{Math.round(zoneArea(props.zone)).toLocaleString()} m²</dd>
      </dl>
      <TeamSelect team={props.zone.team} onChange={(team) => props.onTeam(team)} />
      <p class="hint">Drag a post to move that corner. Delete removes the corner you clicked, or else the zone.</p>
      <p class="hint">Will keep other teams from building here. Has no effect yet.</p>
      <div class="buttons">
        <Show when={props.zone.corner !== undefined && props.zone.corners.length > MIN_CORNERS}>
          <button type="button" title="Shortcut: Delete" onClick={() => props.onRemoveCorner()}>
            Remove corner
          </button>
        </Show>
        <button type="button" onClick={() => props.onRemove()}>
          Remove zone
        </button>
      </div>
    </section>
  )
}
