import { createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { AssetCard } from './AssetCard.tsx'
import { ASSETS, KITS, type Asset } from './catalog.ts'
import { ImageView } from './ImageView.tsx'
import { ModelView } from './ModelView.tsx'

const BACKDROPS = ['medium', 'dark', 'light'] as const

export function AssetBrowser() {
  let dialog!: HTMLDialogElement
  const query = new URLSearchParams(location.search)
  const [kit, setKit] = createSignal(KITS.find((name) => name === query.get('kit')) ?? '')
  const [search, setSearch] = createSignal(query.get('search') ?? '')
  const [backdrop, setBackdrop] = createSignal<string>('medium')
  const [open, setOpen] = createSignal<Asset>()

  const matches = createMemo(() => {
    const words = search().toLowerCase().split(/\s+/).filter(Boolean)
    return ASSETS.filter(
      (asset) =>
        (!kit() || asset.kit === kit()) &&
        words.every((word) => `${asset.category} ${asset.name}`.toLowerCase().includes(word)),
    )
  })
  const groups = createMemo(() => {
    const byTitle = new Map<string, Asset[]>()
    for (const asset of matches()) {
      const title = kit() ? asset.category : `${asset.kit}: ${asset.category}`
      const group = byTitle.get(title)
      if (group) group.push(asset)
      else byTitle.set(title, [asset])
    }
    return [...byTitle].map(([title, assets]) => ({ title, assets }))
  })

  /** Keeps the filters in the address, so that they survive a refresh. */
  const remember = (name: string, value: string) => {
    const url = new URL(location.href)
    if (value) url.searchParams.set(name, value)
    else url.searchParams.delete(name)
    window.history.replaceState(null, '', url)
  }

  const show = (asset: Asset) => {
    setOpen(asset)
    if (!dialog.open) dialog.showModal()
  }

  const step = (offset: number) => {
    const current = open()
    const next = current && matches()[matches().indexOf(current) + offset]
    if (next) setOpen(next)
  }

  onSettled(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!dialog.open) return
      if (event.key === 'ArrowLeft') step(-1)
      else if (event.key === 'ArrowRight') step(1)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  return (
    <div class={`browser ${backdrop()}`}>
      <header>
        <select
          aria-label="Kit"
          onChange={(e) => {
            setKit(e.currentTarget.value)
            remember('kit', e.currentTarget.value)
          }}
        >
          <option value="">All kits ({ASSETS.length})</option>
          {KITS.map((name) => (
            <option value={name} selected={name === query.get('kit')}>
              {name} ({ASSETS.filter((asset) => asset.kit === name).length})
            </option>
          ))}
        </select>
        <input
          type="search"
          placeholder="Search, such as tree pine"
          aria-label="Search"
          value={query.get('search') ?? ''}
          onInput={(e) => {
            setSearch(e.currentTarget.value)
            remember('search', e.currentTarget.value)
          }}
        />
        <label>
          Background{' '}
          <select onChange={(e) => setBackdrop(e.currentTarget.value)}>
            {BACKDROPS.map((name) => (
              <option>{name}</option>
            ))}
          </select>
        </label>
        <span>{matches().length} shown</span>
      </header>

      <Show when={ASSETS.length === 0}>
        <p class="empty">No kits found. README.md explains how to unpack them.</p>
      </Show>
      <For each={groups()}>
        {(group) => (
          <section>
            <h2>
              {group.title} <small>{group.assets.length}</small>
            </h2>
            <div class="cards">
              <For each={group.assets}>
                {(asset) => <AssetCard asset={asset} onOpen={() => show(asset)} />}
              </For>
            </div>
          </section>
        )}
      </For>

      <dialog
        ref={(el) => (dialog = el)}
        onClose={() => setOpen(undefined)}
        onClick={(e) => {
          // The dialog itself is only hit by clicks outside its contents.
          if (e.target === dialog) dialog.close()
        }}
      >
        <For each={open() ? [open()!] : []}>
          {(asset) => (
            <div class="details">
              <div class="title">
                <h2>{asset.name}</h2>
                <button type="button" title="Left arrow key" onClick={() => step(-1)}>
                  Previous
                </button>
                <button type="button" title="Right arrow key" onClick={() => step(1)}>
                  Next
                </button>
                <button type="button" onClick={() => dialog.close()}>
                  Close
                </button>
              </div>
              {asset.kind === 'model' ? <ModelView asset={asset} /> : <ImageView asset={asset} />}
              <code>{asset.path.slice(1)}</code>
            </div>
          )}
        </For>
      </dialog>
    </div>
  )
}
