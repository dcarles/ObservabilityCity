import { groupWords } from '../groupLabel'
import { fitHeads } from './sticky'
import '../style.css'
import '../dashboard.css'
import { startHistory } from '../history/start'
import { Connection, markFeed, SILENT_WORDS, type ConnectionState } from '../connection'
import { checkSnapshot } from '../snapshotGuard'
import { Inspector } from '../inspector'
import { requestedScope, scopeParams } from '../scope'
import { ExecutiveSummary } from '../executive/popup'
import { entryStates } from '../executive/entry'
import { ViewBar } from '../viewbar'
import { NoticesPanel } from '../noticesPanel'
import { UnknownHostsPanel } from '../unknownHosts'
import { LoadingGate } from '../loadingGate'
import { browserStore, isLighting, LIGHTING_KEY, startLighting, saveLighting, type Lighting } from '../lighting'
import { pruneTenants, type TenantView } from '../tenants'
import { islandsParam, parseIslands, pruneIslands, islandChoices } from '../islands'
import { isViewMode, loadTenantView, saveTenantView, viewSwitchAddress } from '../viewMode'
import { hiddenVendorsParam, parseHiddenVendors, toggleVendor, vendorChoices, withoutHiddenVendors } from '../vendorFilter'
import { addressForTown, fetchTowns, type TownChoice } from '../scope'
import type { Snapshot } from '../types'
import { buildDashboard, pillarSelection, type Dashboard } from './model'
import { freshnessHtml, hiddenHtml, pillarMenuHtml, pillarsHtml, sectionsHtml, summaryHtml, type UiState } from './render'
import { dashLegendHtml } from './legend'
import { parseWall, wallTimings } from '../wall/params'
import { enterWall, startWallControls } from '../wall/controls'
import { WallMode } from '../wall/wall'
import { dashPlaceOf, type DashPlace } from './wallPlace'
import { feedLateAfter, historyLines, marker, popupLeft, sourceLines } from './freshness'
import type { PagePlug } from '../architecture/page'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

/**
 * The plain dashboard: the same snapshot and the same live feed as the town, as numbers and tables. It never loads three.js. The architecture view uses this page
 * as its frame (the menu, the filters, the drawer, the feed marker) and puts its diagram in place of the tables: `plug` draws it from each snapshot.
 */
export function startDashboard(plug?: PagePlug): void {
  const store = browserStore()
  const scope = requestedScope()
  document.body.classList.add('dash')
  if (plug) document.body.classList.add('arch')
  $('dash-root').hidden = false
  $('wall-button-dash').hidden = !!plug
  // the drawer and the lists the town floats over its scene sit in the page here
  const filters = $('dash-filters')
  filters.appendChild($('view-bar'))
  $('dash-more').append($('unknown-hosts'), $('notices'))

  // light or dark: the same choice the town calls Day and Dusk, so the browser remembers one thing
  let mode: Lighting = (() => {
    const asked = startLighting(window.location.search, store, 'day')
    try { if (!store?.getItem(LIGHTING_KEY) && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dusk' } catch { /* no storage */ }
    return asked
  })()
  const showMode = (): void => {
    document.body.dataset.mode = mode === 'dusk' ? 'dark' : 'light'
    $('dash-theme').textContent = mode === 'dusk' ? 'Light' : 'Dark'
  }
  showMode()
  $('dash-theme').addEventListener('click', () => {
    mode = mode === 'dusk' ? 'day' : 'dusk'
    if (isLighting(mode)) saveLighting(store, mode)
    showMode()
  })

  // panels start below the menu, which wraps to more rows on a narrow screen
  const menuBar = $('dash-menu')
  const measureMenu = (): void => {
    document.documentElement.style.setProperty('--bar-h', `${menuBar.offsetHeight - 12}px`)
    document.documentElement.style.setProperty('--menu-h', `${menuBar.offsetHeight}px`)
    fit()
  }
  // the column titles of each table stay under the menu and leave with the table's last service row
  let frame = 0
  function fit(): void {
    if (frame) return
    frame = requestAnimationFrame(() => { frame = 0; fitHeads(document.getElementById('dash-pillars') ?? document, menuBar.offsetHeight) })
  }
  window.addEventListener('scroll', fit, { passive: true })
  measureMenu()
  new ResizeObserver(measureMenu).observe(menuBar)

  const viewSelect = $<HTMLSelectElement>('view-select')
  viewSelect.value = plug ? 'architecture' : 'dashboard'
  viewSelect.addEventListener('change', () => {
    const to = viewSelect.value
    if (isViewMode(to)) window.location.href = viewSwitchAddress(window.location, to, store)
  })

  const ui = { openPillars: new Set<string>(), groups: new Map<string, boolean>(), databases: new Map<string, boolean>(), connections: new Set<string>(), sections: new Set<string>(), summary: new Map() as ReadonlyMap<string, import('../executive/entry').EntryState> }
  let tenantView: TenantView = loadTenantView(store)
  let islands: readonly string[] = parseIslands(window.location.search)
  /** Third parties the viewer hid on their own; the server already drops one whose callers are all hidden. */
  let hiddenVendors: readonly string[] = parseHiddenVendors(window.location.search)
  let towns: TownChoice[] = []
  let last: Snapshot | null = null
  let model: Dashboard | null = null
  const seen = { snapshots: 0, rejected: 0 }
  const shown = { sum: '', pillars: '', hidden: '', menu: '', brand: '', sections: '', group: '' }
  const regionChoices = new Map<string, string>()

  const inspector = new Inspector({
    scope,
    onScreen: (id) => !!last?.groups.some((g) => g.nodes.some((n) => n.id === id)),
    go: (id) => inspector.open(id),
    view: () => tenantView,
    regionChoice: (id) => (regionChoices.get(id) ?? 'worst') as ReturnType<ConstructorParameters<typeof Inspector>[0]['regionChoice']>,
    setRegion: (id, choice) => { regionChoices.set(id, choice as string); if (last) inspector.update(last) },
    closed: () => {},
    viewedAt: () => (history.active ? history.state.viewed : null),
  })
  const notices = new NoticesPanel()
  plug?.start(inspector, store)
  const unknownHosts = new UnknownHostsPanel(scope, () => (last?.groups ?? []).flatMap((g) => g.nodes).filter((n) => n.kind === 'Api').map((n) => n.id).sort(), () => last?.internalVendorsLabel ?? 'Internal services')
  unknownHosts.start()
  const loadingGate = new LoadingGate(undefined, () => unknownHosts.refresh())

  const setTenantView = (v: TenantView): void => {
    tenantView = v
    saveTenantView(store, v)
    viewBar.refresh()
    draw()
  }
  const setIslands = (ids: readonly string[]): void => {
    islands = ids
    connection.setIslands(ids)
    const q = new URLSearchParams(window.location.search)
    const p = islandsParam(ids)
    if (p) q.set('islands', p)
    else q.delete('islands')
    const text = q.toString().replace(/%2C/g, ',')
    window.history.replaceState(null, '', `${window.location.pathname}${text ? `?${text}` : ''}${window.location.hash}`)
  }
  const setHiddenVendors = (ids: readonly string[]): void => {
    hiddenVendors = ids
    const q = new URLSearchParams(window.location.search)
    const p = hiddenVendorsParam(ids)
    if (p) q.set('hidevendors', p)
    else q.delete('hidevendors')
    const text = q.toString().replace(/%2C/g, ',')
    window.history.replaceState(null, '', `${window.location.pathname}${text ? `?${text}` : ''}${window.location.hash}`)
    draw()
  }
  const viewBar = new ViewBar({
    towns: () => towns,
    // a different company is a different page: load it again, so nothing of the old one is left behind
    switchTown: (town) => { window.location.href = `${window.location.pathname}${addressForTown(window.location.search, town)}${window.location.hash}` },
    quality: () => 'high',
    setQuality: () => {},
    view: () => tenantView,
    setView: setTenantView,
    switchEnv: (id) => { const u = new URL(window.location.href); u.searchParams.set('env', id); window.location.href = u.toString() },
    islands: () => islands,
    setIslands: (ids) => setIslands(ids),
    layers: () => ({ roads: true, dependencies: false }) as never,
    toggleLayer: () => {},
    focus: () => '',
    setFocus: () => {},
    theme: () => ({ id: 'harbour-town', name: '', blurb: '' }) as never,
    setTheme: () => {},
  }, ['town', 'env', 'tenant'])
  viewBar.hostSelect(viewSelect)
  void fetchTowns().then((list) => { towns = list; $('dash-brand').hidden = list.length > 1; viewBar.refresh() })

  /** Draws what changed. Open and closed things live in `ui`, so a new snapshot never undoes them, and the page keeps its scroll place. */
  function draw(): void {
    if (!last) return
    const shownSnapshot = withoutHiddenVendors(last, hiddenVendors)
    model = buildDashboard(shownSnapshot, tenantView)
    ui.summary = entryStates(shownSnapshot)
    const y = window.scrollY
    const active = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-toggle],[data-hide],[data-show],[data-db],[data-group],[data-conn]')
    const key = active ? (['toggle', 'hide', 'show', 'db', 'group'] as const).map((k) => (active.dataset[k] !== undefined ? `[data-${k}="${CSS.escape(active.dataset[k]!)}"]` : '')).join('') : ''
    const put = (id: string, html: string, k: keyof typeof shown): void => { if (shown[k] !== html) { shown[k] = html; $(id).innerHTML = html } }
    if (shown.brand !== model.townName) { shown.brand = model.townName; $('dash-brand').textContent = model.townName }
    // the town's own word for an island (groupLabel) on the menu button and the heading; the page's own words (Pillars) until the first snapshot
    const groups = groupWords(model.groupLabel).many
    if (shown.group !== groups) { shown.group = groups; $('pillars-button-label').textContent = groups; $('dash-pillars-title').textContent = groups }
    put('dash-sum', summaryHtml(model), 'sum')
    put('dash-pillars', pillarsHtml(model, ui as UiState), 'pillars')
    put('hidden-pillars', hiddenHtml(model), 'hidden')
    put('pillar-menu', pillarMenuHtml(model, vendorChoices(last, hiddenVendors), last.internalVendorsLabel), 'menu')
    if (plug) { plug.draw(shownSnapshot, model, tenantView); fit(); return }
    put('dash-sections', sectionsHtml(model, ui as UiState), 'sections')
    if (window.scrollY !== y) window.scrollTo(0, y)
    fit()
    if (key) document.querySelector<HTMLElement>(key)?.focus({ preventScroll: true })
    markWallFocus()
  }

  function onSnapshot(raw: unknown): void {
    const { snapshot: s, problems } = checkSnapshot(raw)
    for (const p of problems) console.warn(`Snapshot problem: ${p}`)
    if (!s) { seen.rejected++; setStatus('badData'); return }
    const now = Date.now()
    if (arrivedAt !== null) { gaps.push((now - arrivedAt) / 1000); if (gaps.length > 10) gaps.shift() }
    arrivedAt = now
    last = s
    seen.snapshots++
    wallSnapshot = s
    const pruned = pruneTenants(tenantView, s.tenants ?? [])
    if (pruned !== tenantView) { tenantView = pruned; saveTenantView(store, pruned) }
    const kept = pruneIslands(islands, islandChoices(s))
    if (kept !== islands) setIslands(kept)
    viewBar.update(s)
    inspector.update(s)
    notices.show(s.notices, s.notes ?? [])
    loadingGate.update(s)
    draw()
    wall?.setTimings(wallTimings(wallParams, s.wall))
    wall?.onSnapshot(s, wallNow())
    if (!freshPop.hidden) drawFreshness()
    setStatus('live')
  }

  // how fresh the feed is: seconds since the last snapshot arrived, and the lines of the popup
  let connected = false
  let arrivedAt: number | null = null
  const gaps: number[] = []
  const freshButton = $('fresh-button')
  const freshPop = $('fresh-pop')
  function drawMarker(): void {
    const since = arrivedAt === null ? null : (Date.now() - arrivedAt) / 1000
    const m = marker(connected, since, feedLateAfter(gaps))
    freshButton.textContent = `${m.text} ${freshPop.hidden ? '▾' : '▴'}`
    freshButton.classList.toggle('late', m.late)
  }
  function drawFreshness(): void {
    freshPop.innerHTML = freshnessHtml(sourceLines(last?.sources, Date.now()), historyLines(history.state))
    const r = freshButton.getBoundingClientRect()
    freshPop.style.top = `${r.bottom + 6}px`
    freshPop.style.left = `${popupLeft(r.left, freshPop.offsetWidth, window.innerWidth)}px`
  }
  freshButton.addEventListener('click', () => {
    freshPop.hidden = !freshPop.hidden
    freshButton.setAttribute('aria-expanded', String(!freshPop.hidden))
    if (!freshPop.hidden) drawFreshness()
    drawMarker()
  })
  document.addEventListener('pointerdown', (e) => {
    if (!freshPop.hidden && !(e.target as HTMLElement).closest('.fresh')) { freshPop.hidden = true; freshButton.setAttribute('aria-expanded', 'false'); drawMarker() }
  })
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !freshPop.hidden) { freshPop.hidden = true; freshButton.setAttribute('aria-expanded', 'false'); drawMarker() } })
  window.addEventListener('resize', () => { if (!freshPop.hidden) drawFreshness() })
  window.setInterval(drawMarker, 1000)
  drawMarker()

  // the small legend: a "?" in the menu that opens a short list of what the colours mean
  const legendButton = $('dash-legend-button')
  const legendPop = $('dash-legend')
  legendPop.innerHTML = plug ? plug.legend : dashLegendHtml()
  const closeLegend = (): void => { legendPop.hidden = true; legendButton.setAttribute('aria-expanded', 'false') }
  legendButton.addEventListener('click', () => {
    legendPop.hidden = !legendPop.hidden
    legendButton.setAttribute('aria-expanded', String(!legendPop.hidden))
    if (!legendPop.hidden) {
      const r = legendButton.getBoundingClientRect()
      legendPop.style.top = `${r.bottom + 6}px`
      legendPop.style.left = `${popupLeft(r.left, legendPop.offsetWidth, window.innerWidth)}px`
    }
  })
  document.addEventListener('pointerdown', (e) => { if (!legendPop.hidden && !(e.target as HTMLElement).closest('.dl')) closeLegend() })
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !legendPop.hidden) closeLegend() })
  window.addEventListener('resize', closeLegend)

  function setStatus(st: ConnectionState): void {
    connected = st === 'live' || st === 'badData' // silent counts as not connected
    drawMarker()
    const label = { connecting: 'Connecting…', live: last?.mode === 'demo' ? 'Live (demo data)' : 'Live', reconnecting: 'Reconnecting…', offline: 'Backend offline', badData: 'Bad data, showing the last good data', silent: SILENT_WORDS }[st]
    markFeed(st)
    const el = $('dash-status')
    el.className = `livepill ${st === 'live' ? '' : st === 'offline' || st === 'badData' || st === 'silent' ? 'off' : 'wait'}`
    el.lastElementChild!.textContent = label
    wall?.setConnection(st)
  }

  // Wall mode: the same page for a screen nobody touches. Big text, no menu, a status strip, and a tour that opens one pillar at a time (what needs
  // attention first) and brings the service to the middle. The director and strip are the town wall's own.
  const wallParams = plug ? { ...parseWall(window.location.search, store), on: false } : parseWall(window.location.search, store) // the diagram has no wall mode
  let wallSnapshot: Snapshot | null = null
  let wallFocus: string | null = null
  let skew = 0
  const wallNow = (): number => performance.now() / 1000 + skew
  function markWallFocus(): void {
    document.querySelectorAll('.wall-focus').forEach((e) => e.classList.remove('wall-focus'))
    if (wallFocus) document.querySelector(`#dash-pillars tr.row[data-system="${CSS.escape(wallFocus)}"]`)?.classList.add('wall-focus')
  }
  const wall = wallParams.on
    ? new WallMode<DashPlace>(wallParams.hold, {
        focusOf: (f) => dashPlaceOf(f, wallSnapshot?.groups ?? [], model?.pillars.map((p) => p.id) ?? []),
        go: (place, cut) => {
          wallFocus = place.system
          ui.openPillars = new Set([place.pillar])
          draw()
          const target = (place.system ? document.querySelector(`#dash-pillars tr.row[data-system="${CSS.escape(place.system)}"]`) : null)
            ?? document.querySelector(`#dash-pillars [data-pillar="${CSS.escape(place.pillar)}"]`)
          target?.scrollIntoView({ block: 'center', behavior: cut ? 'auto' : 'smooth' })
        },
        home: (cut) => {
          wallFocus = null
          ui.openPillars = new Set()
          draw()
          window.scrollTo({ top: 0, behavior: cut ? 'auto' : 'smooth' })
        },
        select: () => {},
      }, wallParams.overview, wallParams.overviewIsland)
    : null
  if (wall) {
    document.body.classList.add('wall')
    const zoom = (): void => document.documentElement.style.setProperty('--wall-zoom', String(Math.min(2.6, Math.max(1.25, window.innerWidth / 1100))))
    zoom()
    window.addEventListener('resize', zoom)
    window.setInterval(() => wall.tick(wallNow()), 1000)
  }
  const wallControls = wall ? startWallControls(store, { offerFullscreen: !new URLSearchParams(window.location.search).has('test') }) : null
  $('wall-button-dash').addEventListener('click', () => enterWall(store))

  let held = false // for tests: while true, the snapshots from the server are ignored, so one fed by hand stays on screen
  // time travel: while it looks at the past, the live feed is ignored and recorded frames come through the same door
  const history = startHistory({ scope, islands: () => islands, feed: (raw) => onSnapshot(raw) }, { beforeId: 'wall-button-dash' })
  const connection = new Connection((raw) => { if (!held && !history.active) onSnapshot(raw) }, setStatus, scope, (e) => {
    const b = $('banner')
    b.textContent = `There is no environment "${e.requested ?? ''}". Available: ${e.environments.join(', ') || 'none'}.`
    b.hidden = false
    b.style.display = 'block'
  }, islands, { persistent: wallParams.on, retryMs: wallParams.retry * 1000 })
  connection.start()

  // the executive summary: its button is in a pillar's row here and in the architecture view's pick bar, so one listener on the page opens it
  let summary: ExecutiveSummary | null = null
  document.addEventListener('click', (e) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-summary]')?.dataset.summary
    if (id === undefined || !last) return
    summary?.close()
    summary = new ExecutiveSummary({ query: scopeParams(scope), pillarId: id, pillarName: last.groups.find((g) => g.id === id)?.displayName ?? id, snapshot: () => last, go: (n) => inspector.open(n) })
    summary.open()
  })

  // one listener for the whole page: the markup is redrawn with every snapshot
  const root = $('dash-root')
  root.addEventListener('click', (e) => {
    const t = e.target as HTMLElement
    const attr = (name: string): string | undefined => t.closest<HTMLElement>(`[${name}]`)?.getAttribute(name) ?? undefined
    const toggle = attr('data-toggle')
    const hide = attr('data-hide')
    const show = attr('data-show')
    const db = attr('data-db')
    const details = attr('data-details')
    const conn = attr('data-conn')
    const group = attr('data-group')
    const system = t.closest<HTMLElement>('[data-system]')?.dataset.system
    if (toggle !== undefined) { if (ui.openPillars.has(toggle)) ui.openPillars.delete(toggle); else ui.openPillars.add(toggle); draw(); return }
    if (hide !== undefined && last) { setIslands(pillarSelection(last, hide, false)); return }
    if (show !== undefined && last) { setIslands(pillarSelection(last, show, true)); return }
    if (db !== undefined && model) {
      const row = model.pillars.flatMap((p) => p.groups.flatMap((g) => g.rows)).find((r) => r.id === db)
      if (row) { ui.databases.set(db, !(ui.databases.get(db) ?? row.tenantsOpenByDefault)); draw() }
      return
    }
    if (conn !== undefined) { if (ui.connections.has(conn)) ui.connections.delete(conn); else ui.connections.add(conn); draw(); return }
    if (details !== undefined) { inspector.open(details, 'overview'); return }
    if (group !== undefined && model) {
      const g = model.pillars.flatMap((p) => p.groups).find((x) => x.key === group)
      if (g) { ui.groups.set(group, !(ui.groups.get(group) ?? (g.level === 'warn' || g.level === 'bad'))); draw() }
      return
    }
    if (system) inspector.open(system)
  })
  $('dash-sections').addEventListener('toggle', (e) => {
    const d = e.target as HTMLDetailsElement
    const id = d.dataset.section
    if (id) { if (d.open) ui.sections.add(id); else ui.sections.delete(id) }
  }, true)
  const menu = $('pillar-menu')
  const button = $('pillars-button')
  button.addEventListener('click', () => { menu.hidden = !menu.hidden; button.setAttribute('aria-expanded', String(!menu.hidden)) })
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !(e.target as HTMLElement).closest('.vb')) { menu.hidden = true; button.setAttribute('aria-expanded', 'false') } })
  menu.addEventListener('change', (e) => {
    const box = e.target as HTMLInputElement
    const id = box.dataset.pillarBox
    const vendor = box.dataset.vendorBox
    if (box.dataset.pillarAll !== undefined) {
      // every pillar and every third party again
      setIslands([])
      if (hiddenVendors.length) setHiddenVendors([])
      else draw()
    } else if (id && last) setIslands(pillarSelection(last, id, box.checked))
    else if (vendor !== undefined) setHiddenVendors(toggleVendor(hiddenVendors, vendor, box.checked))
  })

  ;(window as unknown as { dash: unknown }).dash = {
    seen,
    muteFeed: (muted: boolean, silentAfterMs?: number) => connection.mute(muted, silentAfterMs),
    feed: (raw: unknown) => onSnapshot(raw),
    /** The time travel controller, for tests. */
    history,
    /** For tests: let the page wait for its sources again, as it does when it has just opened. */
    resetLoading: () => loadingGate.reset(),
    /** For tests: stop (or resume) showing the server's snapshots; `feed` still works. */
    hold: (on: boolean) => { held = on },
    freshnessOpen: () => !freshPop.hidden,
    /** For tests: make the last snapshot look this many seconds older. */
    ageFeed: (seconds: number) => { if (arrivedAt !== null) arrivedAt -= seconds * 1000; drawMarker() },
    model: () => model,
    ui,
    tenantView: () => tenantView,
    islands: () => islands,
    hiddenVendors: () => hiddenVendors,
    /** For tests: what the wall is doing (null when wall mode is off), and a way to move its clock. */
    wall: () => (wall ? { ...wall.status(), controls: wallControls?.state() ?? null, focus: wallFocus, open: [...ui.openPillars] } : null),
    wallStep: (seconds: number) => { skew += seconds; wall?.tick(wallNow()) },
    ...(plug?.expose() ?? {}),
    threeLoaded: () => !!document.querySelector('script[src*="three"]') || 'THREE' in window,
  }
}
