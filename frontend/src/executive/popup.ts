// The executive summary: one window over any view that says, for one pillar, what is wrong in plain words, how serious it is, whether it is getting worse, how the week went and which
// systems were in trouble most. Opened from a button in the dashboard, a button in the architecture view and the sign over the island's road in the town. The words come from
// problems.ts (the same lines that colour the buildings) and the week from the saved history's day index (week.ts); nothing here asks an AI.

import './executive.css'
import { escapeHtml } from '../picker'
import type { PillarWeekSnapshot, Snapshot } from '../types'
import { problemsOf, toneOf, trendText, ATTENTION_BADGE, ATTENTION_NAME, EXECUTIVE_SUMMARY, type Attention, type Problem } from './problems'
import { dayStepsOf, hoursText, problemCount, typeOf, weekContext, weekFilters, weekView, type DayStep, type DayView, type Dot, type StretchRow, type WeekView } from './week'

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
const ARROW = { rising: ['▲', 'up', 'Getting worse'], steady: ['▬', 'flat', 'Steady'], falling: ['▼', 'down', 'Getting better'], new: ['●', 'flat', 'New'] } as const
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

/** "02:20" for a place in a day from 0 to 1. */
const clock = (x: number): string => { const m = Math.round(Math.max(0, Math.min(1, x)) * 1440); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }

const dot = (d: Dot): string => `<span class="es-d ${DAYDOT[d]}" aria-hidden="true"></span>`

export class ExecutiveSummary {
  private el: HTMLElement | null = null
  private tab: Tab = 'now'
  private problems: Problem[] = []
  private week: WeekView | null = null
  private weekState: 'idle' | 'loading' | 'failed' = 'idle'
  private before: Snapshot | null = null
  /** The snapshot about half an hour ago and how long ago it was; when there is one, it decides the trend. */
  private recent: { snapshot: Snapshot; hours: number } | null = null
  private readonly opened = new Set<string>()
  /** The block of the week picture whose details show, the system the picture is narrowed to, and whether the hotspot rule is open. */
  private pick: string | null = null
  /** The half hour the picked block sits in, as "day label|step", when one was clicked. */
  private pickStep: string | null = null
  private filter: string | null = null
  private rule = false
  /** The type of problem the picture is narrowed to (with the system, the two lists of the week's filter). */
  private typeFilter: string | null = null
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
      if (pick) { this.pick = pick.dataset.esPick!; this.pickStep = pick.dataset.esStep ?? (pick.dataset.esProb !== undefined ? this.pickStep : null); if (pick.dataset.esAll !== undefined) { this.filter = null; this.typeFilter = null }; this.draw(); return }
      if (t.closest('[data-es-clear]')) { this.filter = null; this.typeFilter = null; this.pick = null; this.pickStep = null; this.draw(); return }
      if (t.closest('[data-es-rule]')) { this.rule = !this.rule; this.draw(); return }
      const go = t.closest<HTMLElement>('[data-es-go]')
      if (go && this.opt.go) { this.close(); this.opt.go(go.dataset.esGo!) }
    })
    // the two lists of the week's filter: "All" in either puts both back to All; a choice in one narrows what the other offers
    el.addEventListener('change', (e) => {
      const sel = e.target as HTMLSelectElement
      const which = sel.dataset.esSys !== undefined ? 'sys' : sel.dataset.esType !== undefined ? 'type' : null
      if (!which) return
      if (sel.value === '') { this.filter = null; this.typeFilter = null } else if (which === 'sys') this.filter = sel.value
      else this.typeFilter = sel.value
      this.pick = null
      this.pickStep = null
      this.draw()
      this.el?.querySelector<HTMLElement>(which === 'sys' ? '[data-es-sys]' : '[data-es-type]')?.focus()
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
    this.problems = s ? problemsOf(s, { groupId: this.opt.pillarId, before: this.before, recent: this.recent }) : []
  }

  /** The snapshots an hour ago and half an hour ago from the saved history, so a problem can say whether it is getting worse. Without history there is no trend, and nothing is made up. */
  private async loadBefore(): Promise<void> {
    const frameAround = async (minutes: number, from: number, to: number): Promise<{ snapshot: Snapshot; hours: number } | null> => {
      try {
        const at = new Date(Date.now() - minutes * 60_000).toISOString()
        const r = await fetch(`/api/history/frames?${[this.opt.query, `from=${encodeURIComponent(at)}`, 'count=1'].filter(Boolean).join('&')}`)
        if (!r.ok) return null
        const body = (await r.json()) as { frames: { at: string; snapshot: Snapshot }[] }
        const frame = body.frames[0]
        // a frame that is not about as old as asked says nothing about that stretch of time
        const age = frame ? (Date.now() - Date.parse(frame.at)) / 60_000 : 0
        return frame && age >= from && age <= to ? { snapshot: frame.snapshot, hours: age / 60 } : null
      } catch { return null /* no history: no trend */ }
    }
    const [hour, recent] = await Promise.all([frameAround(60, 40, 80), frameAround(30, 20, 45)])
    if (!hour && !recent) return
    this.before = hour?.snapshot ?? null
    this.recent = recent
    this.refresh()
    this.draw()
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
    const key = JSON.stringify([this.tab, this.problems.map((p) => [p.key, p.headline, p.attention, p.trend, p.redIn]), this.week, this.weekState, this.pick, this.pickStep, this.filter, this.typeFilter, this.rule])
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

  /** The picture of the week: a row for each day, oldest first, one bar of half-hour steps, and the details of the block that is picked. */
  private weekHtml(): string {
    const note = this.weekNote()
    if (note) return note
    const w = this.week!
    const days = [...w.days].reverse()
    const stepsOf = (d: DayView): DayStep[] => dayStepsOf(d.rows.filter((r): r is StretchRow => r.type === 'stretch' && (!this.filter || r.nodeId === this.filter) && (!this.typeFilter || typeOf(r.kind) === this.typeFilter)))
    const perDay = days.map((d) => ({ d, steps: stepsOf(d) }))
    const every = perDay.flatMap(({ d, steps }) => steps.map((s) => ({ d, s })))
    const stepKey = (d: DayView, s: DayStep): string => `${d.label}|${s.step}`
    const worstKey = this.pick ?? w.worst?.key
    const chosen = every.find((b) => stepKey(b.d, b.s) === this.pickStep) ?? every.find((b) => b.s.rows.some((r) => r.key === worstKey)) ?? every[every.length - 1] ?? null
    const lead = (s: DayStep): StretchRow => [...s.rows].sort((x, y) => (x.dot === 'r' ? 0 : 1) - (y.dot === 'r' ? 0 : 1) || y.hours - x.hours)[0]
    const picked = chosen ? (chosen.s.rows.find((r) => r.key === worstKey) ?? lead(chosen.s)) : null
    const maxH = Math.max(...days.map((d) => d.hours), 0.01)
    const diff = w.versus ? w.problemHours - w.versus.before : 0
    const delta = w.versus
      ? `<span class="es-delta ${diff < -0.05 ? 'good' : diff > 0.05 ? 'bad' : 'flat'}">${diff < -0.05 ? '▼' : diff > 0.05 ? '▲' : '▬'} ${diff > 0.05 || diff < -0.05 ? hoursText(Math.abs(diff)) : 'same'} <span>against ${hoursText(w.versus.before)} last week</span></span>`
      : '<span class="es-delta flat">Last week: not enough data yet</span>'
    const spark = `<div class="es-spark" aria-hidden="true">${days.map((d) => `<i${d.today ? ' class="on"' : ''} style="height:${Math.max(8, Math.sqrt(d.hours / maxH) * 100).toFixed(0)}%"></i>`).join('')}</div>`
    const [worstDay, ...worstTimes] = (w.worst?.when ?? '').split(', ')
    const tiles = w.worst
      ? `<div class="es-tiles"><div class="es-tile"><h3>Time with a problem</h3><div class="es-big">${hoursText(w.problemHours)}</div>${delta}${spark}</div>` +
        `<button class="es-tile" type="button" data-es-pick="${escapeHtml(w.worst.key)}" data-es-all><h3>Worst moment</h3><div class="es-big sm">${escapeHtml(worstDay)}</div><span class="es-sub">${escapeHtml(worstTimes.join(', '))}</span><span class="es-sub ink">${escapeHtml(w.worst.title)}</span></button>` +
        `<div class="es-tile"><h3>Systems hit</h3><div class="es-big">${w.systems.length}<small> of ${w.systemCount}</small></div><span class="es-sub">${w.systems.length === 1 ? 'system' : 'systems'} with a problem</span></div></div>`
      : `<p class="es-top">Nothing needed a look this week.</p>${w.versus ? `<div class="es-cmp">${delta}</div>` : ''}`
    // two lists that narrow each other, each with how many problems it has under the other's choice
    const stretches = days.flatMap((d) => d.rows.filter((r): r is StretchRow => r.type === 'stretch'))
    const f = weekFilters(stretches, w.systems, this.filter, this.typeFilter)
    const shown = problemCount(stretches.filter((r) => (!this.filter || r.nodeId === this.filter) && (!this.typeFilter || typeOf(r.kind) === this.typeFilter)))
    const total = problemCount(stretches)
    const filtered = this.filter !== null || this.typeFilter !== null
    const filters = w.systems.length > 1 || f.types.length > 1
      ? `<div class="es-filters"><label>System<select class="es-select" data-es-sys aria-label="Filter by system"><option value="">All systems (${f.systems.length})</option>` +
        `${f.systems.map((x) => `<option value="${escapeHtml(x.nodeId)}"${this.filter === x.nodeId ? ' selected' : ''}>${escapeHtml(x.name)} (${x.count})</option>`).join('')}</select></label>` +
        `<label>Type of problem<select class="es-select" data-es-type aria-label="Filter by type of problem"><option value="">All types of problem (${f.types.length})</option>` +
        `${f.types.map((x) => `<option value="${escapeHtml(x.type)}"${this.typeFilter === x.type ? ' selected' : ''}>${escapeHtml(x.type)} (${x.count})</option>`).join('')}</select></label>` +
        `${filtered ? '<button class="es-clear" type="button" data-es-clear>Clear filters</button>' : ''}` +
        `<span class="es-fcount" role="status">${filtered ? `${shown} of ${total} problems shown` : `${total} ${total === 1 ? 'problem' : 'problems'} this week`}</span></div>` : ''
    const rows = perDay.map(({ d, steps }) => {
      const [wd, ...rest] = d.label.split(' ')
      const cells = !d.hasData ? '<span class="es-nodata" title="No data yet"></span>'
        : steps.map((s) => {
          const only = s.rows.length === 1 ? `${s.rows[0].name}, ` : `${s.rows.length} problems, `
          return `<button class="es-seg${s.dot === 'r' ? ' r' : ''}${s === chosen?.s ? ' sel' : ''}" type="button" data-es-pick="${escapeHtml(lead(s).key)}" data-es-step="${escapeHtml(stepKey(d, s))}" ` +
            `style="left:${(s.x0 * 100).toFixed(3)}%;width:${(100 / 48).toFixed(3)}%" aria-label="${escapeHtml(`${only}${d.label}, ${clock(s.x0)} to ${clock(s.x1)}`)}"></button>`
        }).join('') +
          d.rows.filter((r) => r.type === 'gap').map((r) => `<span class="es-gap" style="left:${(r.x0 * 100).toFixed(2)}%;width:${((r.x1 - r.x0) * 100).toFixed(2)}%" title="No data"></span>`).join('') +
          (d.today && d.end < 1 ? `<span class="es-future" style="left:${(d.end * 100).toFixed(2)}%"></span>` : '')
      return `<div class="es-wrow"><span class="es-wd"><b>${wd}</b> ${rest.join(' ')}${d.today ? ' <em>today</em>' : ''}</span><div class="es-wtrack">${cells}</div><span class="es-wh">${d.hasData ? hoursText(d.hours) : 'no data'}</span></div>`
    }).join('')
    const grid = `<div><h3>Week at a glance <span class="es-hint">one bar a day in half-hour steps, click a step for the problems in it</span></h3>${filters}` +
      `<div class="es-wgrid"><div class="es-wrow es-axis"><span></span><span class="es-ticks"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></span><span></span></div>${rows}` +
      `<p class="es-key"><i class="sw a"></i>needs a look <i class="sw r"></i>urgent <i class="sw n"></i>no data</p></div></div>`
    const detail = chosen && picked ? this.stepDetail(chosen.d, chosen.s, picked) : ''
    const top = Math.max(...w.affected.map((a) => a.hours), 0.01)
    const affected = w.affected.length > 0
      ? `<div><h3>Most affected</h3><div class="es-aff">${w.affected.map((a) => `<div class="es-arow"><span class="es-anm">${dot(a.redHours > 0 ? 'r' : 'a')}<span>${escapeHtml(a.name)}</span></span>` +
        `<span class="es-abar" aria-hidden="true">${a.redHours > 0 ? `<i class="r" style="width:${(a.redHours / top * 100).toFixed(1)}%"></i>` : ''}<i class="a" style="width:${((a.hours - a.redHours) / top * 100).toFixed(1)}%"></i></span>` +
        `<span class="es-ah">${hoursText(a.hours)}</span><span class="es-awhat">${escapeHtml(a.what)}</span></div>`).join('')}</div></div>` : ''
    return `<div class="es-wk">${tiles}${grid}${detail}${affected}</div><div class="es-legend">${escapeHtml(w.note)} Hours are time with a problem; time with no data is not counted either way.</div>`
  }

  /** The details under the picture: one problem in full, or the problems in the half hour in a list where the picked one is open (the worst first when more than ten). */
  private stepDetail(d: DayView, s: DayStep, picked: StretchRow): string {
    const full = (r: StretchRow): string =>
      `${r.figure || r.who ? `<div class="es-fig">${[r.figure, r.who].filter(Boolean).map((x) => escapeHtml(x!)).join(' · ')}</div>` : ''}` +
      `<div class="es-say2"><p><b>What it meant</b>${escapeHtml(r.meant)}</p><p><b>What to review</b>${escapeHtml(r.review)}</p></div>`
    if (s.rows.length === 1) {
      return `<div class="es-detail"><div class="es-dtitle">${dot(picked.dot)}<b>${escapeHtml(picked.title)}</b><span class="es-chip ${picked.dot === 'r' ? 'bad' : 'warn'}">${escapeHtml(d.label)} · ${escapeHtml(picked.when)} · ${hoursText(picked.hours)}</span></div>${full(picked)}</div>`
    }
    const MAX = 10
    const worstFirst = [...s.rows].sort((x, y) => (x.dot === 'r' ? 0 : 1) - (y.dot === 'r' ? 0 : 1) || y.hours - x.hours)
    const shown = worstFirst.slice(0, MAX)
    if (!shown.includes(picked)) shown[MAX - 1] = picked
    shown.sort((x, y) => x.x0 - y.x0)
    const items = shown.map((r) => `<div class="es-prob${r === picked ? ' open' : ''}"><button class="es-prow" type="button" data-es-pick="${escapeHtml(r.key)}" data-es-prob aria-expanded="${r === picked}">${dot(r.dot)}<span class="es-ptt">${escapeHtml(r.title)}</span><span class="es-pwh">${escapeHtml(r.when)} · ${hoursText(r.hours)}</span></button>${r === picked ? full(r) : ''}</div>`).join('')
    const more = s.rows.length - shown.length
    return `<div class="es-detail"><div class="es-dtitle"><b>${s.rows.length} problems</b><span class="es-chip ${s.dot === 'r' ? 'bad' : 'warn'}">${escapeHtml(d.label)} · ${clock(s.x0)} to ${clock(s.x1)}</span></div><div class="es-plist">${items}</div>${more > 0 ? `<div class="es-sub">and ${more} more in this half hour</div>` : ''}</div>`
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
