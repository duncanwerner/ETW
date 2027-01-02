import { createSignal, onSettled, Show } from 'solid-js'
import {
  EFFECT_KINDS,
  EFFECT_STYLES,
  EFFECTS,
  type EffectKind,
  type EffectStyle,
} from '../effects/effect-types.ts'
import { ENTITY_TYPES } from '../world/entity-types.ts'
import { formatHour } from '../ui/TimePanel.tsx'
import { Stage, type StageSettings, type StageStats } from './stage.ts'

const STYLES = Object.keys(EFFECT_STYLES) as EffectStyle[]
const KIND_LABELS: Record<EffectKind, string> = {
  fire: 'Fire',
  smoke: 'Smoke',
  explosion: 'Explosion',
  lightning: 'Lightning',
  tree: 'Burning tree',
}
const TREES = ENTITY_TYPES.filter(({ defaults }) => defaults.combustible).map(({ name }) => name)
/** Effects that end by themselves. */
const ENDING: readonly EffectKind[] = ['explosion', 'lightning']
const COPIES = [1, 4, 25, 100]
const DISTANCES = [
  { label: 'Close', meters: 22 },
  { label: 'Normal', meters: 70 },
  { label: 'Far', meters: 250 },
  { label: 'Farthest', meters: 450 },
]

/** Shows particle effects in different styles, to compare and tune them. */
export function EffectsLab() {
  let canvas!: HTMLCanvasElement
  let stage: Stage | undefined
  const query = new URLSearchParams(location.search)
  const firstKind = EFFECT_KINDS.find((name) => name === query.get('effect')) ?? 'fire'
  const firstStyle = STYLES.find((name) => name === query.get('style')) ?? 'animated'
  const [kind, setKind] = createSignal<EffectKind>(firstKind)
  const [style, setStyle] = createSignal<EffectStyle>(firstStyle)
  const [stats, setStats] = createSignal<StageStats>()
  const [error, setError] = createSignal<string>()

  const settings: StageSettings = {
    type: EFFECTS[firstKind][firstStyle],
    tree: firstKind === 'tree' ? TREES[0] : undefined,
    lightning: firstKind === 'lightning',
    skyFlash: true,
    ends: ENDING.includes(firstKind),
    scale: 1,
    amount: 1,
    ringScale: 1,
    lightShadows: true,
    copies: 1,
    wind: 1,
    speed: 1,
    hour: 14.5,
  }
  let chosenTree = TREES[0]
  const [shown, setShown] = createSignal({ ...settings })

  const update = (change: Partial<StageSettings>) => {
    Object.assign(settings, change)
    setShown({ ...settings })
    stage?.configure({ ...settings })
  }

  const choose = (nextKind: EffectKind, nextStyle: EffectStyle) => {
    setKind(nextKind)
    setStyle(nextStyle)
    setError(undefined)
    // Kept in the address, so that the choice survives a refresh.
    const url = new URL(location.href)
    url.searchParams.set('effect', nextKind)
    url.searchParams.set('style', nextStyle)
    window.history.replaceState(null, '', url)
    // Only from far away does all of a bolt fit in view.
    if (nextKind === 'lightning' && !settings.lightning) stage?.setDistance(450)
    update({
      type: EFFECTS[nextKind][nextStyle],
      tree: nextKind === 'tree' ? chosenTree : undefined,
      lightning: nextKind === 'lightning',
      ends: ENDING.includes(nextKind),
    })
  }

  onSettled(() => {
    stage = new Stage(canvas, { ...settings }, { stats: setStats, error: setError })
    if (settings.lightning) stage.setDistance(450)
    return () => {
      stage?.dispose()
      stage = undefined
    }
  })

  return (
    <>
      <canvas ref={(el) => (canvas = el)} class="game" />
      <div class="panel">
        <div class="choices">
          {EFFECT_KINDS.map((name) => (
            <button
              type="button"
              aria-pressed={kind() === name ? 'true' : 'false'}
              onClick={() => choose(name, style())}
            >
              {KIND_LABELS[name]}
            </button>
          ))}
        </div>
        <div class="choices styles">
          {STYLES.map((name) => (
            <button
              type="button"
              aria-pressed={style() === name ? 'true' : 'false'}
              onClick={() => choose(kind(), name)}
            >
              {EFFECT_STYLES[name]}
            </button>
          ))}
        </div>
        <Show when={kind() === 'tree'}>
          <label class="toggle">
            Tree
            <select
              onChange={(e) => {
                chosenTree = e.currentTarget.value
                update({ tree: chosenTree })
              }}
            >
              {TREES.map((name) => (
                <option selected={name === shown().tree}>{name}</option>
              ))}
            </select>
          </label>
        </Show>
        <Slider label="Size" min={25} max={300} value={shown().scale * 100} unit="%" onInput={(value) => update({ scale: value / 100 })} />
        <Slider label="Amount" min={25} max={300} value={shown().amount * 100} unit="%" onInput={(value) => update({ amount: value / 100 })} />
        <Show when={ENDING.includes(kind())}>
          <Slider label="Ring" min={25} max={300} value={shown().ringScale * 100} unit="%" onInput={(value) => update({ ringScale: value / 100 })} />
        </Show>
        <Slider label="Wind" min={0} max={15} value={shown().wind} unit=" m/s" onInput={(wind) => update({ wind })} />
        <Slider label="Speed" min={0} max={200} value={shown().speed * 100} unit="%" onInput={(value) => update({ speed: value / 100 })} />
        <label class="slider">
          Time
          <input
            type="range"
            min={0}
            max={24}
            step={0.25}
            value={shown().hour}
            onInput={(e) => update({ hour: e.currentTarget.valueAsNumber % 24 })}
          />
          <output>{formatHour(shown().hour)}</output>
        </label>
        <label class="toggle">
          <input
            type="checkbox"
            checked={shown().lightShadows}
            onChange={(e) => update({ lightShadows: e.currentTarget.checked })}
          />
          Shadows from fire and blasts
        </label>
        <Show when={kind() === 'lightning'}>
          <label class="toggle">
            <input
              type="checkbox"
              checked={shown().skyFlash}
              onChange={(e) => update({ skyFlash: e.currentTarget.checked })}
            />
            Flash in the sky
          </label>
        </Show>
        <label class="toggle">
          Copies
          <select onChange={(e) => update({ copies: Number(e.currentTarget.value) })}>
            {COPIES.map((count) => (
              <option value={count}>{count}</option>
            ))}
          </select>
        </label>
        <div class="buttons">
          {DISTANCES.map(({ label, meters }) => (
            <button type="button" title={`From ${meters}m away`} onClick={() => stage?.setDistance(meters)}>
              {label}
            </button>
          ))}
          <button type="button" onClick={() => stage?.restart()}>
            Restart
          </button>
        </div>
        <p class="hint">Click the ground to add one there. Drag to turn, scroll to zoom.</p>
        <Show when={error()}>
          {(message) => <p class="error">{message()}. README.md explains how to get them.</p>}
        </Show>
        <Show when={stats()}>
          {(latest) => (
            <dl class="stats">
              <dt>Frames per second</dt>
              <dd>{latest().fps.toFixed(0)}</dd>
              <dt>CPU per frame</dt>
              <dd>{latest().cpuMs.toFixed(1)}ms</dd>
              <dt>Particles</dt>
              <dd>{latest().particles.toLocaleString()}</dd>
              <dt>Draw calls</dt>
              <dd>{latest().drawCalls}</dd>
            </dl>
          )}
        </Show>
      </div>
    </>
  )
}

function Slider(props: {
  label: string
  min: number
  max: number
  value: number
  unit: string
  onInput: (value: number) => void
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
      />
      <output>
        {Math.round(props.value)}
        {props.unit}
      </output>
    </label>
  )
}
