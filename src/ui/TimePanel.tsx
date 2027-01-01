import { Show } from 'solid-js'
import { MAX_DAY_MINUTES, MIN_DAY_MINUTES, type TimeSettings } from '../settings.ts'

export function TimePanel(props: {
  time: TimeSettings
  onChange: (change: Partial<TimeSettings>) => void
}) {
  return (
    <>
      <label class="slider">
        Time
        <input
          type="range"
          min={0}
          max={24}
          step={0.25}
          value={props.time.hour}
          onInput={(e) => props.onChange({ hour: e.currentTarget.valueAsNumber % 24 })}
        />
        <output>{formatHour(props.time.hour)}</output>
      </label>
      <label class="toggle">
        <input
          type="checkbox"
          checked={props.time.running}
          onChange={(e) => props.onChange({ running: e.currentTarget.checked })}
        />
        Day-night cycle
      </label>
      <Show when={props.time.running}>
        <label class="slider">
          Day lasts
          <input
            type="range"
            min={MIN_DAY_MINUTES}
            max={MAX_DAY_MINUTES}
            value={props.time.dayMinutes}
            onInput={(e) => props.onChange({ dayMinutes: e.currentTarget.valueAsNumber })}
          />
          <output>{props.time.dayMinutes} min</output>
        </label>
      </Show>
    </>
  )
}

/** Formats an hour of the day, such as 14.5, as 14:30. */
export function formatHour(hour: number): string {
  const minutes = Math.floor(hour * 60) % (24 * 60)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}
