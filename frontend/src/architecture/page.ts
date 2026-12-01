// The architecture view's page: the totals along the top, the diagram, its zoom buttons, the options and the bar that names the picked box. The menu above (view,
// environment, tenants, pillars, theme, feed) is the dashboard's own, so both views filter and look the same; dashboard.ts hands each snapshot to this page.

import './architecture.css'
import { entryButtonHtml, entryStates, type EntryState } from '../executive/entry'
import type { Inspector } from '../inspector'
import type { Store } from '../lighting'
import type { Snapshot } from '../types'
import type { TenantView } from '../tenants'
import { summaryHtml } from '../dashboard/render'
import { groupWords } from '../groupLabel'
import { dashLegendHtml, type DashLegendLine } from '../dashboard/legend'
import type { Dashboard } from '../dashboard/model'
import { Diagram, DEFAULT_OPTIONS, type DiagramOptions } from './diagram'
import { layoutBoxes, type Layout } from './layout'
import { buildArchitecture, buildPillarArchitecture, buildSystemArchitecture, type ArchBox, type Architecture } from './model'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export const OPTIONS_KEY = 'oc.archOptions'

const LEGEND: readonly DashLegendLine[] = [
  { id: 'ok', level: 'ok', title: 'Green', text: 'Everything monitored inside is healthy' },
  { id: 'warn', level: 'warn', title: 'Amber', text: 'Something inside is degraded, or has dead letters waiting' },
  { id: 'bad', level: 'bad', title: 'Red', text: 'Something inside is down' },
  { id: 'none', level: 'none', title: 'Grey', text: 'Nothing inside is monitored, or no fresh data. Never read as healthy' },
  { id: 'traffic', level: null, title: '⇄ ↑ out ↓ in', text: 'Requests a second a pillar sends to other pillars and takes in from them' },
  { id: 'messages', level: null, title: '✉ ↑ out ↓ in', text: 'Messages a second a pillar sends to other pillars and receives. A dash means nobody measures it' },
  { id: 'dlq', level: null, title: 'DLQ', text: 'Dead letters waiting in the pillar or system' },
  { id: 'open', level: null, title: 'Frame · ↗', text: 'Double-tap a pillar or service (or tap it, then Open) to look inside: its boxes stand in a frame and everything else stays outside as closed boxes marked ↗. Back, the crumb or Esc go up one step' },
  { id: 'frames', level: null, title: 'Dashed frames', text: 'Third-party vendors, and the shared systems every pillar uses. A dashed box is an internal service outside the platform' },
]

export const OPTION_NAMES: { key: keyof DiagramOptions; label: string; choices: [string, string][] }[] = [
  { key: 'box', label: 'Box style', choices: [['A', 'A Tint'], ['B', 'B Solid'], ['C', 'C Outline']] },
  { key: 'line', label: 'Lines', choices: [['curve', 'Curved'], ['elbow', 'Square']] },
  { key: 'stripe', label: 'Pillar colour', choices: [['1', 'Top stripe'], ['0', 'Off']] },
  { key: 'quiet', label: 'Line visibility', choices: [['0', 'Always'], ['1', 'Quiet until hover']] },
  { key: 'width', label: 'Line width = traffic', choices: [['1', 'On'], ['0', 'Off']] },
]

/** The options as the page keeps them in the browser; anything unreadable is the default. */
export function loadOptions(store: Store | null): DiagramOptions {
  try {
    const raw = JSON.parse(store?.getItem(OPTIONS_KEY) ?? 'null') as Partial<DiagramOptions> | null
    if (!raw) return DEFAULT_OPTIONS
    return {
      box: raw.box === 'B' || raw.box === 'C' ? raw.box : 'A',
      line: raw.line === 'curve' ? 'curve' : 'elbow',
      stripe: raw.stripe !== false,
      quiet: raw.quiet === true,
      width: raw.width === true,
    }
  } catch {
    return DEFAULT_OPTIONS
  }
}

export function pickHtml(b: ArchBox, summary?: EntryState): string {
  const parts = [b.sub, b.reason, b.figure].filter(Boolean).map((x) => esc(x!))
  const links = b.links.filter((l) => /^https?:\/\//i.test(l.url)).map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.name)}</a>`).join(' · ')
  const open = b.kind === 'pillar' || (b.kind === 'service' && !b.nodeId) ? `<button class="open" id="arch-pick-open">Open ›</button>` : ''
  // a pillar's box also opens the executive summary, beside Open
  const brief = b.kind === 'pillar' ? entryButtonHtml(b.id, summary, 'open') : ''
  return `<div><b>${esc(b.name)}</b><small>${parts.join(' · ')}</small>${links ? `<small class="links">${links}</small>` : ''}</div>${brief}${open}<button class="x" id="arch-pick-x" aria-label="Clear">×</button>`
}

/** What dashboard.ts needs to host the view. */
export interface PagePlug {
  legend: string
  start(inspector: Inspector, store: Store | null): void
  draw(s: Snapshot, d: Dashboard, view: TenantView): void
  /** What the page adds to `window.dash` for tests. */
  expose(): Record<string, unknown>
}

export function architecturePlug(): PagePlug {
  let diagram: Diagram
  let inspector: Inspector
  let store: Store | null = null
  let entry: Map<string, EntryState> = new Map()
  let options: DiagramOptions = DEFAULT_OPTIONS
  let layout: Layout | null = null
  let arch: Architecture | null = null
  let structure = ''
  /** The pillar opened (?open=), or null for all of them; each picture keeps its own layout, so going back puts every box where it was. */
  let openId: string | null = new URLSearchParams(window.location.search).get('open') || null
  const layouts = new Map<string, Layout>()
  let shown: string | undefined
  let inputs: { s: Snapshot; d: Dashboard; view: TenantView } | null = null

  const setOpen = (id: string | null): void => {
    openId = id
    const q = new URLSearchParams(window.location.search)
    if (id) q.set('open', id)
    else q.delete('open')
    const text = q.toString().replace(/%2C/g, ',')
    window.history.replaceState(null, '', `${window.location.pathname}${text ? `?${text}` : ''}${window.location.hash}`)
    if (inputs) render(inputs.s, inputs.d, inputs.view)
  }

  const showOptions = (): void => {
    for (const o of OPTION_NAMES) {
      const now = String(options[o.key] === true ? '1' : options[o.key] === false ? '0' : options[o.key])
      document.querySelectorAll<HTMLButtonElement>(`#arch-o-${o.key} button`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === now)))
    }
  }

  /** Zooms in on the box, then shows the inside of the pillar. */
  const dive = (id: string): void => {
    const box = arch?.boxes.find((b) => b.id === id)
    if (!box || !(box.kind === 'pillar' || (box.kind === 'service' && !box.nodeId))) return
    const target = box.kind === 'pillar' ? box.id : `${arch!.open!.id}/${box.id.slice('svc:'.length)}`
    diagram.focus(id)
    window.setTimeout(() => setOpen(target), 320)
  }

  /** One step up: from the systems of a service group to its pillar, from a pillar to all of them. */
  const up = (): void => setOpen(openId?.includes('/') ? openId.slice(0, openId.indexOf('/')) : null)

  const render = (s: Snapshot, d: Dashboard, view: TenantView): void => {
    const slash = openId ? openId.indexOf('/') : -1
    let next = !openId ? null : slash > 0 ? buildSystemArchitecture(s, view, openId.slice(0, slash), openId.slice(slash + 1), d) : buildPillarArchitecture(s, view, openId, d)
    if (openId && !next) { // the pillar or service is hidden or gone: one step up, the pillar if it is still there, else all of them
      if (slash > 0 && buildPillarArchitecture(s, view, openId.slice(0, slash), d)) up()
      else setOpen(null)
      return
    }
    next ??= buildArchitecture(s, view, d)
    arch = next
    const mode = next.openService?.id ?? next.open?.id ?? ''
    if (shown !== mode) { diagram.reset(); shown = mode; structure = ''; layout = layouts.get(mode) ?? null }
    $('arch-sum').innerHTML = summaryHtml(next.dashboard).replace(/id="kpi-/g, 'id="arch-kpi-')
    const crumb = $('arch-crumb')
    crumb.hidden = !next.open
    if (next.open) {
      const all = `<button id="arch-back" title="Back to all (Esc)">‹ All ${esc(groupWords(next.dashboard.groupLabel).many.toLowerCase())}</button><span aria-hidden="true">›</span>`
      crumb.innerHTML = next.openService
        ? `${all}<button id="arch-back-pillar" title="Back to ${esc(next.open.name)} (Esc)">${esc(next.open.name)}</button><span aria-hidden="true">›</span><b>${esc(next.openService.name)}</b>`
        : `${all}<b>${esc(next.open.name)}</b>`
    }
    const slim = next.boxes.map((b) => ({ id: b.id, kind: b.kind, inside: (b.kind === 'service' && !b.closed) || b.kind === 'system' }))
    const key = JSON.stringify([mode, slim.map((b) => b.id).sort(), next.edges.map((e) => `${e.from}>${e.to}`)])
    if (key !== structure) { structure = key; layout = layoutBoxes(slim, next.edges, layout); layouts.set(mode, layout) }
    $('arch-empty').hidden = next.boxes.length > 0
    diagram.update(next, layout!)
  }

  return {
    legend: dashLegendHtml(LEGEND),
    start(insp, st) {
      inspector = insp
      store = st
      options = loadOptions(store)
      $('arch-root').hidden = false
      const pick = $('arch-pick')
      diagram = new Diagram($('arch-svg') as unknown as SVGSVGElement, {
        select: (b) => {
          pick.classList.toggle('on', !!b)
          if (b) pick.innerHTML = pickHtml(b, entry.get(b.id))
        },
        open: (b) => { if (b.nodeId) inspector.open(b.nodeId) },
        dive: (b) => dive(b.id),
      })
      diagram.setOptions(options)
      pick.addEventListener('click', (e) => {
        const t = e.target as HTMLElement
        if (t.closest('#arch-pick-x')) diagram.pick(null)
        else if (t.closest('#arch-pick-open') && diagram.selection) dive(diagram.selection)
      })
      $('arch-crumb').addEventListener('click', (e) => {
        const t = e.target as HTMLElement
        if (t.closest('#arch-back-pillar')) up()
        else if (t.closest('#arch-back')) setOpen(null)
      })
      $('arch-zoom-in').addEventListener('click', () => diagram.zoom(1.4, undefined, undefined, true))
      $('arch-zoom-out').addEventListener('click', () => diagram.zoom(1 / 1.4, undefined, undefined, true))
      $('arch-fit').addEventListener('click', () => diagram.home())

      const look = $('arch-look')
      look.querySelector('.body')!.insertAdjacentHTML('beforeend', OPTION_NAMES.map((o) => `<div class="row"><span>${o.label}</span><div class="seg" id="arch-o-${o.key}">${o.choices.map(([v, l]) => `<button data-v="${v}" aria-pressed="false">${l}</button>`).join('')}</div></div>`).join(''))
      showOptions()
      for (const o of OPTION_NAMES) {
        $(`arch-o-${o.key}`).addEventListener('click', (e) => {
          const v = (e.target as HTMLElement).closest<HTMLElement>('button')?.dataset.v
          if (v === undefined) return
          options = { ...options, [o.key]: o.key === 'stripe' || o.key === 'quiet' || o.key === 'width' ? v === '1' : v } as DiagramOptions
          try { store?.setItem(OPTIONS_KEY, JSON.stringify(options)) } catch { /* storage blocked */ }
          showOptions()
          diagram.setOptions(options)
        })
      }
      const toggle = (min: boolean): void => { look.classList.toggle('min', min); $('arch-look-toggle').setAttribute('aria-expanded', String(!min)) }
      $('arch-look-toggle').addEventListener('click', () => toggle(!look.classList.contains('min')))
      $('arch-look-x').addEventListener('click', () => toggle(true))
      document.addEventListener('pointerdown', (e) => { if (!(e.target as HTMLElement).closest('#arch-look')) toggle(true) })
      window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || document.querySelector('#inspector:not([hidden])')) return
        if (diagram.selection) diagram.pick(null)
        else if (openId) up()
      })
    },
    draw(s, d, view) {
      entry = entryStates(s)
      const sel = diagram?.selection
      const own = sel ? document.querySelector<HTMLElement>('#arch-pick [data-summary]') : null
      if (sel && own) own.outerHTML = entryButtonHtml(sel, entry.get(sel), 'open') // the colour of the button follows the numbers while the bar is up
      inputs = { s, d, view }
      render(s, d, view)
    },
    expose() {
      return {
        architecture: () => arch,
        layout: () => layout,
        diagram: () => diagram.state(),
        pick: (id: string | null) => diagram.pick(id),
        zoom: (f: number) => diagram.zoom(f),
        options: () => options,
        /** For tests: open a pillar (null: all of them) without the dive. */
        open: (id: string | null) => setOpen(id),
        opened: () => openId,
      }
    },
  }
}

