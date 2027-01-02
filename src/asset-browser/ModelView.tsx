import { createSignal, onSettled, Show } from 'solid-js'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Asset } from './catalog.ts'
import { createStudio, frameModel, loadModel, releaseModel, type Model } from './models.ts'

/** An interactive view of one model, with its statistics. */
export function ModelView(props: { asset: Asset }) {
  let canvas!: HTMLCanvasElement
  const [model, setModel] = createSignal<Model>()
  const [error, setError] = createSignal<string>()
  const asset = props.asset

  onSettled(() => {
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    const scene = createStudio(renderer)
    const camera = new THREE.PerspectiveCamera(30, 1)
    const controls = new OrbitControls(camera, canvas)
    controls.autoRotate = true
    controls.addEventListener('start', () => (controls.autoRotate = false))
    let disposed = false
    let shown: Model | undefined

    const observer = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = canvas
      if (!clientWidth || !clientHeight) return
      renderer.setSize(clientWidth, clientHeight, false)
      camera.aspect = clientWidth / clientHeight
      camera.updateProjectionMatrix()
    })
    observer.observe(canvas)

    loadModel(asset).then(
      (loaded) => {
        if (disposed) return releaseModel(asset, loaded)
        shown = loaded
        // Cloned, since thumbnails may be using the original.
        scene.add(loaded.object.clone())
        // One grid square is one unit in the file.
        const squares = Math.max(2, Math.ceil(Math.max(loaded.size.x, loaded.size.z)) + 2)
        const grid = new THREE.GridHelper(squares, squares, 0x8894a3, 0x5a6573)
        grid.position.set(loaded.sphere.center.x, loaded.box.min.y, loaded.sphere.center.z)
        scene.add(grid)
        frameModel(camera, loaded)
        controls.target.copy(loaded.sphere.center)
        setModel(loaded)
      },
      (reason) => setError(String(reason)),
    )

    renderer.setAnimationLoop(() => {
      controls.update()
      renderer.render(scene, camera)
    })
    return () => {
      disposed = true
      renderer.setAnimationLoop(null)
      if (shown) releaseModel(asset, shown)
      observer.disconnect()
      controls.dispose()
      renderer.dispose()
      // Frees the context now: browsers allow only a few at a time.
      renderer.forceContextLoss()
    }
  })

  return (
    <>
      <canvas ref={(el) => (canvas = el)} class="stage" />
      <Show when={!model() && !error()}>
        <p>Loading…</p>
      </Show>
      <Show when={error()}>{(message) => <p class="error">{message()}</p>}</Show>
      <Show when={model()}>
        {(loaded) => (
          <dl>
            <dt>Triangles</dt>
            <dd>{loaded().triangles.toLocaleString()}</dd>
            <dt>Size (w x h x d)</dt>
            <dd>{loaded().size.toArray().map((side) => side.toFixed(2)).join(' x ')} units</dd>
            <dt>Meshes</dt>
            <dd>{loaded().meshes}</dd>
            <dt>Materials</dt>
            <dd>{loaded().materials.join(', ')}</dd>
            <dt>Animations</dt>
            <dd>{loaded().animations.join(', ') || 'none'}</dd>
          </dl>
        )}
      </Show>
    </>
  )
}
