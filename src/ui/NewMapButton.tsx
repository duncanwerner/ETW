import { createSignal } from 'solid-js'
import { MAX_HEIGHT, MIN_HEIGHT } from '../world/heightmap.ts'
import type { GameMap } from '../world/map-store.ts'
import { createFlatMap, FLAT_MAP_SIZE, generateMap, MAP_SHAPES, MAX_SEED } from '../world/maps.ts'

/** A button that opens a dialog for creating a map, either generated or flat. */
export function NewMapButton(props: {
  /** The current map's seed, offered as a starting point. */
  seed: number | undefined
  disabled: boolean
  onCreate: (map: GameMap) => void
}) {
  let dialog!: HTMLDialogElement
  let shape!: HTMLSelectElement
  let seed!: HTMLInputElement
  let elevation!: HTMLInputElement
  const [fixedSeed, setFixedSeed] = createSignal(false)
  const [flat, setFlat] = createSignal(false)

  const open = () => {
    seed.value = String(props.seed ?? 1)
    dialog.showModal()
  }

  const create = (event: SubmitEvent) => {
    event.preventDefault()
    dialog.close()
    if (flat()) {
      props.onCreate(createFlatMap(elevation.valueAsNumber))
      return
    }
    const chosen = fixedSeed() ? seed.valueAsNumber : Date.now() % (MAX_SEED + 1)
    props.onCreate(generateMap(MAP_SHAPES[shape.selectedIndex], chosen))
  }

  return (
    <>
      <button type="button" disabled={props.disabled} onClick={open}>
        New map
      </button>
      <dialog
        ref={(el) => {
          dialog = el
          // Keep typing in the dialog from triggering the game's shortcuts.
          el.addEventListener('keydown', (event) => event.stopPropagation())
        }}
        class="new-map"
        aria-labelledby="new-map-title"
      >
        <form onSubmit={create}>
          <h2 id="new-map-title">New map</h2>
          <label>
            Shape
            <select
              ref={(el) => (shape = el)}
              // The flat map comes after all the generated ones.
              onChange={(e) => setFlat(e.currentTarget.selectedIndex === MAP_SHAPES.length)}
            >
              {/* Without this, whichever option is added first starts out selected. */}
              {MAP_SHAPES.map((option, i) => (
                <option selected={i === 0}>{option.name}</option>
              ))}
              <option>Flat test area, {FLAT_MAP_SIZE}m</option>
            </select>
          </label>
          <label class="elevation" hidden={!flat()}>
            Elevation (m)
            <input
              ref={(el) => (elevation = el)}
              type="number"
              value="10"
              min={MIN_HEIGHT}
              max={Math.floor(MAX_HEIGHT)}
              step="any"
              required
              disabled={!flat()}
            />
          </label>
          <fieldset hidden={flat()}>
            <legend>Seed</legend>
            <label>
              <input type="radio" name="seed" checked onChange={() => setFixedSeed(false)} />
              Time-based
            </label>
            <label>
              <input type="radio" name="seed" onChange={() => setFixedSeed(true)} />
              Fixed
              <input
                ref={(el) => (seed = el)}
                type="number"
                aria-label="Fixed seed"
                min="0"
                max={MAX_SEED}
                step="1"
                required
                disabled={flat() || !fixedSeed()}
              />
            </label>
          </fieldset>
          <p>This replaces the current map. Export it first if you want to keep it.</p>
          <div class="buttons">
            <button type="submit">Create</button>
            <button type="button" onClick={() => dialog.close()}>
              Cancel
            </button>
          </div>
        </form>
      </dialog>
    </>
  )
}
