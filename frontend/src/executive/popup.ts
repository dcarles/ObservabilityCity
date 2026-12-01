// The executive summary: one window over any view that says, for one pillar, what is wrong in plain words, how serious it is, whether it is getting worse, how the week went and which
// systems were in trouble most. Opened from a button in the dashboard, a button in the architecture view and the sign over the island's road in the town. The words come from
// problems.ts (the same lines that colour the buildings) and the week from the saved history; nothing here asks an AI.

import './executive.css'
import { escapeHtml } from '../picker'
import type { PillarWeekSnapshot, Snapshot } from '../types'
import { problemsOf, severityOf, SEVERITY_WORD, trendText, EXECUTIVE_SUMMARY, type Problem, type Severity } from './problems'
import { weekView, type WeekView } from './week'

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

const DOT: Record<string, string> = { down: 'bad', red: 'bad', amber: 'warn', ok: 'ok' }
const ARROW = { rising: ['▲', 'up', 'Getting worse'], steady: ['▬', 'flat', 'Steady'], falling: ['▼', 'down', 'Getting better'] } as const
const hours = (h: number): string => `${h} ${h === 1 ? 'hour' : 'hours'}`

/** The counts line of the head: "1 urgent, 2 need attention, 1 to watch", or the good news. */
export function verdictText(problems: readonly { level: Problem['level'] }[], sev: readonly Severity[]): string {
  if (problems.length === 0) return 'All systems go. Nothing is amber or red.'
  const n = (s: Severity): number => sev.filter((x) => x === s).length
  const parts = [n('urgent') ? `${n('urgent')} urgent` : '', n('attention') ? `${n('attention')} ${n('attention') === 1 ? 'needs' : 'need'} attention` : '', n('watch') ? `${n('watch')} to watch` : ''].filter(Boolean)
  return `${parts.join(', ')}.`
}

function gauge(p: Problem): string {
  if (p.value == null || p.amberLine == null || p.redLine == null || p.redLine <= p.amberLine) return ''
  const max = Math.max(p.redLine * 1.25, p.value * 1.05)
  const at = (v: number): number => Math.max(0, Math.min(100, (v / max) * 100))
  return `<div class="es-gauge" aria-hidden="true"><div class="es-track" style="--a:${at(p.amberLine).toFixed(1)}%;--r:${at(p.redLine).toFixed(1)}%"><i style="left:${at(p.value).toFixed(1)}%"></i></div><div class="es-scale"><span>fine</span><span>amber</span><span>red</span></div></div>`
}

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
  read(): { tab: Tab; problems: { key: string; headline: string; severity: Severity; trend: string | null }[]; verdict: string; sign: string } {
    return {
      tab: this.tab,
      problems: this.problems.map((p) => ({ key: p.key, headline: p.headline, severity: severityOf(p), trend: p.trend })),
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
    this.weekState = 'loading'
    this.draw()
    try {
      const r = await fetch(`/api/history/week?${[this.opt.query, `pillar=${encodeURIComponent(this.opt.pillarId)}`].filter(Boolean).join('&')}`)
      if (!r.ok) throw new Error(String(r.status))
      this.week = weekView((await r.json()) as PillarWeekSnapshot)
      this.weekState = 'idle'
    } catch {
      this.weekState = 'failed'
    }
    this.draw()
  }

  private draw(force = false): void {
    const win = this.el?.querySelector<HTMLElement>('#exec-summary')
    if (!win) return
    const sev = this.problems.map(severityOf)
    const key = JSON.stringify([this.tab, this.problems.map((p) => [p.key, p.headline, p.trend, p.redIn]), this.week, this.weekState])
    if (!force && key === this.lastKey) return
    this.lastKey = key
    const level = this.problems[0]?.level ?? 'ok'
    const week = this.week
    const tabs: [Tab, string, string][] = [
      ['now', 'Now', `<span class="es-pill ${this.problems.length ? 'warn' : 'ok'}">${this.problems.length}</span>`],
      ['week', 'This week', week?.healthyPct != null ? `<span class="es-pill ${week.healthyPct >= 99 ? 'ok' : week.healthyPct >= 95 ? 'warn' : 'bad'}">${week.healthyPct}%</span>` : ''],
      ['hot', 'Hotspots', week?.available ? `<span class="es-pill">${week.hotspots.length}</span>` : ''],
    ]
    win.innerHTML = `<div class="es-head"><span class="es-dot ${DOT[level]}"></span><div class="es-txt"><small>${EXECUTIVE_SUMMARY}</small><h2>${escapeHtml(this.opt.pillarName)}</h2><p class="es-verdict">${escapeHtml(verdictText(this.problems, sev))}</p></div>` +
      `<button class="es-close" data-es-close aria-label="Close">✕</button></div>` +
      `<div class="es-tabs" role="tablist">${tabs.map(([id, label, pill]) => `<button class="es-tab" role="tab" data-es-tab="${id}" aria-selected="${this.tab === id}">${label} ${pill}</button>`).join('')}</div>` +
      `<div class="es-body">${this.tab === 'now' ? this.nowHtml() : this.tab === 'week' ? this.weekHtml() : this.hotHtml()}</div>`
    // keep the place in the list when the words change under a person who is reading
  }

  private nowHtml(): string {
    if (this.problems.length === 0) return '<div class="es-note">Nothing to explain right now. This week and Hotspots show how it has behaved.</div>'
    const rows = this.problems.map((p, i) => {
      const sev = severityOf(p)
      const [arrow, cls, word] = p.trend ? ARROW[p.trend] : ['', '', '']
      const open = this.opened.has(p.key) || (this.opened.size === 0 && i === 0 && sev !== 'watch')
      const trend = trendText(p)
      return `<details class="es-acc" data-key="${escapeHtml(p.key)}"${open ? ' open' : ''}><summary><span class="es-sev ${sev}">${SEVERITY_WORD[sev]}</span>` +
        `<span class="es-st"><b>${escapeHtml(p.headline)}</b><span class="es-where">${escapeHtml(p.figures)}</span></span>` +
        `${p.trend ? `<span class="es-tr ${cls}">${arrow} ${word}</span>` : ''}` +
        `<span class="es-chev"><span class="mt">What does this mean? ▾</span><span class="lt">Hide ▴</span></span></summary>` +
        `<div class="es-item"><div class="es-say"><p><b>What this means</b>${escapeHtml(p.meaning)}</p>` +
        `<p><b>Is it a problem now?</b>${escapeHtml(p.level === 'down' ? 'Yes. It is not working.' : p.level === 'red' ? 'Yes. It is past its red line.' : severityNow(p))}</p>` +
        `<p><b>If it gets worse</b>${escapeHtml(p.ifWorse)}${trend ? ` ${escapeHtml(trend)}` : ''}</p>` +
        `${this.opt.go ? `<p><button class="es-link" data-es-go="${escapeHtml(p.nodeId)}">Open ${escapeHtml(p.name)} ›</button></p>` : ''}</div>` +
        `<div>${gauge(p)}${p.dependents > 0 ? `<div class="es-how">${p.dependents} other ${p.dependents === 1 ? 'system depends' : 'systems depend'} on it.</div>` : ''}</div></div></details>`
    }).join('')
    return `<div class="es-ask">Click a row, or its blue button, to see what it means, whether it is a problem now and what happens if it gets worse.</div>${rows}` +
      '<div class="es-legend"><b>How to read this</b><ul><li>Watch: amber, but early and not getting worse.</li><li>Needs attention: rising, well into amber, or messages parked.</li><li>Urgent: down, or past the red line.</li></ul></div>'
  }

  private weekHtml(): string {
    const w = this.week
    if (this.weekState === 'loading' || (w === null && this.weekState === 'idle')) return '<div class="es-note">Reading the saved history…</div>'
    if (this.weekState === 'failed' || !w) return '<div class="es-note">The week could not be read. Try again in a moment.</div>'
    if (!w.available) return `<div class="es-note">${escapeHtml(w.note)}</div>`
    const d = w.delta
    const tone = w.healthyPct! >= 99 ? 'ok' : w.healthyPct! >= 95 ? 'warn' : 'bad'
    const worst = w.worst ? `<div><b>Worst moment</b><br>${escapeHtml(w.worst.when)}${w.worst.systems.length ? `<br><span class="es-where">${escapeHtml(w.worst.systems.join(', '))} not healthy</span>` : ''}</div>` : '<div><b>Worst moment</b><br>Nothing was ever amber or red this week.</div>'
    const often = w.hotspots.length > 0 ? `<div><b>Most often affected</b><br>${w.hotspots.slice(0, 3).map((h) => `${escapeHtml(h.name)} <span class="es-where">${hours(h.hours)}</span>`).join('<br>')}</div>` : ''
    return `<div class="es-rep"><h3><span class="es-pill ${tone}">${w.healthyPct}% healthy time</span>${d == null ? '' : `<span class="${d >= 0 ? 'down' : 'up'} es-delta">${d >= 0 ? '▲' : '▼'} ${Math.abs(d)} points vs last week</span>`}</h3>` +
      `<div class="es-days">${w.days.map((x) => `<div class="${x.cls}">${x.label}<b>${x.pct == null ? '–' : `${x.pct}%`}</b></div>`).join('')}</div>` +
      `<div class="es-cols">${worst}${often}</div></div><div class="es-legend">${escapeHtml(w.note)}</div>`
  }

  private hotHtml(): string {
    const w = this.week
    if (this.weekState === 'loading' || (w === null && this.weekState === 'idle')) return '<div class="es-note">Reading the saved history…</div>'
    if (this.weekState === 'failed' || !w) return '<div class="es-note">The week could not be read. Try again in a moment.</div>'
    if (!w.available) return `<div class="es-note">${escapeHtml(w.note)}</div>`
    if (w.hotspots.length === 0) return '<div class="es-note">No system was in trouble this week.</div>'
    const top = Math.max(...w.hotspots.map((h) => h.busy), 1)
    const rows = w.hotspots.map((h, i) => `<tr><td class="n">${i + 1}</td><td><b>${escapeHtml(h.name)}</b></td>` +
      `<td><div class="es-hb"><i style="width:${(h.busy / top) * 100}%"></i></div><span class="es-where">${h.busy} requests/s</span></td>` +
      `<td><div class="es-hb u"><i style="width:${Math.min(100, h.share * 3)}%"></i></div><span class="es-where">${hours(h.hours)}, ${h.share}% of the week${h.episodes > 1 ? `, ${h.episodes} separate times` : ''}</span></td>` +
      `<td>${h.reason ? escapeHtml(h.reason) : '–'}</td>` +
      `<td class="${h.versus === 'worse' ? 'up' : h.versus === 'better' ? 'down' : 'flat'}">${h.versus === 'worse' ? '▲ worse' : h.versus === 'better' ? '▼ better' : h.versus === 'same' ? '▬ the same' : '–'}</td></tr>`).join('')
    return `<div class="es-tablewrap"><table><thead><tr><th>#</th><th>Service</th><th>Busy</th><th>Not healthy</th><th>Latest reason</th><th>vs last week</th></tr></thead><tbody>${rows}</tbody></table></div>` +
      '<div class="es-legend">This pillar’s services only, the ones in trouble most over the last 7 days. A busy service in trouble costs more than a quiet one, so look at both columns.</div>'
  }
}

/** "Is it a problem now?" for an amber problem: honest about how early it is. */
function severityNow(p: Problem): string {
  const sev = severityOf(p)
  if (p.kind === 'deadLetters') return 'Not by itself: nothing is down. But that work has not happened until someone deals with it.'
  if (sev === 'attention') return 'It is getting there. It is past its amber line and close to, or heading for, the red line.'
  return 'Probably not yet. It is past its amber line, which is an early warning, and it is not getting worse.'
}
