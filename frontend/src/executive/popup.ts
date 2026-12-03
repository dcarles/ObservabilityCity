// The executive summary: one window over any view that says, for one pillar, what is wrong in plain words, how serious it is, whether it is getting worse, how the week went and which
// systems were in trouble most. Opened from a button in the dashboard, a button in the architecture view and the sign over the island's road in the town. The words come from
// problems.ts (the same lines that colour the buildings) and the week from the saved history's day index (week.ts); nothing here asks an AI.

import './executive.css'
import { escapeHtml } from '../picker'
import type { PillarWeekSnapshot, Snapshot } from '../types'
import { problemsOf, toneOf, trendText, ATTENTION_BADGE, ATTENTION_NAME, EXECUTIVE_SUMMARY, type Attention, type Problem } from './problems'
import { hoursText, weekContext, weekView, type Dot, type DayView, type StretchRow, type WeekView } from './week'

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
    const key = JSON.stringify([this.tab, this.problems.map((p) => [p.key, p.headline, p.attention, p.trend, p.redIn]), this.week, this.weekState])
    if (!force && key === this.lastKey) return
    this.lastKey = key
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

  private dayHtml(d: DayView): string {
    if (!d.hasData || (d.rows.length === 0 && d.dot === 'g')) {
      return `<details class="es-acc es-day"><summary>${dot(d.dot)}<span class="es-st"><b>${escapeHtml(d.label)}</b><span class="es-where">${escapeHtml(d.summary)}</span></span><span class="es-hrs">${d.hasData ? '0 h' : ''}</span></summary></details>`
    }
    const key = `day:${d.label}`
    const when = (r: StretchRow): string => `<div class="es-sys"><b>${escapeHtml(r.when)}</b>${dot(r.dot)}<span class="es-why"><b>${hoursText(r.hours)}</b>${r.figure || r.who ? `<br><span class="es-fig">${[r.figure, r.who].filter(Boolean).map((x) => escapeHtml(x!)).join('<br>')}</span>` : ''}</span></div>`
    // one block for each system and kind of problem in the day: its title, each time it went wrong, what it meant and what to review once
    type Block = { first: StretchRow; rows: StretchRow[] }
    const items: (string | Block)[] = []
    for (const r of d.rows) {
      if (r.type === 'gap') { items.push(`<div class="es-sys"><b>No data</b><span class="es-d none" aria-hidden="true"></span><span class="es-why">${escapeHtml(r.when)}. Not counted as good or bad.</span></div>`); continue }
      let blk = items.find((x): x is Block => typeof x !== 'string' && x.first.nodeId === r.nodeId && x.first.kind === r.kind)
      if (!blk) { blk = { first: r, rows: [] }; items.push(blk) }
      blk.rows.push(r)
    }
    const rows = items.map((x) => typeof x === 'string' ? x :
      `<div class="es-blk"><div class="es-ptitle">${dot(x.rows.some((r) => r.dot === 'r') ? 'r' : x.first.dot)}<b>${escapeHtml(x.first.title)}</b></div>${x.rows.map(when).join('')}` +
      `<div class="es-say"><p><b>What it meant</b>${escapeHtml(x.first.meant)}</p><p><b>What to review</b>${escapeHtml(x.first.review)}</p></div></div>`).join('')
    return `<details class="es-acc es-day" data-key="${escapeHtml(key)}"${this.opened.has(key) ? ' open' : ''}><summary>${dot(d.dot)}<span class="es-st"><b>${escapeHtml(d.label)}</b><span class="es-where">${escapeHtml(d.summary)}</span></span>` +
      `<span class="es-hrs">${hoursText(d.hours)}</span><span class="es-chev"><span class="mt">Details ▾</span><span class="lt">Hide ▴</span></span></summary><div class="es-more">${rows}</div></details>`
  }

  private weekHtml(): string {
    const note = this.weekNote()
    if (note) return note
    const w = this.week!
    const cmp = w.versus
      ? `<b>${hoursText(w.problemHours)} with a problem this week</b>, against <b>${hoursText(w.versus.before)} last week</b>.`
      : `<b>${hoursText(w.problemHours)} with a problem this week.</b> Last week: not enough data yet.`
    const hours = (n: { hours: number }): string => hoursText(n.hours)
    const lead = w.worst || w.affected.length > 0
      ? `<div class="es-lead">${w.worst ? `<p><b>Worst moment</b>${escapeHtml(w.worst.when)}. ${escapeHtml(w.worst.title)}.</p>` : ''}${w.affected.length > 0 ? `<p><b>Most affected</b>${w.affected.map((a) => `${escapeHtml(a.name)}, ${hours(a)}: ${escapeHtml(a.what)}`).join('<br>')}</p>` : ''}</div>`
      : `<p class="es-top">Nothing needed a look this week.</p>`
    return `${lead}<div class="es-cmp">${cmp}</div>${w.days.map((d) => this.dayHtml(d)).join('')}<div class="es-legend">${escapeHtml(w.note)}</div>`
  }

  private hotHtml(): string {
    const note = this.weekNote()
    if (note) return note
    const w = this.week!
    if (w.hotspots.length === 0) {
      const short = w.daysWithData < 7 ? ` Based on ${w.daysWithData} of 7 days, so one may still appear as more days are saved.` : ''
      return `<div class="es-top">No important system had repeated problems this week.</div><div class="es-note">A hotspot needs both: problems on 3 or more days (or at least 4 separate times), and an important system, meaning a busy one, one that others depend on, or one that had urgent attention. Systems with one-off problems are in This week.${short}</div>`
    }
    const say = (k: string, v: string): string => `<p><b>${k}</b>${escapeHtml(v)}</p>`
    const rows = w.hotspots.map((h) => {
      const key = `hot:${h.nodeId}`
      return `<details class="es-acc" data-key="${escapeHtml(key)}"${this.opened.has(key) ? ' open' : ''}><summary>${dot(h.dot)}<span class="es-st"><b>${escapeHtml(h.name)}</b><span class="es-where">${h.times} separate ${h.times === 1 ? 'time' : 'times'} on ${h.days} ${h.days === 1 ? 'day' : 'days'}</span></span>` +
        `<span class="es-hrs">${hoursText(h.hours)}</span><span class="es-chev"><span class="mt">Details ▾</span><span class="lt">Hide ▴</span></span></summary>` +
        `<div class="es-more"><div class="es-say">${say('Why it is a hotspot', h.tests)}${say('What kind of problems', h.kinds)}${say('How bad it can be', h.bad)}${h.busy ? say('How busy it is', h.busy) : ''}${say('What to review', h.review)}${say('Week before', h.before)}</div></div></details>`
    }).join('')
    const more = w.hotspotsMore > 0 ? `<div class="es-note">and ${w.hotspotsMore} more ${w.hotspotsMore === 1 ? 'system' : 'systems'} also kept coming back. The day by day list is in This week.</div>` : ''
    return `<div class="es-note">${w.hotspots.length + w.hotspotsMore} of ${w.systemCount} systems kept coming back this week: problems on 3 or more days or at least 4 separate times, and busy, depended on or urgent. Dead letters alone never make a hotspot. Busiest and most often unhealthy first.</div>${rows}${more}<div class="es-legend">${escapeHtml(w.note)} Hours are time with a problem; time with no data is not counted either way.</div>`
  }
}
