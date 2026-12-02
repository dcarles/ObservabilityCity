// The "This week" and "Hotspots" tabs of the executive summary, as pure functions: the server's week of one pillar (stretches of problems and the times the history has frames for, read from the day
// index) in, days and systems out. Hours are frames times the frame length. Nothing here guesses: a time with no frame is "no data", never good news, and a week the history does not hold says so.
// The tabs show no percentages and no level words, only a dot: green, amber, or red for urgent attention, grey for no data.

import type { PillarWeekSnapshot, WeekStretchSnapshot } from '../types'
import { formatAge, formatCount, formatMs, formatWait } from '../visuals'

export type Dot = 'g' | 'a' | 'r' | 'n'

/** One stretch of one problem inside one day. */
export interface StretchRow {
  type: 'stretch'
  nodeId: string
  name: string
  /** What was wrong, in a few words ("errors", "a job is overdue"). */
  what: string
  dot: Dot
  hours: number
  /** "09:00 to 10:00", or "all day". */
  when: string
  /** "peak 33% at 14:20, started at 3%, ended at 5%"; null when the problem has no figure. */
  figure: string | null
  /** The tenant, container, queue or job it was mostly about. */
  who: string | null
}

/** A time inside a day with no frames in the history. */
export interface GapRow { type: 'gap'; when: string; hours: number }

export interface DayView {
  /** "Tue 1 Dec". */
  label: string
  dot: Dot
  hasData: boolean
  /** Hours with a problem (any), 0 when none. */
  hours: number
  /** "Scheduler 2 h · Orders API 1 h", or "Nothing to look at", or "No data yet". */
  summary: string
  rows: (StretchRow | GapRow)[]
}

/** One time a system went wrong: "Tue 1 Dec 09:00 to 10:00", for how long, what, its peak and who was worst. */
export interface Occasion { when: string; hours: number; what: string; dot: Dot; figure: string | null; who: string | null }

export interface HotspotRow {
  nodeId: string
  name: string
  dot: Dot
  hours: number
  /** How many separate times it went wrong. */
  times: number
  /** Each time it went wrong, newest first (at most eight; `more` says how many were left out). */
  occasions: Occasion[]
  more: number
  /** What it was, in a few words, with the figure ("throttled up to 55%, mostly Tenant B"). */
  summary: string
  /** "3 h last week", "none last week", or "not enough data yet" while last week is not covered enough to compare. */
  before: string
}

export interface WeekView {
  /** False when the history holds nothing for this yet. */
  available: boolean
  days: DayView[]
  /** How many of the seven days have any data. */
  daysWithData: number
  /** "Scheduler had a problem for 48 hours. Orders API ..." */
  top: string
  problemHours: number
  /** The comparison with last week, or null while last week is not ready. */
  versus: { before: number } | null
  /** Systems that had a problem, and how many the pillar has. */
  systemsAffected: number
  systemCount: number
  hotspots: HotspotRow[]
  note: string
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const HOUR = 3_600_000
const hhmm = (ms: number): string => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }

/** "2 h", "1.5 h", "40 min". */
export function hoursText(h: number): string {
  if (h <= 0) return '0 h'
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`
  const r = Math.round(h * 10) / 10
  return `${Number.isInteger(r) ? r : r.toFixed(1)} h`
}

type Span = [number, number]

function merge(spans: readonly Span[]): Span[] {
  const out: Span[] = []
  for (const s of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1]
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1])
    else out.push([s[0], s[1]])
  }
  return out
}
const total = (spans: readonly Span[]): number => spans.reduce((t, s) => t + (s[1] - s[0]), 0)
const clip = (s: Span, a: number, b: number): Span | null => { const from = Math.max(s[0], a), to = Math.min(s[1], b); return to > from ? [from, to] : null }

const WHAT: Record<string, string> = {
  down: 'not responding', missing: 'not found in the cloud', nodata: 'no recent reading', instances: 'some copies not responding', errors: 'errors', throttled: 'turning requests away',
  capacity: 'capacity nearly used', cpu: 'processing power nearly used', memory: 'memory nearly used', wait: 'messages waiting too long', oldest: 'messages waiting too long', count: 'messages waiting',
  slow: 'slow answers', job: 'a scheduled job is late or failed', deadLetters: 'dead letters', other: 'outside its limits',
}

/** The figure of a stretch in its own unit. */
function figureText(kind: string, v: number): string {
  switch (kind) {
    case 'errors': case 'throttled': case 'capacity': case 'cpu': case 'memory': return `${v >= 0.1 ? Math.round(v * 100) : (v * 100).toFixed(1).replace(/\.0$/, '')}%`
    case 'wait': return formatWait(v)
    case 'oldest': return formatAge(v)
    case 'slow': return formatMs(v)
    case 'instances': return `${formatCount(v)} ${v === 1 ? 'copy' : 'copies'} down`
    case 'count': return `${formatCount(v)} waiting`
    default: return formatCount(v)
  }
}

const hasFigure = (kind: string): boolean => !['down', 'missing', 'nodata', 'job', 'other'].includes(kind)

/** "peak 33% at 14:20, started at 3%, ended at 5%". */
export function rangeText(s: Pick<WeekStretchSnapshot, 'kind' | 'first' | 'peak' | 'peakAt' | 'last'>): string | null {
  if (!hasFigure(s.kind) || s.peak == null) return null
  const peak = `peak ${figureText(s.kind, s.peak)}${s.peakAt ? ` at ${hhmm(Date.parse(s.peakAt))}` : ''}`
  const flat = s.first === s.peak && s.last === s.peak
  if (flat || s.first == null || s.last == null) return peak
  return `${peak}, started at ${figureText(s.kind, s.first)}, ended at ${figureText(s.kind, s.last)}`
}

const dotOf = (level: number): Dot => (level === 1 ? 'r' : 'a')
const worst = (a: Dot, b: Dot): Dot => (a === 'r' || b === 'r' ? 'r' : a === 'a' || b === 'a' ? 'a' : a === 'g' ? b : a)

/** The seven local days ending today, newest first, with every stretch cut to the day and every time with no frames shown as no data. */
export function weekView(week: PillarWeekSnapshot | null, now: Date = new Date()): WeekView {
  const empty: WeekView = { available: false, days: [], daysWithData: 0, top: '', problemHours: 0, versus: null, systemsAffected: 0, systemCount: week?.systemCount ?? 0, hotspots: [], note: 'No saved history yet.' }
  if (!week || !week.available || week.runs.length === 0) return empty
  const slot = week.intervalMinutes * 60_000
  const nowMs = now.getTime()
  const ready: Span[] = merge(week.runs.filter((r) => r.ready).map((r): Span => [Date.parse(r.from), Date.parse(r.to)]))
  const stretches = week.stretches.map((s) => ({ s, span: [Date.parse(s.from), Date.parse(s.to)] as Span }))

  const days: DayView[] = []
  const nodeSpans = new Map<string, Span[]>()
  const nodeKinds = new Map<string, Map<string, { s: WeekStretchSnapshot; times: number }>>()
  let all: Span[] = []
  for (let i = 0; i < 7; i++) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
    const a = start.getTime()
    const b = Math.min(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i + 1).getTime(), nowMs)
    const label = `${WEEKDAY[start.getDay()]} ${start.getDate()} ${MONTH[start.getMonth()]}`
    const covered = ready.map((r) => clip(r, a, b)).filter((x): x is Span => x !== null)
    if (covered.length === 0) { days.push({ label, dot: 'n', hasData: false, hours: 0, summary: 'No data yet', rows: [] }); continue }
    // the gaps: the parts of the day with no frame (a short wobble at the very end of today is only the next frame not having arrived)
    const gaps: Span[] = []
    let at = a
    for (const c of covered) { if (c[0] - at > 3 * slot) gaps.push([at, c[0]]); at = c[1] }
    if (b - at > 3 * slot) gaps.push([at, b])
    const rows: (StretchRow | GapRow)[] = []
    const mine: { row: StretchRow; from: number }[] = []
    let dot: Dot = 'g'
    const daySpans: Span[] = []
    for (const { s, span } of stretches) {
      const cut = clip(span, a, b)
      if (!cut) continue
      const d = dotOf(s.level)
      dot = worst(dot, d)
      daySpans.push(cut)
      const spans = nodeSpans.get(s.nodeId) ?? []
      spans.push(cut)
      nodeSpans.set(s.nodeId, spans)
      const row: StretchRow = {
        type: 'stretch', nodeId: s.nodeId, name: s.name, what: WHAT[s.kind] ?? s.kind, dot: d, hours: (cut[1] - cut[0]) / HOUR,
        when: cut[0] === a && cut[1] >= b ? 'all day' : `${hhmm(cut[0])} to ${cut[1] >= a + 86_400_000 - 60_000 ? '24:00' : hhmm(cut[1])}`,
        figure: rangeText(s), who: s.who ?? null,
      }
      mine.push({ row, from: cut[0] })
    }
    all = all.concat(daySpans)
    const timeline: { at: number; row: StretchRow | GapRow }[] = [
      ...mine.map((m) => ({ at: m.from, row: m.row as StretchRow | GapRow })),
      ...gaps.map((g) => ({ at: g[0], row: { type: 'gap', when: `${hhmm(g[0])} to ${g[1] >= a + 86_400_000 - 60_000 ? '24:00' : hhmm(g[1])}`, hours: (g[1] - g[0]) / HOUR } as StretchRow | GapRow })),
    ].sort((x, y) => x.at - y.at)
    rows.push(...timeline.map((t) => t.row))
    // per system, the day's hours: a system with several stretches counts its time once
    const byNode = new Map<string, Span[]>()
    for (const m of mine) byNode.set(m.row.nodeId, [...(byNode.get(m.row.nodeId) ?? []), [m.from, m.from + m.row.hours * HOUR]])
    const names = new Map(mine.map((m) => [m.row.nodeId, m.row.name]))
    const parts = [...byNode].map(([id, sp]) => ({ name: names.get(id)!, h: total(merge(sp)) / HOUR })).sort((x, y) => y.h - x.h)
    const gapText = gaps.length > 0 ? `no data ${hoursText(total(gaps) / HOUR)}` : ''
    const summary = [parts.length === 0 ? 'Nothing to look at' : parts.map((p) => `${p.name} ${hoursText(p.h)}`).join(' · '), gapText].filter(Boolean).join(' · ')
    days.push({ label, dot, hasData: true, hours: total(merge(daySpans)) / HOUR, summary, rows })
  }

  // the systems over the week
  for (const { s } of stretches) {
    const kinds = nodeKinds.get(s.nodeId) ?? new Map()
    const k = kinds.get(s.kind) ?? { s, times: 0 }
    k.times++
    if ((s.peak ?? 0) > (k.s.peak ?? 0) || s.level < k.s.level) k.s = s
    kinds.set(s.kind, k)
    nodeKinds.set(s.nodeId, kinds)
  }
  const previous = week.previous
  const weekCovered = total(ready.map((r) => clip(r, nowMs - 7 * 86_400_000, nowMs)).filter((x): x is Span => x !== null)) / HOUR
  // last week can be compared once its history is there: at least as much of it as of this week (less would make this week look worse than it was)
  const comparable = previous != null && previous.coveredHours >= weekCovered * 0.9
  const before = new Map((previous?.byNode ?? []).map((n) => [n.nodeId, n.hours]))
  const hotspots: HotspotRow[] = [...nodeSpans].map(([id, sp]): HotspotRow => {
    const kinds = [...(nodeKinds.get(id) ?? new Map<string, { s: WeekStretchSnapshot; times: number }>()).values()]
    const top = [...kinds].sort((x, y) => x.s.level - y.s.level || (y.s.peak ?? 0) - (x.s.peak ?? 0))[0]
    const level = Math.min(...kinds.map((k) => k.s.level))
    const range = top && hasFigure(top.s.kind) && top.s.peak != null ? ` up to ${figureText(top.s.kind, top.s.peak)}` : ''
    const who = top?.s.who ? `, mostly ${top.s.who}` : ''
    const h = total(merge(sp)) / HOUR
    const mine = stretches.filter((x) => x.s.nodeId === id).sort((x, y) => y.span[0] - x.span[0])
    const occasions = mine.slice(0, 8).map(({ s: st, span }): Occasion => {
      const d = new Date(span[0])
      return { when: `${WEEKDAY[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]} ${hhmm(span[0])} to ${hhmm(span[1])}`, hours: (span[1] - span[0]) / HOUR, what: WHAT[st.kind] ?? st.kind, dot: dotOf(st.level), figure: rangeText(st), who: st.who ?? null }
    })
    return {
      occasions, more: Math.max(0, mine.length - occasions.length),
      nodeId: id, name: top?.s.name ?? id, dot: dotOf(level), hours: h, times: kinds.reduce((t, k) => t + k.times, 0),
      summary: `${WHAT[top?.s.kind ?? ''] ?? ''}${range}${who}`.trim(),
      before: comparable ? (before.get(id) ? `${hoursText(before.get(id)!)} last week` : 'none last week') : 'not enough data yet',
    }
  }).sort((x, y) => y.hours - x.hours || x.name.localeCompare(y.name))

  const problemHours = total(merge(all)) / HOUR
  const lead = hotspots.slice(0, 2).map((h) => `${h.name} had a problem for ${hoursText(h.hours)}.`).join(' ')
  const daysWithData = days.filter((d) => d.hasData).length
  return {
    available: true, days, daysWithData, top: hotspots.length === 0 ? 'Nothing needed a look this week.' : lead, problemHours,
    versus: comparable ? { before: previous!.problemHours } : null, systemsAffected: hotspots.length, systemCount: week.systemCount, hotspots,
    note: daysWithData < 7 ? `Based on ${daysWithData} of 7 days: the saved history does not go back further.` : `From the saved history, every ${week.intervalMinutes} minutes.`,
  }
}
