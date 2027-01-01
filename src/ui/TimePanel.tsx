export function TimePanel(props: {
  /** The time of day when a game starts. */
  hour: number
  onChange: (hour: number) => void
}) {
  return (
    <label class="slider">
      Starts at
      <input
        type="range"
        min={0}
        max={24}
        step={0.25}
        value={props.hour}
        onInput={(e) => props.onChange(e.currentTarget.valueAsNumber % 24)}
      />
      <output>{formatHour(props.hour)}</output>
    </label>
  )
}

/** Formats an hour of the day, such as 14.5, as 14:30. */
export function formatHour(hour: number): string {
  const minutes = Math.floor(hour * 60) % (24 * 60)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}
