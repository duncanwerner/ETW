import { Show } from 'solid-js'
import { formatHour } from './TimePanel.tsx'

const MARKS = Array.from({ length: 12 }, (_, i) => i)

/** A 12-hour clock showing game time, with a sun or moon to tell day from night. */
export function Clock(props: { hour: number }) {
  const isDay = () => props.hour >= 6 && props.hour < 18
  return (
    <svg viewBox="-50 -50 100 100" role="img" aria-label={`Time ${formatHour(props.hour)}`}>
      <circle class="face" r="48" />
      {MARKS.map((i) => (
        <line class="mark" y1={i % 3 === 0 ? -36 : -40} y2="-44" transform={`rotate(${i * 30})`} />
      ))}
      <Show when={isDay()} fallback={<path class="moon" d="M3 12a7 7 0 1 0 5 11a8 8 0 0 1 -5 -11z" />}>
        <circle class="sun" cy="19" r="6" />
      </Show>
      <line class="hour-hand" y1="5" y2="-24" transform={`rotate(${props.hour * 30})`} />
      <line class="minute-hand" y1="7" y2="-37" transform={`rotate(${(props.hour % 1) * 360})`} />
      <circle class="pivot" r="3" />
    </svg>
  )
}
