import { ApiExplorer, knownApiList, warmApiList } from './apiExplorer/explorer'
import { apisOfSystem } from './apiExplorer/model'
import { groupWords } from './groupLabel'
import type { GroupSnapshot, NodeSnapshot, ScopeResource, Snapshot, SystemDetail, SystemLogs, VendorSnapshot } from './types'
import { escapeHtml } from './picker'
import { scopeParams, type Scope } from './scope'
import { partLabel, partLines, tenantListOrder, tenantFigures, yardSummary, type TenantView } from './tenants'
import { callLines, methodLines } from './routesModel'
import { regionFigures, regionOptions, validChoice, WORST, type RegionChoice } from './regions'
import { cloudHealthRows, dismissEvent, eventOfNode } from './healthEvents'
import { brokerNames } from './hubSystems'
import { viewedText } from './history/model'
import { ago, clockTime, configOrder, logsFollow, messagesPerSecond, messageRate, queueRows, groupDetail, incidentSummary, jobRows, layerWord, linkSections, logLinkLabel, logSectionEmpty, logSectionTitle, logTabLabel, pickLogSection, originLabel, type LinkItem, type QueueTypes, overviewLinks, overviewRows, reasons, repeatLabel, resourceLinks, scopeView, tagsView, type TagRow, SEVERITY_WORD, sectionLinks, stateTone, vendorWhere } from './inspectorModel'

export type InspectorTab = 'overview' | 'links' | 'logs' | 'config' | 'tags'
const TABS: { id: InspectorTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'links', label: 'Links' },
  { id: 'logs', label: 'Logs' },
  { id: 'config', label: 'Config' },
  { id: 'tags', label: 'Tags' },
]

/** What the drawer needs from the page. */
export interface InspectorHost {
  /** The town and environment the page asked for (null for the defaults). */
  scope: Scope
  /** Whether the system is drawn: a link to one the island filter hides cannot be followed. */
  onScreen(id: string): boolean
  /** Go to a linked system. */
  go(id: string): void
  view(): TenantView
  /** Which region of a service in several the building shows, and a way to change it. */
  regionChoice(id: string): RegionChoice
  setRegion(id: string, choice: RegionChoice): void
  /** The drawer was closed or its system left the town. */
  closed(): void
  /** The time the page looks at while it shows the past (milliseconds), or null while it is live: the Logs tab reads the logs around it. */
  viewedAt?(): number | null
}

/**
 * The drawer on the right: one system, with its numbers (Overview), who it talks to (Links), what it says (Logs) and what it is set to (Config, with
 * where each value comes from). The numbers follow the snapshots; the links and the settings are fetched once when it opens; the Logs tab is fetched once
 * each time it is opened, and again only when Refresh is pressed: it asks the telemetry store a question each time, so it is never polled.
 */
export class Inspector {
  private readonly el = document.getElementById('inspector') as HTMLElement
  private id: string | null = null
  private tab: InspectorTab = 'overview'
  private snap: Snapshot | null = null
  private detail: SystemDetail | null = null
  private detailState: 'loading' | 'ready' | 'missing' = 'loading'
  private logs: SystemLogs | null = null
  private logsState: 'loading' | 'ready' | 'failed' = 'loading'
  private logsError = ''
  /** The viewed time the logs on screen were read for (null: for now), and when the read started. */
  private logsAt: number | null = null
  private logsStarted = 0
  private followTimer = 0
  private logSection = ''
  /** The queues whose full list of kinds of message is open, by name; kept while the drawer redraws with new numbers. */
  private readonly typesOpen = new Set<string>()
  private key = ''
  private seq = 0
  private logSeq = 0

  constructor(private readonly host: InspectorHost) {
    this.el.addEventListener('click', (e) => this.click(e.target as HTMLElement))
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.id) this.close() })
  }

  get openId(): string | null {
    return this.id
  }

  get activeTab(): InspectorTab {
    return this.tab
  }

  /** Opens the drawer on a system (on Overview), or keeps it where it is when that system is already shown. */
  open(id: string, tab: InspectorTab = 'overview'): void {
    if (this.id !== id) {
      this.id = id
      this.detail = null
      this.detailState = 'loading'
      this.logs = null
      this.logsState = 'loading'
      this.logSection = ''
      void this.loadDetail(id)
      this.warmApis(id)
    }
    this.setTab(tab)
  }

  close(): void {
    if (!this.id) return
    this.id = null
    window.clearTimeout(this.followTimer)
    this.followTimer = 0
    this.logSeq++
    this.seq++
    this.el.hidden = true
    this.key = ''
    this.host.closed()
  }

  /** The newest snapshot: the numbers on Overview follow it. A system that left the town closes the drawer. */
  update(s: Snapshot): void {
    this.snap = s
    if (!this.id) return
    if (!this.find(this.id)) { this.close(); return }
    this.render()
    this.followLogs()
  }

  /** While the page looks at the past, the Logs tab shows the logs around the viewed time: it reads again when the time has moved (see logsFollow). */
  private followLogs(): void {
    if (this.tab !== 'logs' || !this.id) return
    const d = logsFollow(this.logsAt, this.host.viewedAt?.() ?? null, performance.now() - this.logsStarted)
    if (!d.due) return
    if (d.wait > 0) {
      if (this.followTimer === 0) this.followTimer = window.setTimeout(() => { this.followTimer = 0; this.followLogs() }, d.wait)
      return
    }
    void this.loadLogs()
  }

  private setTab(tab: InspectorTab): void {
    this.tab = tab
    const body = this.el.querySelector('.body')
    if (body) body.scrollTop = 0
    // opening the tab asks the store once, whether or not the tab was open before
    if (tab === 'logs' && this.id) void this.loadLogs()
    this.render()
  }

  private get query(): string {
    return scopeParams(this.host.scope)
  }

  private async loadDetail(id: string): Promise<void> {
    const seq = ++this.seq
    try {
      const r = await fetch(`/api/systems/${encodeURIComponent(id)}${this.query ? `?${this.query}` : ''}`)
      if (seq !== this.seq || this.id !== id) return
      if (!r.ok) { this.detailState = 'missing'; this.render(); return }
      this.detail = (await r.json()) as SystemDetail
      this.detailState = 'ready'
    } catch {
      if (seq !== this.seq || this.id !== id) return
      this.detailState = 'missing'
    }
    this.render()
  }

  private async loadLogs(): Promise<void> {
    const id = this.id
    if (!id) return
    const seq = ++this.logSeq
    const at = this.host.viewedAt?.() ?? null
    this.logsAt = at
    this.logsStarted = performance.now()
    this.logsState = 'loading'
    this.logsError = ''
    this.render()
    try {
      const params = [this.query, at === null ? '' : `at=${encodeURIComponent(new Date(at).toISOString())}`].filter(Boolean).join('&')
      const r = await fetch(`/api/systems/${encodeURIComponent(id)}/logs${params ? `?${params}` : ''}`)
      if (seq !== this.logSeq || this.id !== id) return
      if (!r.ok) {
        this.logsError = ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? ''
        this.logsState = 'failed'
        this.render()
        return
      }
      this.logs = (await r.json()) as SystemLogs
      this.logsState = 'ready'
    } catch {
      if (seq !== this.logSeq || this.id !== id) return
      this.logsState = 'failed'
    }
    this.render()
  }

  private find(id: string): { node: NodeSnapshot; group: GroupSnapshot | null; vendor?: VendorSnapshot } | null {
    const s = this.snap
    if (!s) return null
    for (const g of s.groups) {
      const node = g.nodes.find((n) => n.id === id)
      if (node) return { node, group: g }
    }
    const v = s.vendors.find((x) => x.node.id === id)
    return v ? { node: v.node, group: null, vendor: v } : null
  }

  private click(t: HTMLElement): void {
    if (t.closest('#inspector-close')) { this.close(); return }
    const tab = t.closest<HTMLElement>('[data-tab]')
    if (tab) { this.setTab(tab.dataset.tab as InspectorTab); return }
    if (t.closest('[data-api-explorer]')) { this.openExplorer(); return }
    if (t.closest('[data-refresh-logs]')) { void this.loadLogs(); return }
    const logTab = t.closest<HTMLElement>('[data-log-tab]')
    if (logTab) { this.logSection = logTab.dataset.logTab!; this.render(); return }
    const dismiss = t.closest<HTMLElement>('[data-cloud-health-dismiss]')
    if (dismiss) { void dismissEvent(dismiss.dataset.cloudHealthDismiss!); return }
    const more = t.closest<HTMLElement>('[data-types-toggle]')
    if (more) { const q = more.dataset.typesToggle!; if (!this.typesOpen.delete(q)) this.typesOpen.add(q); this.render(); return }
    const region = t.closest<HTMLElement>('[data-region]')
    if (region && this.id) { this.host.setRegion(this.id, region.dataset.region as RegionChoice); this.render(); return }
    const link = t.closest<HTMLElement>('[data-go]')
    if (link && !link.classList.contains('off')) this.host.go(link.dataset.go!)
  }

  private render(): void {
    const id = this.id
    const found = id ? this.find(id) : null
    if (!id || !found) return
    const { node: n, group, vendor } = found
    const body = { overview: () => this.overview(n, group), links: () => this.links(), logs: () => this.logLines(), config: () => this.config(), tags: () => this.tagsTab() }[this.tab]()
    const html = `
      <div class="head">
        <div><b>${escapeHtml(n.name)}</b> <span class="${stateTone(n.state)}">· ${n.state}</span>
          <div class="where">${escapeHtml(n.kind)} · ${escapeHtml(group?.displayName ?? vendorWhere(vendor))}${this.detail?.service ? ` · service ${escapeHtml(this.detail.service)}` : ''}</div>
          ${n.engine ? `<div class="engine" title="Database engine and type, from the town's databaseEngines"><b>${escapeHtml(n.engine.name)}</b><span>${escapeHtml(n.engine.typeName)}</span></div>` : ''}</div>
        <button id="inspector-close" title="Close (Esc)">✕</button>
      </div>
      <div class="tabs" role="tablist">${this.tabs().map((t) => `<button role="tab" data-tab="${t.id}" class="${t.id === this.tab ? 'on' : ''}">${t.label}</button>`).join('')}</div>
      <div class="body">${body}</div>`
    // the same words are not drawn again: a redraw would throw away the scroll position every half second
    const key = `${id}|${this.tab}|${html}`
    this.el.dataset.id = id
    this.el.dataset.view = this.tab
    this.el.hidden = false
    if (key === this.key) return
    this.key = key
    const scroll = this.el.querySelector('.body')?.scrollTop ?? 0
    this.el.innerHTML = html
    const fresh = this.el.querySelector('.body')
    if (fresh) fresh.scrollTop = scroll
  }

  private overview(n: NodeSnapshot, group: GroupSnapshot | null): string {
    const why = reasons(n, this.snap?.cloud)
    const tenants = this.tenantBlock(n)
    const incidents = group?.incidents ?? []
    return `
      ${why.length === 0 ? '<p class="fine">Nothing to flag: every number is inside its lines.</p>' : `<ul class="why">${why.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>`}
      <div class="rows">${overviewRows(n, (id) => this.find(id)?.node.name ?? id, this.snap?.cloud, this.snap ? messagesPerSecond(this.snap.groups.flatMap((g) => g.nodes)) : null, brokerNames(this.snap?.groups.find((g) => g.isHub)?.nodes ?? []).length).map((r) => `<div class="row"><span>${r.label}</span><span class="${r.tone}">${escapeHtml(r.value)}</span></div>`).join('')}</div>
      ${this.cloudHealth(n)}
      ${this.jobs(n, group)}
      ${this.queues(n)}
      ${this.regions(n)}
      ${this.calls(n)}
      ${tenants}
      ${this.openIn(n)}
      ${this.apiButton(n)}
      ${incidents.length === 0 ? '' : `<h4>Incidents on this island <small>${escapeHtml(incidentSummary(incidents))}</small></h4>
        ${incidents.map((i) => `<div class="row"><span>${escapeHtml(i.title)}</span><span class="warn">sev ${i.severity}${SEVERITY_WORD[i.severity] ? ` · ${SEVERITY_WORD[i.severity]}` : ''} · since ${escapeHtml(clockTime(i.startedAt))}</span></div>`).join('')}`}`
  }

  /** The cloud's open health report for this building's resource. Nothing when the cloud reports nothing. */
  private cloudHealth(n: NodeSnapshot): string {
    const e = eventOfNode(this.snap?.healthEvents, n.id)
    if (!e) return ''
    return `<h4>${escapeHtml(this.snap?.cloud ?? 'Cloud')} resource health</h4><div class="cloud-health" data-cloud-health="${escapeHtml(e.state)}">${cloudHealthRows(e).map((r) => `<div class="row"><span>${r.label}</span><span class="${r.tone}">${escapeHtml(r.value)}</span></div>`).join('')}
      <button class="cloud-health-dismiss" data-cloud-health-dismiss="${escapeHtml(e.id)}" title="Hide this report until the server restarts">Dismiss</button></div>`
  }

  /** The queues a consumer reads: each with what waits and what is dead-lettered, and a link to its dead letters when the environment names a support tool. Nothing for a system that reads none. */
  private queues(n: NodeSnapshot): string {
    const rows = queueRows(n)
    if (rows.length === 0) return ''
    const total = messagesPerSecond([n])
    const head = total == null ? 'Queues' : `Queues <small title="Each queue this system reads counts, so a message that crosses two queues is counted twice, once in each.">${escapeHtml(messageRate(total))} msg/s in total</small>`
    return `<h4>${head}</h4><div class="queues">${rows.map((r) => `<div class="row queue" data-queue="${escapeHtml(r.name)}"><span>${escapeHtml(r.name)}</span><span class="${r.tone}">${escapeHtml(r.text)}${r.link ? ` · ${this.anchor(r.link.name, r.link.url)}` : ''}${r.regions.map((g) => ` · <span class="qreg">${escapeHtml(g.region)}</span> ${g.count} dead${g.link ? ` ${this.anchor(g.link.name, g.link.url)}` : ''}`).join('')}${r.pages.map((l) => ` · ${this.anchor(l.label ? `${l.name} ${l.label}` : l.name, l.url)}`).join('')}</span></div>${this.types(r)}`).join('')}</div>`
  }

  /** The kinds of message one queue handled: the busiest few, then a line that opens the full list (and closes it again). Nothing when the environment does not measure them. */
  private types(r: { name: string; types: QueueTypes | null }): string {
    const t = r.types
    if (!t) return ''
    const open = this.typesOpen.has(r.name)
    const rows = (open ? t.all : t.top).map((x) => `<div class="row type" data-type="${escapeHtml(x.name)}"><span>${escapeHtml(x.name)}</span><span>${escapeHtml(x.text)}</span></div>`).join('')
    const toggle = t.more
      ? `<button class="types-toggle" data-types-toggle="${escapeHtml(r.name)}" aria-expanded="${open}">${open ? 'Show fewer kinds' : `${t.more.count} more kinds, ${escapeHtml(t.more.text)}`}</button>`
      : ''
    const cut = open && t.more && t.more.cut > 0 ? `<div class="fine">${t.more.cut} of the quietest kinds are not listed.</div>` : ''
    return `<div class="types" data-types-for="${escapeHtml(r.name)}"><div class="row types-total"><span>Kinds of message</span><span>${escapeHtml(t.total)}</span></div>${rows}${cut}${toggle}</div>`
  }

  /** An API's busiest calls (method, route, requests a second, failed share) and how its requests divide by method. Nothing when the environment does not measure them. */
  private calls(n: NodeSnapshot): string {
    const calls = callLines(n)
    if (calls.length === 0) return ''
    const methods = methodLines(n)
    return `<h4>Top calls <small>over the last window</small></h4>
      <div class="calls">${calls.map((c) => `<div class="row call" data-call="${escapeHtml(`${c.method} ${c.route}`)}"><span><b class="method m-${escapeHtml(c.method.toLowerCase())}">${escapeHtml(c.method)}</b> ${escapeHtml(c.route)}</span><span class="${c.tone}">${escapeHtml(c.rate)}${c.errors ? ` · ${escapeHtml(c.errors)}` : ''}</span></div>`).join('')}</div>
      ${methods.length === 0 ? '' : `<h4>Methods</h4>
      <div class="methods">${methods.map((m) => `<div class="row method-row" data-method="${escapeHtml(m.method)}"><span><b class="method m-${escapeHtml(m.method.toLowerCase())}">${escapeHtml(m.method)}</b></span><span>${escapeHtml(m.share)} · ${escapeHtml(m.rate)}</span></div><div class="method-bar"><i style="width:${m.percent}%"></i></div>`).join('')}</div>`}`
  }

  /** A function building's scheduled jobs, one row for each job in each region. Nothing for a building without jobs. */
  private jobs(n: NodeSnapshot, group: GroupSnapshot | null): string {
    const rows = jobRows(n, Date.now(), group?.messaging.schedules ?? [])
    if (rows.length === 0) return ''
    return `<h4>Jobs</h4><div class="jobs">${rows.map((r) => `<div class="row job" data-job="${escapeHtml(r.label)}"><span>${escapeHtml(r.label)}</span><span class="${r.tone}">${escapeHtml(r.value)}</span></div>`).join('')}</div>`
  }

  /**
   * A service in two or more regions: the switch for what its building shows (the worst region by default, all of them, or one) and every region side by
   * side, whatever the switch says. Nothing for a service in one region.
   */
  private regions(n: NodeSnapshot): string {
    const options = regionOptions(n)
    if (options.length === 0) return ''
    const chosen = validChoice(n, this.host.regionChoice(n.id))
    const rows = (n.regions ?? []).map((r) => `<div class="row region${r.skewed ? ' skewed' : ''}" data-region-row="${escapeHtml(r.region)}"><span>${r.skewed ? '⚠ ' : ''}${escapeHtml(r.label)}</span><span class="${r.skewed ? 'warn' : ''}">${escapeHtml(regionFigures(r))}</span></div>`).join('')
    const skewed = (n.regions ?? []).find((r) => r.skewed)
    const note = skewed ? `<p class="note region-skew">${escapeHtml(skewed.label)} takes more of the requests than the environment allows while another region is running. Check the routing, or whether the other region is down.</p>` : ''
    return `<h4>Regions <small>the building shows ${chosen === WORST ? 'the worst region' : escapeHtml(options.find((o) => o.id === chosen)?.label ?? '')}</small></h4>
      <div class="levels regions" role="group" aria-label="Region shown on the building">${options.map((o) => `<button data-region="${escapeHtml(o.id)}" class="${o.id === chosen ? 'on' : ''}">${escapeHtml(o.label)}</button>`).join('')}</div>
      ${rows}${note}`
  }

  /** Links that open the system's resources in a portal or console, from the environment's link rules. Nothing without them. */
  private openIn(n: NodeSnapshot): string {
    const v = overviewLinks(this.detail?.scope, this.tenantsShown(n).map((u) => u.name))
    if (!v || v.items.length === 0) return ''
    const rows = v.items.map((i) => `<div class="row open-in" data-resource="${escapeHtml(i.resource)}"><span>${escapeHtml(i.resource)}${i.tenant ? ` <small>${escapeHtml(i.tenant)}</small>` : ''}</span><span>${this.anchor(i.link.name, i.link.url)}</span></div>`).join('')
    const more = v.more === 0 ? '' : `<p class="note">${v.more} more on the Config tab.</p>`
    return `<h4>Open in</h4>${rows}${more}`
  }

  /** The list of APIs is read (once for a while) only for a system that can have one: an API or a gateway. The button appears when the read has finished. */
  private warmApis(id: string): void {
    const kind = this.find(id)?.node.kind
    if (kind !== 'Api' && kind !== 'Gateway') return
    void warmApiList(this.query).then(() => { if (this.id === id) this.render() })
  }

  /** "API explorer", for a gateway (when the environment has one set up) and for a service with an API the gateways serve. */
  private apiButton(n: NodeSnapshot): string {
    const list = knownApiList()
    if (!list?.configured) return ''
    const own = apisOfSystem(list.apis, n.id).length
    if (n.kind !== 'Gateway' && own === 0) return ''
    const label = n.kind === 'Gateway' ? `${list.apis.length} API${list.apis.length === 1 ? '' : 's'}` : `${own} API${own === 1 ? '' : 's'}`
    return `<h4>APIs</h4><div class="row"><span>${label}</span><button class="ae-open" data-api-explorer title="Browse the operations and policies of the gateways' APIs">API explorer</button></div>`
  }

  private openExplorer(): void {
    const id = this.id
    const snap = this.snap
    if (!id || !snap) return
    const words = groupWords(snap.groupLabel)
    void new ApiExplorer({
      query: this.query,
      system: this.find(id)?.node.kind === 'Gateway' ? null : id,
      groupName: (g) => snap.groups.find((x) => x.id === g)?.displayName ?? g,
      systemName: (s) => this.find(s)?.node.name ?? s,
      groupWord: words.lower,
      vendorsLabel: 'Third parties',
      go: (s) => this.host.go(s),
    }).open()
  }

  private anchor(name: string, url: string, title?: string): string {
    return `<a class="out" href="${escapeHtml(url)}"${title ? ` title="${escapeHtml(title)}"` : ''} target="_blank" rel="noopener noreferrer">${escapeHtml(name)} ↗</a>`
  }

  /** The tenants the Overview has a row for: the worst few, without the test ones when the view hides them. */
  private tenantsShown(n: NodeSnapshot) {
    if (!n.tenants) return []
    const view = this.host.view()
    return tenantListOrder(n.tenants.filter((u) => !(view.hideTest && u.kind === 'Test'))).slice(0, 8)
  }

  private tenantBlock(n: NodeSnapshot): string {
    if (!n.tenants) return this.partsBlock(n)
    const sum = yardSummary(n.tenants, this.host.view(), n.throttleAmber)
    const onRows = overviewLinks(this.detail?.scope, this.tenantsShown(n).map((u) => u.name))?.onRows
    return `<h4>Tenants <small>${escapeHtml(sum.text)}${sum.note ? ` · ${escapeHtml(sum.note)}` : ''}</small></h4>` +
      this.tenantsShown(n).map((u) => {
        const links = onRows?.get(u.name.toLowerCase()) ?? []
        const own = links.length === 0 ? '' : `<span class="rlinks tenant-link">${links.map((l) => this.anchor(l.name, l.url)).join(' ')}</span>`
        const row = `<div class="row"><span>${escapeHtml(u.name)}${u.kind === 'Test' ? ' (test)' : u.kind === 'Unknown' ? ' (unknown)' : ''}${own}</span><span class="${u.state === 'Down' ? 'bad' : u.state === 'Degraded' ? 'warn' : ''}">${tenantFigures(u)}</span></div>`
        // a database split into parts says which part is in trouble, so a throttling container does not look like the whole database
        const parts = partLines(u, partLabel(n))
        if (!parts) return row
        const lines = parts.lines.map((p) => `<div class="row part"><span>${escapeHtml(p.name)}${p.kind === 'Dedicated' ? ` (${escapeHtml(partLabel(n))})` : ''}</span><span class="${p.tone}">${p.figures}</span></div>`).join('')
        return row + lines + (parts.note ? `<div class="row part"><span>${escapeHtml(parts.note)}</span><span></span></div>` : '')
      }).join('')
  }

  /** A database with no tenants that is split into parts: the parts in trouble, and how many are fine, under a heading naming what the engine calls a piece. Nothing when all are fine. */
  private partsBlock(n: NodeSnapshot): string {
    const label = partLabel(n)
    const parts = partLines(n, label)
    if (!parts) return ''
    const lines = parts.lines.map((p) => `<div class="row part"><span>${escapeHtml(p.name)}${p.kind === 'Dedicated' ? ` (${escapeHtml(label)})` : ''}</span><span class="${p.tone}">${p.figures}</span></div>`).join('')
    return `<h4>${escapeHtml(`${label.charAt(0).toUpperCase()}${label.slice(1)}s`)}</h4>${lines}${parts.note ? `<div class="row part"><span>${escapeHtml(parts.note)}</span><span></span></div>` : ''}`
  }

  private links(): string {
    if (this.detailState === 'loading') return '<p class="none">Loading…</p>'
    if (!this.detail) return '<p class="none">No link details for this one: it is not in the registry files.</p>'
    const sections = linkSections(this.detail)
    if (sections.length === 0) return '<p class="none">No links: nothing calls this system and it calls nothing.</p>'
    return sections.map((s) => `<h4>${escapeHtml(s.title)}</h4>${s.items.map((i) => {
      if (i.id === null) return `<div class="link plain"><b>${escapeHtml(i.name)}</b><span>${escapeHtml(i.where)}</span></div>`
      const on = this.host.onScreen(i.id)
      return `<div class="link ${on ? '' : 'off'}" data-go="${escapeHtml(i.id)}" ${on ? '' : 'title="Not on screen: the island filter hides it"'}><b>${escapeHtml(i.name)}</b><span>${this.originTag(i.origin)}${escapeHtml(i.where)}${on ? '' : ' · not on screen'}</span></div>`
    }).join('')}`).join('')
  }

  private originTag(origin: LinkItem['origin']): string {
    if (!origin) return ''
    const { text, title } = originLabel(origin)
    return `<i class="origin ${origin.found ? 'found' : 'declared'}" title="${escapeHtml(title)}">${escapeHtml(text)}</i> `
  }

  private logLines(): string {
    const refresh = `<div class="levels"><button data-refresh-logs>Refresh</button></div>`
    if (this.logsState === 'loading') return `${refresh}<p class="none">Loading…</p>`
    if (this.logsState === 'failed' || !this.logs) return `${refresh}<p class="none">The logs could not be fetched.${this.logsError ? ` ${escapeHtml(this.logsError)}` : ''}</p>`
    const logs = this.logs
    if (!logs.configured) return `<p class="none" data-logs="unconfigured">Logs are not set up for this environment, so there is nothing to show here.</p>`
    if (logs.sections.length === 0) return `${refresh}<p class="none">This system has no telemetry name, so it has no logs.</p>`
    const shown = pickLogSection(logs.sections, this.logSection)
    const tabs = `<div class="logtabs" role="tablist">${logs.sections.map((s) => `<button role="tab" data-log-tab="${escapeHtml(s.id)}" class="${s === shown ? 'on' : ''}${s.groups.length === 0 ? ' empty' : ''}" aria-selected="${s === shown}" title="${escapeHtml(logSectionTitle(s, logs.slowOverMs))}">${escapeHtml(logTabLabel(s))}</button>`).join('')}</div>`
    const links = shown ? sectionLinks(shown) : []
    const linkRow = links.length === 0 ? '' : `<div class="logbuttons">${links.map((l) => { const b = logLinkLabel(l.name); return this.anchor(b.text, l.url, b.title) }).join('')}</div>`
    const body = !shown ? '' : shown.groups.length === 0
      ? `<p class="none">${escapeHtml(logSectionEmpty(shown, logs.window, this.logsAt === null ? undefined : viewedText(this.logsAt)))}</p>`
      : `<div class="logs">${shown.groups.map((g) => `<div class="log ${(g.level ?? 'Info').toLowerCase()}"><time>${escapeHtml(clockTime(g.at))}</time><span>${escapeHtml(g.text)}${groupDetail(g) ? ` <i class="detail">${escapeHtml(groupDetail(g))}</i>` : ''}${repeatLabel(g) ? ` <b class="count">${escapeHtml(repeatLabel(g))}</b>` : ''}</span></div>`).join('')}</div>`
    return `${refresh}${tabs}${linkRow}<div data-section="${escapeHtml(shown?.id ?? '')}">${body}${shown && (shown.more ?? 0) > 0 ? `<p class="note">and ${shown.more} more, older lines not shown</p>` : ''}</div>
      <p class="note">${this.logsAt === null ? `Read ${ago(logs.at, Date.now())} over the last ${escapeHtml(logs.window)}` : `As the page looks at ${escapeHtml(viewedText(this.logsAt))}: the ${escapeHtml(logs.window)} before it`}, newest first. Logs are read on demand and do not decide the colours.</p>`
  }

  private config(): string {
    if (this.detailState === 'loading') return '<p class="none">Loading…</p>'
    if (!this.detail) return '<p class="none">No configuration for this one: it is not in the registry files.</p>'
    const d = this.detail
    return `
      <p class="note">Defined in <code>${escapeHtml(d.file)}</code>. Each value says which file layer it comes from.</p>
      <div class="cfg">${configOrder(d.config).map((c) => `<div class="cfg-row" data-key="${escapeHtml(c.key)}"><span class="k">${escapeHtml(c.key)}</span><span class="v">${escapeHtml(c.value)}</span><span class="o ${c.layer.toLowerCase()}" title="${escapeHtml(c.source)}">${escapeHtml(layerWord(c.layer, this.snap?.groupLabel))}</span></div>`).join('')}</div>${this.scope(d)}`
  }

  /** The Tags tab is offered once the system's resources are known to carry tags (or while it is the open tab). */
  private tabs(): { id: InspectorTab; label: string }[] {
    const hasTags = tagsView(this.detail?.scope) !== null
    return TABS.filter((t) => t.id !== 'tags' || hasTags || this.tab === 'tags')
  }

  private tagTable(rows: TagRow[]): string {
    return `<div class="cfg">${rows.map((t) => `<div class="cfg-row" data-tag="${escapeHtml(t.key)}"><span class="k">${escapeHtml(t.key)}</span><span class="v">${escapeHtml(t.value)}</span></div>`).join('')}</div>`
  }

  private tagsTab(): string {
    if (this.detailState === 'loading') return '<p class="none">Loading…</p>'
    const v = tagsView(this.detail?.scope)
    if (!v) return '<p class="none">No tags: none of this one\'s resources has any, or the cloud provider has not been read yet.</p>'
    const shared = v.shared.length === 0 ? '' : `<h4 class="scope-title">On all ${v.total} resources</h4>${this.tagTable(v.shared)}`
    const resources = v.resources.map((r) => `<div class="tag-res" data-resource="${escapeHtml(r.name)}"><h4 class="scope-title">${escapeHtml(r.name)}</h4><p class="note">${escapeHtml([r.type, r.place].filter(Boolean).join(' · '))}</p>${r.tags.length === 0 ? '<p class="none">Nothing more than the tags above.</p>' : this.tagTable(r.tags)}</div>`).join('')
    return `<p class="note">Tags the cloud provider keeps on this one's resources.</p>${shared}${resources}`
  }

  private resourceLinkRow(r: ScopeResource): string {
    const links = resourceLinks(r)
    return links.length === 0 ? '' : `<span class="rlinks">${links.map((l) => this.anchor(l.name, l.url)).join(' ')}</span>`
  }

  /** Where the system lives and what its telemetry calls it, when the environment has scope rules. A town without them shows nothing here. */
  private scope(d: SystemDetail): string {
    const v = scopeView(d.scope)
    if (!v) return ''
    const rows = v.rows.map((r) => `<div class="cfg-row" data-key="${escapeHtml(r.key)}"><span class="k">${escapeHtml(r.key)}</span><span class="v">${escapeHtml(r.value)}</span><span class="o">${escapeHtml(r.note)}</span></div>`).join('')
    const resources = v.resources.map((r) => `<div class="cfg-row res" data-resource="${escapeHtml(r.name)}"><span class="k">${escapeHtml(r.name)}</span><span class="v">${escapeHtml([r.tenant, r.region, r.instances == null ? '' : `${r.instances} ${r.instances === 1 ? 'instance' : 'instances'}`].filter(Boolean).join(' · '))}</span><span class="o">${escapeHtml(r.type)}</span>${this.resourceLinkRow(r)}</div>`).join('')
    return `<h4 class="scope-title">Where it lives</h4>
      ${v.status ? `<p class="note scope-status">${escapeHtml(v.status)}</p>` : ''}
      <div class="cfg scope-rows">${rows}${resources}</div>
      ${v.problems.map((p) => `<p class="note scope-problem">${escapeHtml(p)}</p>`).join('')}`
  }
}
