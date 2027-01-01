import { createSignal } from 'solid-js'
import { MAP_SHAPES, MAX_SEED, type MapShape } from '../world/maps.ts'

/** A button that opens a dialog for choosing a new map's shape and seed. */
export function NewMapButton(props: {
  /** The current map's seed, offered as a starting point. */
  seed: number | undefined
  onCreate: (shape: MapShape, seed: number) => void
}) {
  let dialog!: HTMLDialogElement
  let shape!: HTMLSelectElement
  let seed!: HTMLInputElement
  const [fixedSeed, setFixedSeed] = createSignal(false)

  const open = () => {
    seed.value = String(props.seed ?? 1)
    dialog.showModal()
  }

  const create = (event: SubmitEvent) => {
    event.preventDefault()
    dialog.close()
    const chosen = fixedSeed() ? seed.valueAsNumber : Date.now() % (MAX_SEED + 1)
    props.onCreate(MAP_SHAPES[shape.selectedIndex], chosen)
  }

  return (
    <>
      <button type="button" onClick={open}>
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
            <select ref={(el) => (shape = el)}>
              {MAP_SHAPES.map((option) => (
                <option>{option.name}</option>
              ))}
            </select>
          </label>
          <fieldset>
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
                disabled={!fixedSeed()}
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
