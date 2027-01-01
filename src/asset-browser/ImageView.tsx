import { createSignal, Show } from 'solid-js'
import type { Asset } from './catalog.ts'

/** A large view of one image, with its size. */
export function ImageView(props: { asset: Asset }) {
  const [size, setSize] = createSignal<string>()
  return (
    <>
      <img
        class="stage"
        src={props.asset.url}
        alt={props.asset.name}
        onLoad={(e) => setSize(`${e.currentTarget.naturalWidth} x ${e.currentTarget.naturalHeight}`)}
      />
      <Show when={size()}>
        <dl>
          <dt>Size</dt>
          <dd>{size()} pixels</dd>
        </dl>
      </Show>
    </>
  )
}
