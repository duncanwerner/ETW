import { Show } from 'solid-js'
import type { ClockState } from '../game/game-clock.ts'
import { MAX_DAY_MINUTES, MIN_DAY_MINUTES } from '../settings.ts'
import { formatHour } from './TimePanel.tsx'

/** Buttons that start, pause and end a game, with the time in it. */
export function PlayControls(props: {
  state: ClockState
  /** False until there is a map to play on. */
  ready: boolean
  day: number
  hour: number
  /** Real minutes that a full day and night take. */
  dayMinutes: number
  /** Of the last game, if there was one. */
  seed: number | undefined
  onPlay: () => void
  onReplay: () => void
  onPause: () => void
  onStop: () => void
  onDayMinutes: (minutes: number) => void
}) {
  return (
    <div class="play-controls">
      <div class="buttons">
        <button
          type="button"
          disabled={!props.ready}
          aria-pressed={props.state === 'playing' ? 'true' : 'false'}
          onClick={() => props.onPlay()}
        >
          Play
        </button>
        <button
          type="button"
          disabled={props.state === 'stopped'}
          aria-pressed={props.state === 'paused' ? 'true' : 'false'}
          onClick={() => props.onPause()}
        >
          Pause
        </button>
        <button type="button" disabled={props.state === 'stopped'} onClick={() => props.onStop()}>
          Stop
        </button>
        <button
          type="button"
          disabled={!props.ready || props.state !== 'stopped' || props.seed === undefined}
          title={`Plays the last game again${props.seed === undefined ? '' : ` (seed ${props.seed})`}. It goes the same way until you do something different.`}
          onClick={() => props.onReplay()}
        >
          Replay
        </button>
        <output>
          Day {props.day}, {formatHour(props.hour)}
        </output>
      </div>
      <label class="slider">
        Day lasts
        <input
          type="range"
          min={MIN_DAY_MINUTES}
          max={MAX_DAY_MINUTES}
          value={props.dayMinutes}
          onInput={(e) => props.onDayMinutes(e.currentTarget.valueAsNumber)}
        />
        <output>{props.dayMinutes} min</output>
      </label>
      <Show when={props.state !== 'stopped'}>
        <p class="hint">Changes to the map are discarded on Stop</p>
      </Show>
    </div>
  )
}
