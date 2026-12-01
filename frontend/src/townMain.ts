import { disposeTree } from './scene/dispose'
import './style.css'
import { isUnmonitored } from './signals'
import { deadLetterItems } from './deadLetters'
import * as THREE from 'three'
import { Stage } from './scene/stage'
import { Town } from './scene/town'
import { rng } from './scene/random'
import { loadKit } from './assets/kit'
import { Connection, markFeed } from './connection'
import { startHistory } from './history/start'
import { liveShapeOf, withLiveShape, type LiveShape } from './history/liveShape'
import { addressForTown, fetchTowns, requestedScope, scopeParams, type TownChoice } from './scope'
import { ExecutiveSummary } from './executive/popup'
import { saveQuality, startQuality, type Quality } from './quality'
import { parseWall, wallTimings } from './wall/params'
import { enterWall, startWallControls } from './wall/controls'
import { startMoreMenu } from './topbarMore'
import { WallMode } from './wall/wall'
import { wallFraming } from './wall/framing'
import { UnknownHostsPanel } from './unknownHosts'
import { LoadingGate } from './loadingGate'
import { NoticesPanel, Search, ServicePanel, showIslandTooltip, showTooltip, StateList, TopBar, type SearchItem } from './ui'
import { pruneTenants, type TenantView } from './tenants'
import { ViewBar } from './viewbar'
import { BreakPanel } from './breakPanel'
import { FxClient } from './fxClient'
import { StoryBar } from './storyBar'
import { Inspector } from './inspector'
import { LegendCard } from './legendCard'
import { LEGEND_SEEN_KEY } from './legend'
import { browserStore, isLighting, otherLighting, saveLighting, startLighting } from './lighting'
import { saveTheme, startTheme, themeById } from './themes'
import { kitById } from './themes/kits'
import { activateTheme, palette as livePalette } from './themes/active'
import { parseFocus, parseLayers, toggleLayer, type Layer } from './layers'
import { IslandLabels } from './islandLabels'
import { CarSigns } from './carSigns'
import { islandChoices, parseIslands, pruneIslands } from './islands'
import { withView } from './address'
import { isViewMode, loadTenantView, saveTenantView, viewSwitchAddress } from './viewMode'
import { stateFor, viewTotals } from './viewTotals'
import type { PickItem } from './picker'
import type { Snapshot, TenantInfo } from './types'
import { vendorWhere } from './inspectorModel'
import { checkSnapshot } from './snapshotGuard'
import { fitTopBar } from './topbarFit'
import { dismissEvent, eventItems } from './healthEvents'
import { Building } from './buildings/building'
import { WINDOW_GLOW } from './buildings/windowMaterial'
import { EventDirector } from './events/director'
import { isTyping, KonamiWatcher } from './events/konami'

/** Draws the 3D town. Loaded only when the page opens in town view, so the dashboard never loads three.js. */
export async function startTown(): Promise<void> {
  // the theme is chosen before anything is drawn: the stage, the town and its traffic are all made from it
  const themeAsked = startTheme(window.location.search, browserStore())
  activateTheme(kitById(themeAsked.theme.id))
  await loadKit()
  const canvas = document.getElementById('town') as HTMLCanvasElement
  const stage = new Stage(canvas)
  const town = new Town()
  stage.scene.add(town.root)

  // what the address and this browser say about how to look at the town
  const query = window.location.search
  const params = new URLSearchParams(query)
  const testMode = params.has('test')
  // a test run repeats: which requests fail and when cars leave come from a seeded generator, not from Math.random
  if (testMode) town.cars.random = rng(1)
  const store = browserStore()
  const wallParams = parseWall(query, store)
  let islands: readonly string[] = parseIslands(query)
  let layers = parseLayers(query)
  let focus = parseFocus(query)
  // a wall opens on Dusk whatever this browser last chose, unless the address says otherwise
  let lighting = wallParams.on ? startLighting(query, null, 'dusk') : startLighting(query, store)
  const theme = themeAsked.theme
  town.setLayers(layers)
  town.setDependencyFocus(focus)
  stage.setLighting(lighting, true)
  document.documentElement.dataset.theme = theme.id

  // the Konami code (or ?event in the address) plays the theme's scripted event on a random island, using its real buildings; Escape ends it
  const events = new EventDirector(stage, theme.id, { sites: () => town.eventSites(), pick: testMode ? () => 0.5 : Math.random })
  const konami = new KonamiWatcher()
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') events.stop()
    if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return
    // H frames the whole town again, like the Home button
    if (e.key === 'h' || e.key === 'H') { stage.home(); return }
    if (konami.push(e.key)) void events.play()
  })
  if (params.has('event')) void events.play()

  /** The space under the top bar, which wraps to more rows on a narrow window: panels start below it. */
  const bar = document.getElementById('topbar')!
  const measureBar = (): void => document.documentElement.style.setProperty('--bar-h', `${bar.offsetHeight}px`)
  measureBar()
  new ResizeObserver(() => { measureBar(); fitTopBar(bar) }).observe(bar)

  const banner = document.getElementById('banner')!
  let bannerTimer: number | undefined
  /** A line at the bottom of the page that goes away by itself. */
  function say(text: string, ms = 9000): void {
    banner.textContent = text
    banner.hidden = false
    window.clearTimeout(bannerTimer)
    bannerTimer = window.setTimeout(() => { banner.hidden = true }, ms)
  }
  if (themeAsked.unknown) say(`There is no theme "${themeAsked.unknown}". Showing ${theme.name}.`)

  /** Keeps the islands and layers in the address, so the view can be bookmarked and shared. */
  function syncAddress(): void {
    const next = withView(window.location.search, { islands, layers, focus })
    if (next !== window.location.search) window.history.replaceState(null, '', `${window.location.pathname}${next}${window.location.hash}`)
  }

  stage.onQualityStep = (to) => say(to === 'medium'
    ? 'Running slowly, so shadows now update a few times a second. Add ?quality=high to the address to keep full detail.'
    : 'Still slow: shadows are off. Add ?quality=high to the address to keep full detail.')

  /** Glides the camera to an island or a building and keeps its name board up. */
  function goTo(item: PickItem): void {
    const focus = item.kind === 'island' ? town.islandFocusOf(item.id) : town.focusOf(item.id)
    town.select(item.kind === 'building' ? item.id : null)
    if (focus) stage.focus(focus.target, focus.distance, false, focus.azimuth)
    if (item.kind === 'building') { servicePanel.close(); inspector.open(item.id) } else inspector.close()
  }

  const stateList = new StateList(
    (state, island) => {
      const groups = seen.last?.groups ?? []
      if (state === 'DeadLetters')
        return deadLetterItems(groups, island).map<PickItem>((d) => ({ kind: 'building', id: d.nodeId, name: d.nodeName, where: d.groupName, detail: `${d.queue} · ${d.region ? `${d.region} · ` : ''}${Math.round(d.count)} dead` }))
      if (state === 'Incidents')
        return [
          ...groups.filter((g) => g.incidents.length > 0).map<PickItem>((g) => ({ kind: 'island', id: g.id, name: g.displayName, where: `sev ${g.incidents[0].severity}, ${g.incidents.length} open` })),
          ...eventItems(seen.last?.healthEvents, (id) => groups.find((g) => g.nodes.some((n) => n.id === id))?.displayName ?? 'Platform hub', Date.now(), seen.last?.cloud ?? 'Cloud'),
        ]
      const inGroups = groups.flatMap((g) => g.nodes.filter((n) => stateFor(n, seen.last?.tenants ?? [], tenantView) === state && !isUnmonitored(n)).map<PickItem>((n) => ({ kind: 'building', id: n.id, name: n.name, where: g.displayName, state: n.state })))
      const vendors = (seen.last?.vendors ?? []).filter((v) => stateFor(v.node, seen.last?.tenants ?? [], tenantView) === state && !isUnmonitored(v.node)).map<PickItem>((v) => ({ kind: 'building', id: v.node.id, name: v.node.name, where: vendorWhere(v), state: v.node.state }))
      return [...inGroups, ...vendors]
    },
    goTo,
    (id) => { void dismissEvent(id) },
    (island) => town.pierSummary(island),
  )
  let tenantView: TenantView = loadTenantView(store)
  const topbar = new TopBar((state, anchor) => stateList.toggle(state, anchor), () => tenantView)
  document.getElementById('home')!.addEventListener('click', () => stage.home())
  document.getElementById('wall-button')?.addEventListener('click', () => enterWall(store))
  startMoreMenu()
  const wallControls = wallParams.on ? startWallControls(store, { offerFullscreen: !testMode }) : null
  const viewSwitch = document.getElementById('view-switch') as HTMLSelectElement | null
  viewSwitch?.addEventListener('change', () => { if (isViewMode(viewSwitch.value) && viewSwitch.value !== 'town') window.location.href = viewSwitchAddress(window.location, viewSwitch.value, store) })
  const notices = new NoticesPanel()
  const unknownHosts = new UnknownHostsPanel(requestedScope(), () => (seen.last?.groups ?? []).flatMap((g) => g.nodes).filter((n) => n.kind === 'Api').map((n) => n.id).sort(), () => seen.last?.internalVendorsLabel ?? 'Internal services')
  unknownHosts.start()
  const loadingGate = new LoadingGate(undefined, () => unknownHosts.refresh())
  const buildingItems = (): SearchItem[] => {
    const items: SearchItem[] = []
    for (const isl of town.islands)
      for (const [id, b] of isl.buildings) items.push({ kind: 'building', id, name: b.node?.name ?? id, where: isl.group.displayName, code: b.node?.serviceCode ?? undefined })
    for (const [id, b] of town.buildings) if (id.startsWith('hub.')) items.push({ kind: 'building', id, name: b.node?.name ?? id, where: 'Platform hub', code: b.node?.serviceCode ?? undefined })
    for (const [id, v] of town.vendors) items.push({ kind: 'building', id, name: v.buildings.get(id)?.node?.name ?? id, where: vendorWhere(seen.last?.vendors.find((x) => x.node.id === id)) })
    return items
  }
  // a third party with several services stands them on one island, which has a name of its own; a single building is found as a building already
  const vendorIslandItems = (): SearchItem[] => [...new Set(town.vendors.values())].filter((v) => v.buildings.size > 1).map((v) => ({ kind: 'island', id: v.id, name: v.name, where: 'Third party' }))
  const islandItems = (): SearchItem[] => [...town.islands.map<SearchItem>((i) => ({ kind: 'island', id: i.group.id, name: i.group.displayName, where: i.group.displayName })), ...vendorIslandItems()]
  const airportItem = (): SearchItem[] => (town.airport ? [{ kind: 'island', id: 'airport', name: 'Airport', where: 'Outside callers' }] : [])
  const scope = requestedScope()
  let towns: TownChoice[] = []
  let quality: Quality = 'high'
  const setTenantView = (v: TenantView): void => {
    tenantView = v
    saveTenantView(store, v)
    town.setTenantView(v)
    topbar.refresh()
    viewBar.refresh()
  }
  const setIslands = (ids: readonly string[]): void => {
    islands = ids
    connection.setIslands(ids)
    syncAddress()
    viewBar.refresh()
  }
  const viewBar = new ViewBar({
    towns: () => towns,
    // a different town is a different page: load it again, so nothing of the old one is left behind
    switchTown: (town) => { window.location.href = `${window.location.pathname}${addressForTown(window.location.search, town)}${window.location.hash}` },
    quality: () => quality,
    setQuality: (q) => {
      saveQuality(store, q)
      stage.setQuality(q, true)
    },
    view: () => tenantView,
    setView: (v) => setTenantView(v),
    // a different environment is a different town: load the page again for it, so nothing of the old one is left behind
    switchEnv: (id) => {
      const u = new URL(window.location.href)
      u.searchParams.set('env', id)
      window.location.href = u.toString()
    },
    islands: () => islands,
    setIslands: (ids) => setIslands(ids),
    layers: () => layers,
    toggleLayer: (layer: Layer) => {
      layers = toggleLayer(layers, layer)
      town.setLayers(layers)
      syncAddress()
      viewBar.refresh()
    },
    focus: () => focus,
    setFocus: (id: string) => {
      focus = id
      town.setDependencyFocus(focus)
      syncAddress()
      viewBar.refresh()
    },
    theme: () => theme,
    // a different theme is a different page, like a different town: load it again, so nothing of the old one is left behind
    setTheme: (id) => {
      const next = themeById(id)
      if (!next || next.id === theme.id) return
      saveTheme(next.id, store)
      const u = new URL(window.location.href)
      u.searchParams.set('theme', next.id)
      window.location.href = u.toString()
    },
  })
  // the list of views stands next to the town's dropdown, where the dashboard and the diagram have it too
  if (viewSwitch) viewBar.hostSelect(viewSwitch)
  const inspector = new Inspector({
    scope,
    onScreen: (id) => town.buildings.has(id),
    go: (id) => goTo({ kind: 'building', id, name: id, where: '' }),
    view: () => tenantView,
    regionChoice: (id) => town.regionChoice(id),
    setRegion: (id, choice) => town.setRegion(id, choice),
    closed: () => town.select(null),
    viewedAt: () => (history.active ? history.state.viewed : null),
  })
  const legend = new LegendCard((open) => {
    document.getElementById('legend-button')?.classList.toggle('on', open)
    if (open) try { store?.setItem(LEGEND_SEEN_KEY, '1') } catch { /* storage blocked */ }
  }, theme.id)
  document.getElementById('legend-button')!.addEventListener('click', () => legend.toggle())
  const lightingButton = document.getElementById('lighting')!
  const showLighting = (): void => { lightingButton.textContent = lighting === 'day' ? 'Day' : 'Dusk'; lightingButton.classList.toggle('on', lighting === 'dusk') }
  showLighting()
  lightingButton.addEventListener('click', () => {
    lighting = otherLighting(lighting)
    stage.setLighting(lighting)
    saveLighting(store, lighting)
    showLighting()
  })
  // the first visit from this browser opens the legend by itself; automated runs skip that unless they ask (?legend=first)
  const firstVisit = (() => { try { return !!store && store.getItem(LEGEND_SEEN_KEY) === null } catch { return false } })()
  if (!wallParams.on && ((firstVisit && (!testMode || params.get('legend') === 'first')) || params.get('legend') === '1')) legend.open()
  const servicePanel = new ServicePanel((id) => goTo({ kind: 'building', id, name: id, where: '' }))
  // The tools for breaking things exist only in a demo town; a live town never gets them, and the server has no /api/fake for them to call.
  let breakPanel: BreakPanel | null = null
  function startDemoTools(): void {
    if (breakPanel) return
    const fx = new FxClient(scope)
    breakPanel = new BreakPanel(fx, {
      targets: () => [
        { kind: 'town', id: '*', name: 'Whole town', where: '' },
        { kind: 'island', id: 'hub', name: 'Island: Platform hub', where: 'Platform hub' },
        ...islandItems().map((i) => ({ ...i, name: `Island: ${i.name}` })),
        ...buildingItems(),
      ],
      tenants: () => (seen.last?.tenants ?? []) as TenantInfo[],
      view: () => tenantView,
      armedChanged: (armed) => { canvas.style.cursor = armed ? 'crosshair' : 'grab' },
    })
    /** The story bar's camera: glides to a system, a vendor or an island without opening anything. */
    void new StoryBar(fx, (id) => {
      const focus = town.focusOf(id) ?? town.islandFocusOf(id)
      if (focus) stage.focus(focus.target, focus.distance, false, focus.azimuth)
    })
    breakPanel.refresh()
    fx.start()
  }

  const search = new Search(() => [...islandItems(), ...airportItem(), ...buildingItems()], goTo)
  void search

  // What the page has shown so far, for tests and for poking from the console.
  const seen = { snapshots: 0, rejected: 0, buildErrors: 0, buildMs: 0, last: null as Snapshot | null }
  const reportedProblems = new Set<string>()

  function onSnapshot(raw: unknown): void {
    // A snapshot that cannot be drawn is dropped and the town keeps showing the last good one.
    const { snapshot: s, problems } = checkSnapshot(raw)
    for (const p of problems) {
      if (reportedProblems.has(p)) continue
      reportedProblems.add(p)
      console.warn(`Snapshot problem: ${p}`)
    }
    if (!s) {
      seen.rejected++
      topbar.setStatus('badData')
      wall?.setConnection('badData')
      return
    }
    try {
      if (!town.matches(s)) {
        const started = performance.now()
        const why = town.differences(s)
        const firstBuild = town.islands.length === 0
        const before = town.islands.map((i) => i.group.id).join('|')
        const gone = town.root.children.filter((c) => c !== town.cars.object && c !== town.boats.object && c !== town.overlay.object)
        town.root.remove(...gone)
        // removing from the scene frees no graphics memory: a wall running for days would fill it
        for (const i of town.islands) i.weather.dispose()
        disposeTree(gone)
        town.buildings.clear()
        town.islands.length = 0
        town.extent.length = 0
        town.bounds.makeEmpty()
        town.build(s)
        seen.buildMs = performance.now() - started
        // a rebuild freezes the page for a moment, so the console says how long and why
        if (seen.buildMs > 300 && !firstBuild) console.warn(`Town rebuilt in ${Math.round(seen.buildMs)} ms because ${why.slice(0, 6).join('; ')}${why.length > 6 ? `; and ${why.length - 6} more` : ''}.`)
        stage.frame(town.extent)
        // the same islands as before (only a service came or went): the camera stays where the viewer put it
        if (town.islands.map((i) => i.group.id).join('|') !== before) stage.home(true)
        breakPanel?.refresh()
        servicePanel.close()
      }
      town.apply(s)
      town.cars.townDensity = s.trafficDensity
      if (s.mode === 'demo') startDemoTools()
      // a followed tenant that left the environment can no longer be followed
      const pruned = pruneTenants(tenantView, s.tenants ?? [])
      if (pruned !== tenantView) setTenantView(pruned)
      // islands asked for that the town does not have are let go, and the viewer is told
      const kept = pruneIslands(islands, islandChoices(s))
      if (kept !== islands) setIslands(kept)
      if ((s.view?.unknown.length ?? 0) > 0) say(`Not an island of this town, so left out: ${s.view!.unknown.join(', ')}.`)
      viewBar.update(s)
      topbar.refresh()
      inspector.update(s)
      const open = servicePanel.key
      if (open?.startsWith('asset:')) {
        const av = town.assetSummary(open.slice('asset:'.length), s)
        if (av) servicePanel.showAsset(av, seen.last?.groupLabel)
        else servicePanel.close()
      } else if (open) {
        const sv = town.serviceSummary(open, s)
        if (sv) servicePanel.show(sv)
        else servicePanel.close()
      }
    } catch (e) {
      // the layout could not be built: try again with the next snapshot instead of leaving a half-built town for good
      seen.buildErrors++
      town.invalidate()
      console.error('Could not draw the town from this snapshot:', e)
      topbar.setStatus('badData')
      return
    }
    seen.snapshots++
    seen.last = s
    topbar.setStatus('live') // a good snapshot just arrived, whatever the last bad one said
    wall?.setConnection('live')
    if (wall) {
      wall.setTimings(wallTimings(wallParams, s.wall))
      // the town's own light for a wall, whenever the town's setting changes (the first snapshot, or a restart with another one): the address (light=) wins
      const townLight = s.wall?.light ?? null
      if (townLight !== wallTownLight) {
        wallTownLight = townLight
        if (!params.has('light') && isLighting(townLight) && townLight !== lighting) { lighting = townLight; stage.setLighting(lighting, true) }
      }
    }
    wall?.onSnapshot(s, nowSeconds())
    topbar.setSnapshot(s)
    legend.setTopology(s.topology === 'hub-and-spoke' ? 'hub-and-spoke' : 'direct')
    legend.setDemo(s.mode === 'demo')
    legend.setGroupLabel(s.groupLabel)
    stateList.refresh()
    notices.show(s.notices, s.notes ?? [])
    loadingGate.update(s)
  }

  let held = false // for tests: while true, the snapshots from the server are ignored, so one fed by hand stays on screen
  // time travel: while it looks at the past, the live feed is ignored and recorded frames come through the same door
  // a jump in time starts from an empty road and empty water: the cars and boats of the moment left would keep driving into the new one. They are taken away when the jump
  // starts and once more when its frame arrives (the old rates may have sent a few meanwhile); a replay that just plays on is not a jump and keeps its traffic.
  let clearTrafficAtNextFrame = false
  // the links of the live town, kept while the page looks at the past: a frame of the past is drawn with them, so a jump never changes the layout and never builds the town again
  let liveShape: LiveShape | null = null
  const shapeWaiters: (() => void)[] = []
  const history = startHistory({ scope, islands: () => islands, feed: (raw) => {
    if (clearTrafficAtNextFrame) { clearTrafficAtNextFrame = false; town.cars.clear(); town.boats.clear() }
    onSnapshot(withLiveShape(raw, liveShape))
  },
  // a page opened straight into the past has no live snapshot yet: the jump waits a moment (at most 1.5 s) for the first
  prepare: () => (liveShape ? Promise.resolve() : new Promise<void>((resolve) => { shapeWaiters.push(resolve); window.setTimeout(resolve, 1500) })) },
  { beforeId: 'wall-button', machine: true })
  let travelSeen = history.state.travel?.id ?? 0
  history.subscribe(() => {
    const id = history.state.travel?.id ?? 0
    if (id === travelSeen) return
    travelSeen = id
    if (history.state.travel?.quiet) return // a step to the next frame: things do not change that much
    town.cars.clear()
    town.boats.clear()
    clearTrafficAtNextFrame = true
  })
  const connection = new Connection((raw) => {
    if (held) return
    // live snapshots keep coming while the page looks at the past: their links are what its frames are drawn with
    const shape = liveShapeOf(raw)
    if (shape) { liveShape = shape; for (const w of shapeWaiters.splice(0)) w() }
    if (!history.active) onSnapshot(raw)
  }, (st) => { topbar.setStatus(st); wall?.setConnection(st); markFeed(st) }, scope, (e) => {
    banner.textContent = e.environments.length === 0 && e.towns
      ? `There is no town "${e.requestedTown ?? ''}". Available: ${e.towns.join(', ') || 'none'}.`
      : `There is no environment "${e.requested ?? ''}". Available: ${e.environments.join(', ') || 'none'}.`
    banner.hidden = false
  }, islands, { persistent: wallParams.on, retryMs: wallParams.retry * 1000 })
  connection.start()
  void fetchTowns().then((list) => { towns = list; viewBar.refresh() })

  let wallTownLight: string | null | undefined
  // Wall mode: a tour, a status strip and change cues, over the same town.
  const nowSeconds = (): number => (testMode ? simTime : clock.getElapsed())
  const wall = wallParams.on
    ? new WallMode(wallParams.hold, {
        // on the wall a building with a problem is looked at from the front (the side of its door), as an island is
        focusOf: (f) => {
          if (f.kind !== 'building') return town.islandFocusOf(f.id)
          const place = town.focusOf(f.id)
          const front = town.frontOf(f.id)
          return place && front !== null ? { ...place, azimuth: front } : place
        },
        go: (f, cut) => {
          // an island, or a tall building, on the wall is stood further back and lifted above the status strip, which covers the bottom of the screen
          const strip = f.tall !== undefined ? (f.tall ? document.getElementById('wall-strip') : null) : f.azimuth !== undefined ? document.getElementById('wall-strip') : null
          const fit = strip && !strip.hidden ? wallFraming(strip.getBoundingClientRect().height + 16, window.innerHeight) : { zoom: 1, lift: 0 }
          stage.focus(f.target, f.distance * fit.zoom, cut, f.azimuth, fit.lift)
        },
        home: (cut) => stage.home(cut),
        select: (id) => town.select(id),
      }, wallParams.overview, wallParams.overviewIsland)
    : null

  // Quality: the preset the page opens with, and what depends on it. A level chosen on purpose is never stepped down from.
  const qualityStart = startQuality(query, store, wallParams.on ? 'medium' : 'high')
  stage.onQualityChange = (preset) => {
    quality = preset.id
    town.cars.density = preset.traffic
    town.boats.density = preset.traffic
    viewBar.refresh()
  }
  stage.setQuality(qualityStart.quality, qualityStart.chosen)

  // Hover: name and numbers for the building under the pointer.
  const ray = new THREE.Raycaster()
  const pointer = new THREE.Vector2()
  let pointerPx = { x: 0, y: 0 }
  let dirty = false
  // Cars: a card with both ends for the car under the pointer, and signs on the nearest ones when the camera is close.
  const carSigns = new CarSigns(town.cars)
  const cameraDistance = (): number => stage.camera.position.distanceTo(stage.controls.target)
  canvas.addEventListener('pointermove', (e) => {
    pointerPx = { x: e.clientX, y: e.clientY }
    pointer.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1)
    dirty = true
  })
  canvas.addEventListener('pointerleave', () => showTooltip(null, 0, 0))
  // the executive summary opens from the sign over an island's road; the camera stays where it is
  let summary: ExecutiveSummary | null = null
  const openSummary = (islandId: string): void => {
    const s = seen.last
    if (!s) return
    summary?.close()
    summary = new ExecutiveSummary({ query: scopeParams(scope), pillarId: islandId, pillarName: s.groups.find((g) => g.id === islandId)?.displayName ?? islandId, snapshot: () => seen.last, go: (id) => inspector.open(id) })
    summary.open()
  }
  // A click (not a drag) on a building glides the camera to it and keeps its name board visible; a click on the sea lets go.
  let down: { x: number; y: number } | null = null
  canvas.addEventListener('pointerdown', (e) => { stage.cancelGlide(); down = { x: e.clientX, y: e.clientY } })
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return
    down = null
    pointer.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1)
    ray.setFromCamera(pointer, stage.camera)
    // a click on a car keeps its card on it; a click on anything else lets go and does what it always did
    const car = carSigns.pick(ray.ray, cameraDistance())
    carSigns.click(car)
    if (car) return
    const hit = ray.intersectObjects(town.hitMeshes(), false)[0]
    // the sign over an island's road, when nothing stands in front of it: the executive summary opens and nothing else happens
    const sign = ray.intersectObjects(town.gantryHits(), false)[0]
    if (sign && (!hit || sign.distance < hit.distance)) { openSummary(sign.object.userData.gantryIsland as string); return }
    const b = hit?.object.userData.building as Building | undefined
    // nothing but a service's sign or hedge under the pointer: open that service
    const svc = b ? undefined : ray.intersectObjects(town.serviceHits(), false)[0]?.object.userData.serviceKey as string | undefined
    const sv = svc && seen.last ? town.serviceSummary(svc, seen.last) : null
    // a resource building (a vault, a storage account) opens its own small card
    const asset = b || svc ? undefined : ray.intersectObjects(town.assetHits(), false)[0]?.object.userData.assetId as string | undefined
    const av = asset && seen.last ? town.assetSummary(asset, seen.last) : null
    // the pier, the crates or the dead-letter pen of an island: that island's queues with dead letters
    const pier = b || svc || asset ? undefined : ray.intersectObjects(town.harbourHits(), false)[0]?.object.userData.harbourIsland as string | undefined
    // a scenario waiting for its target takes the click instead of opening the building
    if (breakPanel?.armed) {
      if (b) breakPanel.aimAt(b.id)
      return
    }
    if (b) { servicePanel.close(); inspector.open(b.id) }
    else if (sv) { inspector.close(); servicePanel.show(sv) }
    else if (av) { inspector.close(); servicePanel.showAsset(av, seen.last?.groupLabel) }
    else if (pier) { servicePanel.close(); inspector.close(); stateList.toggle('DeadLetters', new DOMRect(e.clientX, e.clientY, 0, 0), pier) }
    else { servicePanel.close(); inspector.close() }
    town.select(b?.id ?? null)
    // a click on the ground of the airport or of a pillar's or third party's island (not the hub's) glides to that whole island
    let focus = b ? town.focusOf(b.id) : null
    if (!b && !sv && !av && !pier) {
      const ground = ray.ray.intersectPlane(groundPlane, groundHit)
      const isl = ground ? town.islandAt(ground.x, ground.z) : null
      const id = isl ? isl.id : ground && town.airportAt(ground.x, ground.z) ? 'airport' : null
      if (id) focus = town.islandFocusOf(id)
    }
    if (focus) stage.focus(focus.target, focus.distance, false, focus.azimuth)
  })

  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.55)
  const groundHit = new THREE.Vector3()
  const islandLabels = new IslandLabels()
  const updateIslandLabels = (): void => islandLabels.update(town.islandLabels(), stage.camera, stage.camera.position.distanceTo(stage.controls.target), window.innerWidth, window.innerHeight)
  function hover(): void {
    if (!dirty) return
    dirty = false
    ray.setFromCamera(pointer, stage.camera)
    const hits = ray.intersectObjects(town.hitMeshes(), false)
    const b = hits[0]?.object.userData.building as Building | undefined
    showTooltip(b?.node ?? null, pointerPx.x, pointerPx.y, tenantView)
    // over a pier, its crates or its dead-letter pen: what the pier carries
    const pierId = b ? undefined : ray.intersectObjects(town.harbourHits(), false)[0]?.object.userData.harbourIsland as string | undefined
    const pier = pierId ? town.pierSummary(pierId) : null
    // over an island's sign: the pillar's name and its traffic
    const signId = b || pier ? undefined : ray.intersectObjects(town.signHits(), false)[0]?.object.userData.signIsland as string | undefined
    const sign = signId ? town.signSummary(signId) : null
    if (pier) showIslandTooltip(pier.name, false, pointerPx.x, pointerPx.y, pier.lines)
    else if (sign && sign.lines.length > 0) showIslandTooltip(sign.name, false, pointerPx.x, pointerPx.y, sign.lines, 'traffic')
    // over an island but no building: the island's name
    else if (!b) {
      const ground = ray.ray.intersectPlane(groundPlane, groundHit)
      const isl = ground ? town.islandAt(ground.x, ground.z) : null
      const airport = ground && !isl ? town.airportAt(ground.x, ground.z) : null
      if (isl) showIslandTooltip(isl.name, isl.vendor, pointerPx.x, pointerPx.y)
      else if (airport) showIslandTooltip(airport.name, false, pointerPx.x, pointerPx.y, airport.lines, 'outside callers')
    }
    const overSign = !b && ray.intersectObjects(town.gantryHits(), false).length > 0
    const overService = !b && (pier != null || ray.intersectObjects(town.serviceHits(), false).length > 0 || ray.intersectObjects(town.assetHits(), false).length > 0)
    canvas.style.cursor = breakPanel?.armed ? 'crosshair' : b || overService || overSign ? 'pointer' : 'grab'
  }

  // ?test=1 is for automated tests: nothing is drawn on its own, and time moves only when the test calls city.step(seconds).
  // Software rendering draws a frame in seconds, so tests read the scene's state instead of waiting for frames.
  let simTime = 0
  // paused in the past: cars and boats stand still where they are
  const trafficDt = (dt: number): number => (history.state.active && history.state.paused ? 0 : dt)
  function step(seconds: number, dt = 0.1): void {
    for (let t = 0; t < seconds - 1e-9; t += dt) {
      simTime += dt
      stage.tick(dt, simTime)
      town.update(dt, simTime, stage.camera, trafficDt(dt))
      events.update(dt)
      wall?.tick(simTime)
    }
    updateIslandLabels()
    carSigns.update(stage.camera, cameraDistance(), stage.controls.target, window.innerWidth, window.innerHeight)
  }

  // Debug handle for automated tests, screenshots and poking from the console. A production page does not publish it (it would be a public surface for other scripts to depend on) unless the address has ?test=1.
  const handle = {
    stage, town, THREE, seen, step, islandLabels, carSigns,
    /** Opens the executive summary of an island as a click on its sign does, for tests. */
    openSummary: (id: string) => openSummary(id),
    summary: () => summary,
    /** Reads what is under the pointer now and shows its tooltip, for tests (a test page draws no frames on its own). */
    hover: () => hover(),
    /** The scripted event of the theme: start it, stop it, jump to a moment, or read what is going on. */
    event: {
      id: () => events.eventId,
      play: () => events.play(),
      stop: () => events.stop(),
      playing: () => events.playing,
      time: () => events.time,
      setTime: (t: number) => events.setTime(t),
      inspect: () => events.current?.inspect(events.time) ?? null,
      caption: () => { const el = document.getElementById('event-caption'); return el && !el.hidden ? el.textContent ?? '' : '' },
      placement: () => events.lastPlacement,
      hits: () => events.current?.hits() ?? {},
      islands: () => town.eventSites().map((e) => e.source.id),
    },
    /** Hand the page a snapshot as if the server had sent it. */
    feed: (raw: unknown) => onSnapshot(raw),
    /** The time travel controller, for tests. */
    history,
    /** For tests: let the page wait for its sources again, as it does when it has just opened. */
    resetLoading: () => loadingGate.reset(),
    /** For tests: while on, the server's own snapshots are ignored so a fed one cannot be undone by a newer one. */
    hold: (on: boolean) => { held = on },
    unknownHosts,
    inspect: (id: string) => town.inspect(id),
    inspectIsland: (id: string) => town.inspectIsland(id),
    inspectRoutes: () => town.inspectRoutes(),
    inspectAirport: () => town.inspectAirport(),
    inspectRoads: () => town.inspectRoads(),
    inspectServices: (id: string) => town.inspectServices(id),
    inspectAssets: (id: string) => town.inspectAssets(id),
    inspectHubClusters: () => town.inspectHubClusters(),
    /** Open a service's panel as a click on its sign would. */
    openService: (key: string) => { const sv = seen.last ? town.serviceSummary(key, seen.last) : null; if (sv) { inspector.close(); servicePanel.show(sv) } return sv },
    /** Open a resource building's card as a click on it would. */
    openAsset: (id: string) => { const av = seen.last ? town.assetSummary(id, seen.last) : null; if (av) { inspector.close(); servicePanel.showAsset(av, seen.last?.groupLabel) } return av },
    tenantView: () => tenantView,
    breakArmed: () => breakPanel?.armed ?? false,
    mode: () => seen.last?.mode ?? null,
    /** Where a building is on the screen, in page pixels, so a test can click it. */
    screenOf: (id: string) => {
      const f = town.focusOf(id)
      if (!f) return null
      stage.camera.updateMatrixWorld()
      const v = f.target.clone().setY(3).project(stage.camera)
      return { x: ((v.x + 1) / 2) * window.innerWidth, y: ((1 - v.y) / 2) * window.innerHeight }
    },
    /** Where an island's pier is on the screen, in page pixels, so a test can click it. */
    screenOfPier: (islandId: string) => {
      const hit = town.harbourHits().find((h) => h.userData.harbourIsland === islandId)
      if (!hit) return null
      stage.camera.updateMatrixWorld()
      const v = hit.getWorldPosition(new THREE.Vector3()).project(stage.camera)
      return { x: ((v.x + 1) / 2) * window.innerWidth, y: ((1 - v.y) / 2) * window.innerHeight }
    },
    /** Frames an island's pier close up. */
    framePier: (islandId: string) => {
      const hit = town.harbourHits().find((h) => h.userData.harbourIsland === islandId)
      if (hit) stage.focus(hit.getWorldPosition(new THREE.Vector3()), 24, true)
    },
    layers: () => layers,
    /** The headline numbers as the top bar shows them for the tenants chosen. */
    totals: () => (seen.last ? viewTotals(seen.last, tenantView) : null),
    lighting: () => lighting,
    /** What the wall is doing (mode, stop, caption, note, the strip's words); null when wall mode is off. */
    wall: () => (wall ? { ...wall.status(), controls: wallControls?.state() ?? null } : null),
    quality: () => quality,
    /** Opens the live socket again counts: how many times it was opened. */
    connectionOpened: () => connection.opened,
    dropConnection: () => connection.drop(),
    muteFeed: (muted: boolean, silentAfterMs?: number) => connection.mute(muted, silentAfterMs),
    /** How strongly lit windows glow right now (Dusk makes them glow more). */
    windowGlow: () => WINDOW_GLOW.value,
    towns: () => towns,
    themeId: () => theme.id,
    /** The colours the scene was built with: the theme's own. */
    palette: () => livePalette,
    /** True when the sky has stars (a theme set in space). */
    hasStars: () => !!stage.scene.getObjectByName('stars'),
    islands: () => islands,
    /** Every island of the town, on screen or not. */
    islandChoices: () => viewBar.islandList,
    setIslands,
    inspectLayers: () => town.inspectLayers(),
    inspectEdge: () => town.inspectEdge(),
    inspector: () => ({ id: inspector.openId, tab: inspector.activeTab }),
    openSystem: (id: string, tab?: 'overview' | 'links' | 'logs' | 'config') => { servicePanel.close(); inspector.open(id, tab) },
    legendOpen: () => legend.isOpen,
    /** The tenants the top bar's list shows, grouped as it groups them. */
    tenantList: () => viewBar.listed,
    setTenantView,
    drawnCars: () => ({ drawn: town.cars.drawn, sent: town.cars.sent, byTenant: town.cars.tenantCounts() }),
    inspectVendors: () => town.inspectVendors(),
    overlay: () => town.overlay.status(),
    /** Draw once and say how much that took: draw calls, triangles and milliseconds. */
    measureFrame: () => {
      const t0 = performance.now()
      stage.render()
      const ms = performance.now() - t0
      const info = stage.renderer.info.render
      return { ms, calls: info.calls, triangles: info.triangles }
    },
  }
  if (import.meta.env.DEV || testMode) (window as unknown as { city: unknown }).city = handle

  const clock = new THREE.Timer()
  clock.connect(document) // time stands still while the tab is hidden, so coming back does not jump
  const failed = new Set<string>()
  function frame(): void {
    // schedule the next frame first, so an error below can never stop the loop
    requestAnimationFrame(frame)
    clock.update()
    const dt = Math.min(clock.getDelta(), 0.1)
    const time = clock.getElapsed()
    try {
      stage.tick(dt, time)
      town.update(dt, time, stage.camera, trafficDt(dt))
      events.update(dt)
      wall?.tick(time)
      updateIslandLabels()
      // the time machine screen of a jump covers the town, so drawing it behind would only take the graphics chip from the animation
      if (!document.body.classList.contains('history-machine')) {
        carSigns.update(stage.camera, cameraDistance(), stage.controls.target, window.innerWidth, window.innerHeight)
        hover()
        stage.render()
      }
    } catch (e) {
      const key = String(e)
      if (!failed.has(key)) {
        failed.add(key)
        console.error('Frame failed, carrying on:', e)
      }
    }
  }
  if (!testMode) frame()
}
