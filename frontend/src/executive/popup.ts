// The executive summary: one window over any view that says, for one pillar, what is wrong in plain words, how serious it is, whether it is getting worse, how the week went and which
// systems were in trouble most. Opened from a button in the dashboard, a button in the architecture view and the sign over the island's road in the town. The words come from
// problems.ts (the same lines that colour the buildings) and the week from the saved history's day index (week.ts); nothing here asks an AI.

import './executive.css'
import { escapeHtml } from '../picker'
import type { PillarWeekSnapshot, Snapshot } from '../types'
import { problemsOf, toneOf, trendText, ATTENTION_BADGE, ATTENTION_NAME, EXECUTIVE_SUMMARY, type Attention, type Problem } from './problems'
import { assignLanes, hoursText, weekContext, weekView, type Dot, type StretchRow, type WeekView } from './week'

export type Tab = 'now' | 'week' | 'hot'

export interface SummaryOptions {
  /** The town and environment of the page, as a query string without the question mark (see scopeParams). */
  query: string
  /** The id of the pillar (the group) and what the town calls it. */
  pillarId: string
  pillarName: string
  /** The newest snapshot the page has, asked again while the window is open. */
  snapshot: () => Snapshot | null
  /** Goes to a system of the town (the page's drawer opens on it). */
  go?: (id: string) => void
  /** The tab to show first; by default Now when something is wrong and This week when nothing is. */
  tab?: Tab
}

const DOT: Record<string, string> = { red: 'bad', amber: 'warn', ok: 'ok' }
const ARROW = { rising: ['▲', 'up', 'Getting worse'], steady: ['▬', 'flat', 'Steady'], falling: ['▼', 'down', 'Getting better'] } as const
const DAYDOT: Record<Dot, string> = { g: 'ok', a: 'warn', r: 'bad', n: 'none' }

/** The counts line of the head: "1 Urgent attention, 2 Check if any impact", or the good news. */
export function verdictText(problems: readonly { attention: Attention }[]): string {
  if (problems.length === 0) return 'All systems go. Nothing to look at right now.'
  const n = (a: Attention): number => problems.filter((p) => p.attention === a).length
  return `${([1, 2, 3] as const).filter(n).map((a) => `${n(a)} ${ATTENTION_NAME[a]}`).join(', ')}.`
}

function gauge(p: Problem): string {
  if (p.value == null || p.amberLine == null || p.redLine == null || p.redLine <= p.amberLine) return ''
  const max = Math.max(p.redLine * 1.25, p.value * 1.05)
  const at = (v: number): number => Math.max(0, Math.min(100, (v / max) * 100))
  return `<div class="es-gauge" aria-hidden="true"><div class="es-track" style="--a:${at(p.amberLine).toFixed(1)}%;--r:${at(p.redLine).toFixed(1)}%"><i style="left:${at(p.value).toFixed(1)}%"></i></div><div class="es-scale"><span>fine</span><span>amber</span><span>red</span></div></div>`
}

const dot = (d: Dot): string => `<span class="es-d ${DAYDOT[d]}" aria-hidden="true"></span>`

export class ExecutiveSummary {
  private el: HTMLElement | null = null
  private tab: Tab = 'now'
  private problems: Problem[] = []
  private week: WeekView | null = null
  private weekState: 'idle' | 'loading' | 'failed' = 'idle'
  private before: Snapshot | null = null
  private readonly opened = new Set<string>()
  /** The block of the week picture whose details show, the system the picture is narrowed to, and whether the hotspot rule is open. */
  private pick: string | null = null
  private filter: string | null = null
  private rule = false
  private timer: number | undefined
  private lastKey = ''
  private readonly onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' && this.el) { e.stopImmediatePropagation(); this.close() } }

  constructor(private readonly opt: SummaryOptions) {}

  get isOpen(): boolean {
    return this.el !== null
  }

  open(): void {
    if (this.el) return
    this.refresh()
    this.tab = this.opt.tab ?? (this.problems.length > 0 ? 'now' : 'week')
    const el = document.createElement('div')
    el.className = 'es-backdrop'
    el.innerHTML = '<div class="es-window" role="dialog" aria-modal="true" aria-label="' + EXECUTIVE_SUMMARY + '" id="exec-summary"></div>'
    el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement
      if (t === el || t.closest('[data-es-close]')) { this.close(); return }
      const tab = t.closest<HTMLElement>('[data-es-tab]')
      if (tab) { this.show(tab.dataset.esTab as Tab); return }
      if (t.closest('[data-es-retry]')) { void this.loadWeek(); return }
      const pick = t.closest<HTMLElement>('[data-es-pick]')
      if (pick) { this.pick = pick.dataset.esPick!; this.draw(); return }
      const filter = t.closest<HTMLElement>('[data-es-filter]')
      if (filter) { this.filter = this.filter === filter.dataset.esFilter ? null : filter.dataset.esFilter!; this.draw(); return }
      if (t.closest('[data-es-rule]')) { this.rule = !this.rule; this.draw(); return }
      const go = t.closest<HTMLElement>('[data-es-go]')
      if (go && this.opt.go) { this.close(); this.opt.go(go.dataset.esGo!) }
    })
    el.addEventListener('toggle', (e) => {
      const d = e.target as HTMLDetailsElement
      if (!d.dataset.key) return
      if (d.open) this.opened.add(d.dataset.key)
      else this.opened.delete(d.dataset.key)
    }, true)
    document.body.append(el)
    this.el = el
    document.addEventListener('keydown', this.onKey, true)
    this.draw()
    el.querySelector<HTMLElement>('[data-es-close]')?.focus()
    void this.loadBefore()
    // the week is read as soon as the window opens, so it is there when a person clicks its tab
    void this.loadWeek()
    // the page's numbers move: look again now and then, and redraw only when the words would change
    this.timer = window.setInterval(() => { this.refresh(); this.draw() }, 5000)
  }

  close(): void {
    window.clearInterval(this.timer)
    document.removeEventListener('keydown', this.onKey, true)
    this.el?.remove()
    this.el = null
  }

  show(tab: Tab): void {
    this.tab = tab
    this.draw(true)
    if (tab !== 'now' && this.week === null && this.weekState === 'idle') void this.loadWeek()
  }

  /** What the window shows now, for tests. */
  read(): { tab: Tab; problems: { key: string; headline: string; attention: Attention; trend: string | null }[]; verdict: string; sign: string } {
    return {
      tab: this.tab,
      problems: this.problems.map((p) => ({ key: p.key, headline: p.headline, attention: p.attention, trend: p.trend })),
      verdict: this.el?.querySelector('.es-verdict')?.textContent ?? '',
      sign: this.el?.querySelector('.es-dot')?.className ?? '',
    }
  }

  private refresh(): void {
    const s = this.opt.snapshot()
    this.problems = s ? problemsOf(s, { groupId: this.opt.pillarId, before: this.before }) : []
  }

  /** The snapshot an hour ago from the saved history, so a problem can say whether it is getting worse. Without history there is no trend, and nothing is made up. */
  private async loadBefore(): Promise<void> {
    try {
      const from = new Date(Date.now() - 3_600_000).toISOString()
      const r = await fetch(`/api/history/frames?${[this.opt.query, `from=${encodeURIComponent(from)}`, 'count=1'].filter(Boolean).join('&')}`)
      if (!r.ok) return
      const body = (await r.json()) as { frames: { at: string; snapshot: Snapshot }[] }
      const frame = body.frames[0]
      // a frame that is not about an hour old says nothing about the last hour
      if (!frame || Date.now() - Date.parse(frame.at) < 40 * 60_000 || Date.now() - Date.parse(frame.at) > 80 * 60_000) return
      this.before = frame.snapshot
      this.refresh()
      this.draw()
    } catch { /* no history: no trend */ }
  }

  private async loadWeek(): Promise<void> {
    if (this.weekState === 'loading') return
    this.weekState = 'loading'
    this.draw()
    try {
      const r = await fetch(`/api/history/week?${[this.opt.query, `pillar=${encodeURIComponent(this.opt.pillarId)}`].filter(Boolean).join('&')}`)
      if (!r.ok) throw new Error(String(r.status))
      this.week = weekView((await r.json()) as PillarWeekSnapshot, new Date(), weekContext(this.opt.snapshot(), this.opt.pillarId))
      this.weekState = 'idle'
    } catch {
      this.weekState = 'failed'
    }
    this.draw()
  }

  private draw(force = false): void {
    const win = this.el?.querySelector<HTMLElement>('#exec-summary')
    if (!win) return
    const key = JSON.stringify([this.tab, this.problems.map((p) => [p.key, p.headline, p.attention, p.trend, p.redIn]), this.week, this.weekState, this.pick, this.filter, this.rule])
    if (!force && key === this.lastKey) return
    this.lastKey = key
    const scrolled = win.querySelector<HTMLElement>('.es-body')?.scrollTop ?? 0
    const tone = toneOf(this.problems)
    const week = this.week
    const tabs: [Tab, string, string][] = [
      ['now', 'Now', `<span class="es-pill ${tone === 'red' ? 'bad' : tone === 'amber' ? 'warn' : 'ok'}">${this.problems.length}</span>`],
      ['week', 'This week', ''],
      ['hot', 'Hotspots', week?.available ? `<span class="es-pill">${week.hotspots.length}</span>` : ''],
    ]
    win.innerHTML = `<div class="es-head"><span class="es-dot ${DOT[tone]}"></span><div class="es-txt"><small>${EXECUTIVE_SUMMARY}</small><h2>${escapeHtml(this.opt.pillarName)}</h2><p class="es-verdict">${escapeHtml(verdictText(this.problems))}</p></div>` +
      `<button class="es-close" data-es-close aria-label="Close">✕</button></div>` +
      `<div class="es-tabs" role="tablist">${tabs.map(([id, label, pill]) => `<button class="es-tab" role="tab" data-es-tab="${id}" aria-selected="${this.tab === id}">${label} ${pill}</button>`).join('')}</div>` +
      `<div class="es-body">${this.tab === 'now' ? this.nowHtml() : this.tab === 'week' ? this.weekHtml() : this.hotHtml()}</div>`
    // a click inside the window redraws it: stay where the person was reading (a new tab starts at the top)
    if (!force) { const body = win.querySelector<HTMLElement>('.es-body'); if (body) body.scrollTop = scrolled }
  }

  private nowHtml(): string {
    if (this.problems.length === 0) return '<div class="es-note">Nothing to explain right now. This week and Hotspots show how it has behaved.</div>'
    const rows = this.problems.map((p, i) => {
      const [arrow, cls, word] = p.trend ? ARROW[p.trend] : ['', '', '']
      const open = this.opened.has(p.key) || (this.opened.size === 0 && i === 0 && p.attention === 1)
      const trend = trendText(p)
      return `<details class="es-acc" data-key="${escapeHtml(p.key)}"${open ? ' open' : ''}><summary><span class="es-sev l${p.attention}">${ATTENTION_BADGE[p.attention]}</span>` +
        `<span class="es-st"><b>${escapeHtml(p.headline)}</b><span class="es-where">${escapeHtml(p.figures)}</span></span>` +
        `${p.trend ? `<span class="es-tr ${cls}">${arrow} ${word}</span>` : ''}` +
        `<span class="es-chev"><span class="mt">What does this mean? ▾</span><span class="lt">Hide ▴</span></span></summary>` +
        `<div class="es-item"><div class="es-say"><p><b>What this means</b>${escapeHtml(p.meaning)}${trend ? ` ${escapeHtml(trend)}` : ''}</p>` +
        `<p><b>What to do</b>${escapeHtml(p.whatToDo)}</p>` +
        `${this.opt.go ? `<p><button class="es-link" data-es-go="${escapeHtml(p.nodeId)}">Open ${escapeHtml(p.name)} ›</button></p>` : ''}</div>` +
        `<div>${gauge(p)}${p.dependents > 0 ? `<div class="es-how">${p.dependents} other ${p.dependents === 1 ? 'system depends' : 'systems depend'} on it.</div>` : ''}</div></div></details>`
    }).join('')
    return `<div class="es-ask">Click a row, or its blue button, to see what it means and what to do.</div>${rows}`
  }

  /** The note a week tab shows instead of the week: still reading, could not read (with Retry), or nothing saved. Null when the week is there. */
  private weekNote(): string | null {
    if (this.weekState === 'loading') return '<div class="es-note es-reading" role="status">Reading the saved history…</div>'
    if (this.weekState === 'failed') return '<div class="es-note">The week could not be read. <button class="es-retry" data-es-retry>Retry</button></div>'
    if (this.week === null) return '<div class="es-note es-reading" role="status">Reading the saved history…</div>'
    if (!this.week.available) return `<div class="es-note">${escapeHtml(this.week.note)}</div>`
    return null
  }

  /** The picture of the week: a row for each day, oldest first, with a block for each problem where in the day it was, and the details of the block that is picked. */
  private weekHtml(): string {
    const note = this.weekNote()
    if (note) return note
    const w = this.week!
    const days = [...w.days].reverse()
    const blocks = days.flatMap((d) => d.rows.filter((r): r is StretchRow => r.type === 'stretch').map((r) => ({ d, r })))
    const chosen = blocks.find((b) => b.r.key === this.pick) ?? blocks.find((b) => b.r.key === w.worst?.key) ?? blocks[blocks.length - 1] ?? null
    const maxH = Math.max(...days.map((d) => d.hours), 0.01)
    const diff = w.versus ? w.problemHours - w.versus.before : 0
    const delta = w.versus
      ? `<span class="es-delta ${diff < -0.05 ? 'good' : diff > 0.05 ? 'bad' : 'flat'}">${diff < -0.05 ? '▼' : diff > 0.05 ? '▲' : '▬'} ${diff > 0.05 || diff < -0.05 ? hoursText(Math.abs(diff)) : 'same'} <span>against ${hoursText(w.versus.before)} last week</span></span>`
      : '<span class="es-delta flat">Last week: not enough data yet</span>'
    const spark = `<div class="es-spark" aria-hidden="true">${days.map((d) => `<i${d.today ? ' class="on"' : ''} style="height:${Math.max(8, Math.sqrt(d.hours / maxH) * 100).toFixed(0)}%"></i>`).join('')}</div>`
    const [worstDay, ...worstTimes] = (w.worst?.when ?? '').split(', ')
    const tiles = w.worst
      ? `<div class="es-tiles"><div class="es-tile"><h3>Time with a problem</h3><div class="es-big">${hoursText(w.problemHours)}</div>${delta}${spark}</div>` +
        `<button class="es-tile" type="button" data-es-pick="${escapeHtml(w.worst.key)}"><h3>Worst moment</h3><div class="es-big sm">${escapeHtml(worstDay)}</div><span class="es-sub">${escapeHtml(worstTimes.join(', '))}</span><span class="es-sub ink">${escapeHtml(w.worst.title)}</span></button>` +
        `<div class="es-tile"><h3>Systems hit</h3><div class="es-big">${w.systems.length}<small> of ${w.systemCount}</small></div><span class="es-sub">${w.systems.length === 1 ? 'system' : 'systems'} with a problem</span></div></div>`
      : `<p class="es-top">Nothing needed a look this week.</p>${w.versus ? `<div class="es-cmp">${delta}</div>` : ''}`
    const chips = w.systems.length > 1
      ? `<div class="es-chips">${w.systems.map((x) => `<button class="es-fchip${this.filter === x.nodeId ? ' on' : ''}" type="button" data-es-filter="${escapeHtml(x.nodeId)}" aria-pressed="${this.filter === x.nodeId}">${dot(x.dot)}${escapeHtml(x.name)}</button>`).join('')}</div>` : ''
    const rows = days.map((d) => {
      const [wd, ...rest] = d.label.split(' ')
      const stretches = d.rows.filter((r): r is StretchRow => r.type === 'stretch')
      const lanes = assignLanes(stretches)
      const cells = !d.hasData ? '<span class="es-nodata" title="No data yet"></span>'
        : stretches.map((r, i) => `<button class="es-seg${r.dot === 'r' ? ' r' : ''}${r.key === chosen?.r.key ? ' sel' : ''}${this.filter && this.filter !== r.nodeId ? ' dim' : ''}" type="button" data-es-pick="${escapeHtml(r.key)}" ` +
          `style="left:${(r.x0 * 100).toFixed(2)}%;width:${Math.max(0.8, (r.x1 - r.x0) * 100).toFixed(2)}%;top:${lanes[i] * 16 + 3}px" aria-label="${escapeHtml(`${r.name}, ${d.label}, ${r.when}`)}"></button>`).join('') +
          d.rows.filter((r) => r.type === 'gap').map((r) => `<span class="es-gap" style="left:${(r.x0 * 100).toFixed(2)}%;width:${((r.x1 - r.x0) * 100).toFixed(2)}%" title="No data"></span>`).join('') +
          (d.today && d.end < 1 ? `<span class="es-future" style="left:${(d.end * 100).toFixed(2)}%"></span>` : '')
      const height = (Math.max(1, ...lanes.map((l) => l + 1))) * 16 + 6
      return `<div class="es-wrow"><span class="es-wd"><b>${wd}</b> ${rest.join(' ')}${d.today ? ' <em>today</em>' : ''}</span><div class="es-wtrack" style="height:${height}px">${cells}</div><span class="es-wh">${d.hasData ? hoursText(d.hours) : 'no data'}</span></div>`
    }).join('')
    const grid = `<div><h3>Week at a glance <span class="es-hint">every block is one problem, click a block for details</span></h3>${chips}` +
      `<div class="es-wgrid"><div class="es-wrow es-axis"><span></span><span class="es-ticks"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></span><span></span></div>${rows}` +
      `<p class="es-key"><i class="sw a"></i>needs a look <i class="sw r"></i>urgent <i class="sw n"></i>no data</p></div></div>`
    const detail = chosen
      ? `<div class="es-detail"><div class="es-dtitle">${dot(chosen.r.dot)}<b>${escapeHtml(chosen.r.title)}</b><span class="es-chip ${chosen.r.dot === 'r' ? 'bad' : 'warn'}">${escapeHtml(chosen.d.label)} · ${escapeHtml(chosen.r.when)} · ${hoursText(chosen.r.hours)}</span></div>` +
        `${chosen.r.figure || chosen.r.who ? `<div class="es-fig">${[chosen.r.figure, chosen.r.who].filter(Boolean).map((x) => escapeHtml(x!)).join(' · ')}</div>` : ''}` +
        `<div class="es-say2"><p><b>What it meant</b>${escapeHtml(chosen.r.meant)}</p><p><b>What to review</b>${escapeHtml(chosen.r.review)}</p></div></div>` : ''
    const top = Math.max(...w.affected.map((a) => a.hours), 0.01)
    const affected = w.affected.length > 0
      ? `<div><h3>Most affected</h3><div class="es-aff">${w.affected.map((a) => `<div class="es-arow"><span class="es-anm">${dot(a.redHours > 0 ? 'r' : 'a')}<span>${escapeHtml(a.name)}</span></span>` +
        `<span class="es-abar" aria-hidden="true">${a.redHours > 0 ? `<i class="r" style="width:${(a.redHours / top * 100).toFixed(1)}%"></i>` : ''}<i class="a" style="width:${((a.hours - a.redHours) / top * 100).toFixed(1)}%"></i></span>` +
        `<span class="es-ah">${hoursText(a.hours)}</span><span class="es-awhat">${escapeHtml(a.what)}</span></div>`).join('')}</div></div>` : ''
    return `<div class="es-wk">${tiles}${grid}${detail}${affected}</div><div class="es-legend">${escapeHtml(w.note)} Hours are time with a problem; time with no data is not counted either way.</div>`
  }

  private hotHtml(): string {
    const note = this.weekNote()
    if (note) return note
    const w = this.week!
    if (w.hotspots.length === 0) {
      const short = w.daysWithData < 7 ? ` Based on ${w.daysWithData} of 7 days, so one may still appear as more days are saved.` : ''
      return `<div class="es-top">No important system had repeated problems this week.</div><div class="es-note">A hotspot needs both: problems on 3 or more days (or at least 4 separate times), and an important system, meaning a busy one, one that others depend on, or one that had urgent attention. Systems with one-off problems are in This week.${short}</div>`
    }
    const total = w.hotspots.length + w.hotspotsMore
    const cards = w.hotspots.map((h) => {
      const key = `hot:${h.nodeId}`
      const gain = h.beforeHours === null ? null : h.hours - h.beforeHours
      const delta = h.beforeHours === null ? '<span class="es-delta flat">Last week: not enough data yet</span>'
        : h.beforeHours === 0 ? '<span class="es-delta flat">New this week</span>'
        : `<span class="es-delta ${gain! > 0.05 ? 'bad' : gain! < -0.05 ? 'good' : 'flat'}">${gain! > 0.05 ? '▲' : gain! < -0.05 ? '▼' : '▬'} ${Math.abs(gain!) > 0.05 ? hoursText(Math.abs(gain!)) : 'same'} <span>against ${hoursText(h.beforeHours)} last week</span></span>`
      const strip = h.strip.map((x) => `<span class="es-w7"><i class="${x.dot}" title="${escapeHtml(`${x.label}: ${x.dot === 'n' ? 'no data' : x.hours > 0 ? hoursText(x.hours) : 'fine'}`)}"></i>${escapeHtml(x.day.charAt(0))}</span>`).join('')
      const chips = [...h.kindList.map((k) => `<span class="es-chip">${escapeHtml(k)}</span>`), h.rate ? `<span class="es-chip">${escapeHtml(h.rate)}</span>` : '', h.callers ? `<span class="es-chip">${escapeHtml(h.callers)}</span>` : '',
        h.urgent > 0 ? '<span class="es-chip bad">Urgent at least once</span>' : '<span class="es-chip warn">Check impact</span>'].filter(Boolean).join('')
      return `<details class="es-card" data-key="${escapeHtml(key)}"${this.opened.has(key) ? ' open' : ''}><summary>` +
        `<span class="es-cname"><span class="es-ct">${dot(h.dot)}<b>${escapeHtml(h.name)}</b></span><span class="es-chips">${chips}</span></span>` +
        `<span class="es-cweek"><span class="es-w7s" aria-label="Days with a problem">${strip}</span><span class="es-times">${h.times} separate ${h.times === 1 ? 'time' : 'times'} on ${h.days} ${h.days === 1 ? 'day' : 'days'}</span></span>` +
        `<span class="es-chours"><span class="es-big">${hoursText(h.hours)}</span>${delta}<span class="es-chev"><span class="mt">Details ▾</span><span class="lt">Hide ▴</span></span></span></summary>` +
        `<div class="es-more2"><p><b>Worst time</b>${escapeHtml(h.worstLine)}</p><p><b>Why it is a hotspot</b>${escapeHtml(h.tests)}</p><p><b>What to review</b>${escapeHtml(h.review)}</p></div></details>`
    }).join('')
    const more = w.hotspotsMore > 0 ? `<div class="es-note">and ${w.hotspotsMore} more ${w.hotspotsMore === 1 ? 'hotspot' : 'hotspots'} not shown. The day by day picture is in This week.</div>` : ''
    return `<div class="es-lead2"><b>${total} ${total === 1 ? 'hotspot' : 'hotspots'}</b><button class="es-info" type="button" data-es-rule aria-label="How a hotspot is chosen" aria-expanded="${this.rule}">i</button></div>` +
      `${this.rule ? '<p class="es-rule">A hotspot has problems on 3 or more days, or at least 4 separate times, and it matters: it is busy, others depend on it, or it needed urgent attention. Dead letters alone never make one. Busiest and most often unhealthy first.</p>' : ''}` +
      `<div class="es-cards">${cards}</div>${more}<div class="es-legend">${escapeHtml(w.note)} Hours are time with a problem; time with no data is not counted either way.</div>`
  }
}
