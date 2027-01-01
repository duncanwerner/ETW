import { createSignal, onSettled } from 'solid-js'
import type { Asset } from './catalog.ts'
import { renderThumbnail } from './models.ts'

/** A thumbnail that is only loaded once it scrolls near the screen. */
export function AssetCard(props: { asset: Asset; onOpen: () => void }) {
  let card!: HTMLButtonElement
  const asset = props.asset
  const [picture, setPicture] = createSignal<string>()
  const [failed, setFailed] = createSignal(false)

  onSettled(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        if (asset.kind === 'image') setPicture(asset.url)
        else renderThumbnail(asset).then(setPicture, () => setFailed(true))
      },
      { rootMargin: '300px' },
    )
    observer.observe(card)
    return () => observer.disconnect()
  })

  return (
    <button
      ref={(el) => (card = el)}
      type="button"
      class="card"
      title={asset.path}
      onClick={() => props.onOpen()}
    >
      <span class="picture">
        {failed() ? 'Could not load' : picture() ? <img src={picture()} alt="" /> : ''}
      </span>
      <span class="name">{asset.name}</span>
    </button>
  )
}
