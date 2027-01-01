import { Show } from 'solid-js'
import type { RampSize, Tool } from '../editor/terrain-editor.ts'
import { MAX_RADIUS, MIN_RADIUS, type BrushSettings } from '../settings.ts'

/** In keyboard order: the first is selected with 1, and so on. */
export const TOOLS: readonly { id: Tool; label: string }[] = [
  { id: 'raise', label: 'Raise' },
  { id: 'lower', label: 'Lower' },
  { id: 'smooth', label: 'Smooth' },
  { id: 'flatten', label: 'Flatten' },
  { id: 'ramp', label: 'Ramp' },
]

export function EditPanel(props: {
  brush: BrushSettings
  ramp: RampSize | undefined
  canUndo: boolean
  canRedo: boolean
  onBrush: (change: Partial<BrushSettings>) => void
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
        {TOOLS.map((tool, index) => (
          <button
            type="button"
            title={`Shortcut: ${index + 1}`}
            aria-pressed={props.brush.tool === tool.id ? 'true' : 'false'}
            onClick={() => props.onBrush({ tool: tool.id })}
          >
            {tool.label}
          </button>
        ))}
      </div>
      <Show when={props.brush.tool}>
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
      <Show when={props.brush.tool === 'ramp'}>
        <p class="hint">
          {props.ramp ? describeRamp(props.ramp) : 'Drag from one end to the other'}
        </p>
      </Show>
      <Show when={props.brush.tool && props.brush.tool !== 'ramp'}>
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

function describeRamp({ length, rise }: RampSize): string {
  const angle = (Math.atan2(Math.abs(rise), length) * 180) / Math.PI
  const direction = rise < 0 ? 'down' : 'up'
  return `${length.toFixed(0)}m long, ${Math.abs(rise).toFixed(1)}m ${direction}, ${angle.toFixed(0)}° slope`
}
