/** A slider for one value of what is selected. Changes show while dragging, and are done on release. */
export function ValueSlider(props: {
  label: string
  value: number
  min: number
  max: number
  unit: string
  onInput: (value: number) => void
  onDone: () => void
}) {
  return (
    <label class="slider">
      {props.label}
      <input
        type="range"
        min={props.min}
        max={props.max}
        value={Math.round(props.value)}
        onInput={(e) => props.onInput(e.currentTarget.valueAsNumber)}
        onChange={() => props.onDone()}
      />
      <output>
        {Math.round(props.value)}
        {props.unit}
      </output>
    </label>
  )
}

/** An angle in whole degrees, from 0 to 359. */
export function toDegrees(radians: number): number {
  return ((Math.round((radians * 180) / Math.PI) % 360) + 360) % 360
}

export function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180
}
