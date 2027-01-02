import { createSignal, onSettled, Show } from 'solid-js'
import type { Change } from './editor/adjuster.ts'
import type { BeaconSettings } from './editor/beacon-placer.ts'
import type { ScatterSettings } from './editor/scatterer.ts'
import type { Selected } from './editor/selection.ts'
import type { RampSize } from './editor/terrain-editor.ts'
import type { UnitSettings } from './editor/unit-placer.ts'
import type { ZoneSettings } from './editor/zone-drawer.ts'
import { USUAL_DAY_MINUTES, type ClockSettings, type ClockState } from './game/game-clock.ts'
import { GameView, type RenderStats } from './render/game-view.ts'
import {
  loadSettings,
  MAX_RADIUS,
  MIN_RADIUS,
  saveSettings,
  type BrushSettings,
  type CameraState,
  type OverlaySettings,
} from './settings.ts'
import { Clock } from './ui/Clock.tsx'
import { Compass } from './ui/Compass.tsx'
import { EditPanel, SELECT_KEY, TOOLS } from './ui/EditPanel.tsx'
import { BeaconPanel } from './ui/BeaconPanel.tsx'
import { EntityPanel } from './ui/EntityPanel.tsx'
import { NewMapButton } from './ui/NewMapButton.tsx'
import { OverlayPanel } from './ui/OverlayPanel.tsx'
import { PlayControls } from './ui/PlayControls.tsx'
import { StatsOverlay } from './ui/StatsOverlay.tsx'
import { ENTITY_TYPES } from './world/entity-types.ts'
import { TimePanel } from './ui/TimePanel.tsx'
import { UnitPanel } from './ui/UnitPanel.tsx'
import { ZonePanel } from './ui/ZonePanel.tsx'
import { decodeMapFile, encodeMapFile } from './world/map-file.ts'
import { copyMap, DEFAULT_HEMISPHERE, type Hemisphere } from './world/map-store.ts'
import { generateMap, MAP_SHAPES } from './world/maps.ts'
import { OpenMap } from './world/open-map.ts'
import type { PlacementProblem } from './world/unit-placement.ts'
import { BEACON_TYPES } from './world/beacons.ts'
import { UNIT_TYPES } from './world/unit-types.ts'

const SAVE_INTERVAL_MS = 1000

function App() {
  let canvas!: HTMLCanvasElement
  let fileInput!: HTMLInputElement
  let view: GameView | undefined
  /** The map being edited. Games run on a copy, so this is what gets saved. */
  let current: OpenMap | undefined
  let saveFailed = false
  const [stats, setStats] = createSignal<RenderStats>()
  const [map, setMap] = createSignal<OpenMap>()
  const [hemisphere, setHemisphere] = createSignal<Hemisphere>(DEFAULT_HEMISPHERE)
  const [ramp, setRamp] = createSignal<RampSize>()
  const [selected, setSelected] = createSignal<Selected>()
  const [placementProblem, setPlacementProblem] = createSignal<PlacementProblem>()
  const [error, setError] = createSignal<string>()
  const [history, setHistory] = createSignal({ canUndo: false, canRedo: false })

  const settings = loadSettings({
    showContours: true,
    showClouds: true,
    skyFlash: true,
    showZones: false,
    brush: { tool: null, radius: 25, strength: 0.25, eraseDensity: 1, removePath: false, pathDensity: 0.8 },
    scatter: { type: ENTITY_TYPES[0].name, spacing: 8, density: 1, variation: 0.25 },
    unit: { type: UNIT_TYPES[0].name, team: 'blue' },
    beacon: { type: BEACON_TYPES[0].name, team: 'blue' },
    zone: { team: 'blue' },
    overlay: { visible: false, maxSlope: 30, maxDepth: 0.5 },
    time: { hour: 14.5, dayMinutes: USUAL_DAY_MINUTES },
    lockSun: false,
  })
  const [brush, setBrush] = createSignal<BrushSettings>(settings.brush)
  const [scatter, setScatter] = createSignal<ScatterSettings>(settings.scatter)
  const [unit, setUnit] = createSignal<UnitSettings>(settings.unit)
  const [beacon, setBeacon] = createSignal<BeaconSettings>(settings.beacon)
  const [zone, setZone] = createSignal<ZoneSettings>(settings.zone)
  const [overlay, setOverlay] = createSignal<OverlaySettings>(settings.overlay)
  const [time, setTime] = createSignal<ClockSettings>(settings.time)
  const [clockState, setClockState] = createSignal<ClockState>('stopped')
  // Stays on for whichever unit is selected, until it is turned off.
  const [sensorView, setSensorView] = createSignal(false)
  const showSensorView = (show: boolean) => {
    setSensorView(show)
    if (view) view.sensorView = show
  }
  const [following, setFollowing] = createSignal(false)
  const follow = (isFollowing: boolean) => {
    setFollowing(isFollowing)
    view?.setFollowing(isFollowing)
  }
  const selectedEntity = () => {
    const current = selected()
    return current?.kind === 'entity' ? current : undefined
  }
  const selectedUnit = () => {
    const current = selected()
    return current?.kind === 'unit' ? current : undefined
  }
  const selectedBeacon = () => {
    const current = selected()
    return current?.kind === 'beacon' ? current : undefined
  }
  const selectedZone = () => {
    const current = selected()
    return current?.kind === 'zone' ? current : undefined
  }
  /** Of the last game, to play the same one again. */
  const [lastSeed, setLastSeed] = createSignal<number>()
  const inGame = () => clockState() !== 'stopped'
  // These follow the view every frame, unlike the settings above.
  const [hour, setHour] = createSignal(settings.time.hour)
  const [day, setDay] = createSignal(1)
  const [yaw, setYaw] = createSignal(settings.camera?.yaw ?? 0)

  const save = async () => {
    if (!view || !current) return
    saveSettings({ ...settings, camera: view.cameraState })
    await current.save()
  }

  const autosave = () => {
    save().then(
      () => {
        if (saveFailed) setError(undefined)
        saveFailed = false
      },
      (reason) => {
        saveFailed = true
        setError(`Map not saved: ${reason}`)
      },
    )
  }

  const showHistory = () => {
    if (view) setHistory({ canUndo: view.editor.canUndo, canRedo: view.editor.canRedo })
  }

  const show = (next: OpenMap, camera?: CameraState) => {
    current = next
    setMap(next)
    setHemisphere(next.hemisphere)
    view?.clock.stop()
    setClockState('stopped')
    updateBrush({}) // Puts away tools that are only for games.
    view?.setMap(next, camera)
    showHistory()
    setError(undefined)
    autosave()
  }

  const play = (seed?: number) => {
    if (!view || !current) return
    if (view.clock.state === 'stopped') {
      if (view.editor.isEditing) return
      view.setMap(copyMap(current), view.cameraState, seed)
      setLastSeed(view.seed)
      showHistory()
    }
    view.clock.play()
    setClockState(view.clock.state)
  }

  const pause = () => {
    if (!view) return
    view.clock.pause()
    setClockState(view.clock.state)
  }

  const stop = () => {
    if (!view || !current || view.clock.state === 'stopped') return
    view.clock.stop()
    setClockState(view.clock.state)
    updateBrush({}) // Puts away tools that are only for games.
    view.setMap(current, view.cameraState)
    showHistory()
  }

  const loadMap = async () => {
    try {
      const saved = await OpenMap.load()
      // Skip if the page closed, or another map was opened in the meantime.
      if (!view || current) return
      if (saved) show(saved, settings.camera)
      else show(new OpenMap(generateMap(MAP_SHAPES[0], 1)))
    } catch (reason) {
      setError(`Could not open the saved map: ${reason}`)
    }
  }

  const exportMap = async () => {
    if (!current) return
    try {
      const url = URL.createObjectURL(await encodeMapFile(current))
      const link = document.createElement('a')
      link.href = url
      link.download = `map-${timestamp()}.tdmap`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (reason) {
      setError(`Could not export: ${reason}`)
    }
  }

  const importMap = async (file: File) => {
    try {
      const imported = new OpenMap(await decodeMapFile(file))
      const question = `Replace the current map with ${file.name}? Export it first if you want to keep it.`
      if (!window.confirm(question)) return
      // Keep the view when swapping between versions of the same map.
      const { width, depth } = imported.heightmap
      const sameSize = current?.heightmap.width === width && current.heightmap.depth === depth
      show(imported, sameSize ? view?.cameraState : undefined)
    } catch (reason) {
      setError(`Could not import ${file.name}: ${reason}`)
    }
  }

  const updateBrush = (change: Partial<BrushSettings>) => {
    settings.brush = { ...settings.brush, ...change }
    const isGameOnly = TOOLS.some(({ id, gameOnly }) => gameOnly && id === settings.brush.tool)
    if (isGameOnly && view?.clock.state === 'stopped') settings.brush.tool = null
    setBrush(settings.brush)
    const { tool, ...options } = settings.brush
    view?.setTool(tool ? { tool, ...options } : undefined)
  }

  const updateScatter = (change: Partial<ScatterSettings>) => {
    settings.scatter = { ...settings.scatter, ...change }
    setScatter(settings.scatter)
    if (view) view.editor.scatter = settings.scatter
  }

  const updateUnit = (change: Partial<UnitSettings>) => {
    settings.unit = { ...settings.unit, ...change }
    setUnit(settings.unit)
    if (view) view.editor.unit = settings.unit
  }

  const updateBeacon = (change: Partial<BeaconSettings>) => {
    settings.beacon = { ...settings.beacon, ...change }
    setBeacon(settings.beacon)
    if (view) view.editor.beacon = settings.beacon
  }

  const updateZone = (change: Partial<ZoneSettings>) => {
    settings.zone = { ...settings.zone, ...change }
    setZone(settings.zone)
    if (view) view.editor.zone = settings.zone
  }

  const removeSelected = () => {
    const selected = view?.selection.current
    if (!view || !selected) return
    view.editor.remove(selected)
    // Or the next corner would take its place.
    if (selected.kind === 'zone') view.selection.select({ kind: 'zone', id: selected.id })
  }

  const adjustSelected = (change: Change) => {
    const selected = view?.selection.current
    if (selected) view?.editor.adjust(selected, change)
  }

  const finishAdjusting = () => view?.editor.finishAdjusting()

  const updateOverlay = (change: Partial<OverlaySettings>) => {
    settings.overlay = { ...settings.overlay, ...change }
    setOverlay(settings.overlay)
    view?.setOverlay(settings.overlay)
  }

  const updateTime = (change: Partial<ClockSettings>) => {
    settings.time = { ...settings.time, ...change }
    setTime(settings.time)
    view?.clock.configure(settings.time)
  }

  const updateHemisphere = (hemisphere: Hemisphere) => {
    if (!current) return
    current.hemisphere = hemisphere
    setHemisphere(hemisphere)
    view?.setHemisphere(hemisphere)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey) return
    const key = event.key.toLowerCase()
    if (event.ctrlKey || event.metaKey) {
      if (key === 'z' && !event.shiftKey) view?.editor.undo()
      else if (key === 'y' || key === 'z') view?.editor.redo()
      else return
      event.preventDefault()
      return
    }
    const { radius } = settings.brush
    const tool = TOOLS.find((tool) => tool.key === key)
    if (tool) {
      if (!tool.gameOnly || inGame()) updateBrush({ tool: tool.id })
    } else if (key === SELECT_KEY) {
      updateBrush({ tool: 'select' })
    } else if (key === 'delete' || key === 'backspace') {
      // Holding the key would go on to remove the rest of a zone.
      if (!event.repeat && !view?.editor.removeZoneCorner()) removeSelected()
    } else if (key === 'enter') {
      view?.editor.finishZone()
    } else if (key === 'escape') {
      if (view?.editor.cancelRamp() || view?.editor.cancelZone()) return
      if (view?.selection.current) view.selection.select(undefined)
      else updateBrush({ tool: null })
    } else if (key === '[') {
      updateBrush({ radius: Math.max(Math.floor(radius / 1.15), MIN_RADIUS) })
    } else if (key === ']') {
      updateBrush({ radius: Math.min(Math.ceil(radius * 1.15), MAX_RADIUS) })
    }
  }

  onSettled(() => {
    view = new GameView(canvas, {
      onStats: setStats,
      onFrame: (clock, yaw) => {
        setHour(clock.hour)
        setDay(clock.day)
        setYaw(yaw)
      },
      onRamp: setRamp,
      onPlacement: setPlacementProblem,
      onFollowEnd: () => setFollowing(false),
      onSelect: setSelected,
      onEdit: () => {
        showHistory()
        autosave()
      },
    })
    updateBrush({})
    updateTime({})
    updateScatter({})
    updateUnit({})
    updateBeacon({})
    updateZone({})
    updateOverlay({})
    view.setContours(settings.showContours)
    view.setClouds(settings.showClouds)
    view.skyFlash = settings.skyFlash
    view.alwaysShowZones = settings.showZones
    view.sunLocked = settings.lockSun
    void loadMap()

    // Saving copies the whole map, so leave it until a stroke is finished.
    const timer = setInterval(() => {
      if (!view?.editor.isEditing) autosave()
    }, SAVE_INTERVAL_MS)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pagehide', autosave)
    return () => {
      autosave()
      clearInterval(timer)
      window.removeEventListener('pagehide', autosave)
      window.removeEventListener('keydown', onKeyDown)
      view?.dispose()
      view = undefined
    }
  })

  const toggleLockSun = (lock: boolean) => {
    settings.lockSun = lock
    if (view) view.sunLocked = lock
  }

  const toggleZones = (show: boolean) => {
    settings.showZones = show
    if (view) view.alwaysShowZones = show
  }

  const toggleClouds = (show: boolean) => {
    settings.showClouds = show
    view?.setClouds(show)
  }

  const toggleSkyFlash = (flash: boolean) => {
    settings.skyFlash = flash
    if (view) view.skyFlash = flash
  }

  const toggleContours = (show: boolean) => {
    settings.showContours = show
    view?.setContours(show)
  }

  return (
    <>
      <canvas ref={(el) => (canvas = el)} class="game" />
      <div class="panel">
        <Show when={map()}>
          {(shown) => (
            <div class="map-info">
              {shown().heightmap.width}m x {shown().heightmap.depth}m
              {shown().seed === undefined ? '' : `, seed ${shown().seed}`}
            </div>
          )}
        </Show>
        <div class="buttons">
          <NewMapButton
            seed={map()?.seed}
            disabled={inGame()}
            onCreate={(created) => show(new OpenMap(created))}
          />
          <button type="button" disabled={inGame()} onClick={() => void exportMap()}>
            Export
          </button>
          <button type="button" disabled={inGame()} onClick={() => fileInput.click()}>
            Import
          </button>
        </div>
        <input
          ref={(el) => (fileInput = el)}
          type="file"
          accept=".tdmap"
          hidden
          onChange={(e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = '' // Lets the same file be chosen again.
            if (file) void importMap(file)
          }}
        />
        <label class="toggle">
          <input
            type="checkbox"
            checked={settings.showContours}
            onChange={(e) => toggleContours(e.currentTarget.checked)}
          />
          Contours (5m / 25m)
        </label>
        <label class="toggle" title="The clouds fade as you zoom in, but their shadows stay">
          <input
            type="checkbox"
            checked={settings.showClouds}
            onChange={(e) => toggleClouds(e.currentTarget.checked)}
          />
          Clouds
        </label>
        <label class="toggle" title="Lights up the whole map for a moment when lightning strikes">
          <input
            type="checkbox"
            checked={settings.skyFlash}
            onChange={(e) => toggleSkyFlash(e.currentTarget.checked)}
          />
          Lightning flashes
        </label>
        <label class="toggle" title="Otherwise they only show while you place a tower or work on zones">
          <input
            type="checkbox"
            checked={settings.showZones}
            onChange={(e) => toggleZones(e.currentTarget.checked)}
          />
          Always show zones
        </label>
        {/* The starting time has no effect during a game. */}
        <Show when={!inGame()}>
          <TimePanel hour={time().hour} onChange={(hour) => updateTime({ hour })} />
        </Show>
        <label class="toggle" title="Time passes, but the sun stays where it is when the game starts">
          <input
            type="checkbox"
            checked={settings.lockSun}
            onChange={(e) => toggleLockSun(e.currentTarget.checked)}
          />
          Lock sun
        </label>
        <label class="toggle">
          Hemisphere
          <select
            value={hemisphere()}
            disabled={inGame()}
            onChange={(e) => {
              updateHemisphere(e.currentTarget.value as Hemisphere)
              e.currentTarget.blur() // Gives the keyboard back to the camera.
            }}
          >
            <option value="northern">Northern</option>
            <option value="southern">Southern</option>
          </select>
        </label>
        <OverlayPanel overlay={overlay()} onChange={updateOverlay} />
        <EditPanel
          brush={brush()}
          inGame={inGame()}
          scatter={scatter()}
          unit={unit()}
          hasSelection={selected() !== undefined}
          placementProblem={placementProblem()}
          ramp={ramp()}
          canUndo={history().canUndo}
          canRedo={history().canRedo}
          onBrush={updateBrush}
          onScatter={updateScatter}
          onUnit={updateUnit}
          beacon={beacon()}
          onBeacon={updateBeacon}
          zone={zone()}
          onZone={updateZone}
          onUndo={() => view?.editor.undo()}
          onRedo={() => view?.editor.redo()}
        />
        <Show when={error()}>{(message) => <p class="error">{message()}</p>}</Show>
        <Show when={stats()}>{(latest) => <StatsOverlay stats={latest()} />}</Show>
      </div>
      <PlayControls
        state={clockState()}
        ready={map() !== undefined}
        day={day()}
        hour={hour()}
        onPlay={() => play()}
        seed={lastSeed()}
        onReplay={() => play(lastSeed())}
        onPause={pause}
        dayMinutes={time().dayMinutes}
        onStop={stop}
        onDayMinutes={(dayMinutes) => updateTime({ dayMinutes })}
      />
      <div class="instruments">
        <Clock hour={hour()} />
        <Compass yaw={yaw()} />
      </div>
      <Show when={selectedEntity()}>
        {(entity) => (
          <EntityPanel
            entity={entity()}
            onAdjust={adjustSelected}
            onDone={finishAdjusting}
            onRemove={removeSelected}
            onClose={() => view?.selection.select(undefined)}
          />
        )}
      </Show>
      <Show when={selectedBeacon()}>
        {(beacon) => (
          <BeaconPanel
            beacon={beacon()}
            onTeam={(team) => {
              adjustSelected({ team })
              finishAdjusting()
            }}
            onRemove={removeSelected}
            onClose={() => view?.selection.select(undefined)}
          />
        )}
      </Show>
      <Show when={selectedZone()}>
        {(zone) => (
          <ZonePanel
            zone={zone()}
            onTeam={(team) => {
              adjustSelected({ team })
              finishAdjusting()
            }}
            onRemoveCorner={removeSelected}
            onRemove={() => view?.editor.remove({ kind: 'zone', id: zone().id })}
            onClose={() => view?.selection.select(undefined)}
          />
        )}
      </Show>
      <Show when={selectedUnit()}>
        {(unit) => (
          <UnitPanel
            unit={unit()}
            readMap={() => view?.localMapOf(unit().id)}
            sensorView={sensorView()}
            onSensorView={showSensorView}
            following={following()}
            onFollow={follow}
            onAdjust={adjustSelected}
            onDone={finishAdjusting}
            onRemove={removeSelected}
            onClose={() => view?.selection.select(undefined)}
          />
        )}
      </Show>
    </>
  )
}

/** Local date and time for file names, such as 2027-01-31-1405. */
function timestamp(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-')
  return `${date}-${pad(now.getHours())}${pad(now.getMinutes())}`
}

export default App
