import { Show } from 'solid-js'
import type { OverlaySettings } from '../settings.ts'

export function OverlayPanel(props: {
  overlay: OverlaySettings
  onChange: (change: Partial<OverlaySettings>) => void
}) {
  return (
    <>
      <label class="toggle">
        <input
          type="checkbox"
          checked={props.overlay.visible}
          onChange={(e) => props.onChange({ visible: e.currentTarget.checked })}
        />
        Ground overlay (2m cells)
      </label>
      <Show when={props.overlay.visible}>
        <label class="slider">
          Slope
          <input
            type="range"
            min={0}
            max={60}
            value={props.overlay.maxSlope}
            onInput={(e) => props.onChange({ maxSlope: e.currentTarget.valueAsNumber })}
          />
          <output>{props.overlay.maxSlope}°</output>
        </label>
        <label class="slider">
          Depth
          <input
            type="range"
            min={0}
            max={20}
            step={0.5}
            value={props.overlay.maxDepth}
            onInput={(e) => props.onChange({ maxDepth: e.currentTarget.valueAsNumber })}
          />
          <output>{props.overlay.maxDepth}m</output>
        </label>
        <div class="legend">
          <span class="ok">Within limits</span>
          <span class="steep">Too steep</span>
          <span class="deep">Too deep</span>
          <span class="occupied">Occupied</span>
        </div>
      </Show>
    </>
  )
}
