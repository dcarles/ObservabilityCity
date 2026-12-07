// The "This week" and "Hotspots" tabs of the executive summary, as pure functions: the server's week of one pillar (stretches of problems and the times the history has frames for, read from the day
// index) in, days and systems out. Hours are frames times the frame length. Nothing here guesses: a time with no frame is "no data", never good news, and a week the history does not hold says so.
// The tabs show no percentages and no level words, only a dot: green, amber, or red for urgent attention, grey for no data.

import type { PillarWeekSnapshot, Snapshot, WeekStretchSnapshot } from '../types'
import { callerCounts } from './problems'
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
  /** The kind of problem, and the plain words about it: a title (past tense, with the peak), what it meant and what to review with the team. */
  kind: string
  title: string
  meant: string
  review: string
  /** Names this stretch inside its day (the system, the kind, the level and when it began), so a picture can point at it. */
  key: string
  /** Names the whole problem, however many days it ran over, so a problem that continues past midnight counts once. */
  stretchId: string
  /** Where it sits in its day, from 0 (midnight) to 1 (the next midnight). */
  x0: number
  x1: number
}

/** A time inside a day with no frames in the history. */
export interface GapRow { type: 'gap'; when: string; hours: number; x0: number; x1: number }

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
  /** Today is not over: the part of the day that has not happened yet is left empty. */
  today: boolean
  /** How much of the day has happened, from 0 to 1 (1 for every day but today). */
  end: number
}

/** A system that kept coming back: it had problems on several days or many separate times, and it matters (busy, depended on or urgent). Dead letters never make one. */
export interface HotspotRow {
  nodeId: string
  name: string
  dot: Dot
  hours: number
  /** How many separate times it went wrong, and on how many days. */
  times: number
  days: number
  /** "It kept coming back: problems on 4 days, 8 separate times. And it matters: ...". */
  tests: string
  /** The kinds of problem it had, most often first, in plain words ("turning requests away"). */
  kindList: string[]
  /** How many of its times reached urgent attention. */
  urgent: number
  /** "~840 req/s" or "~16 msg/s" and "12 systems depend on it", or null when the live numbers are not known. */
  rate: string | null
  callers: string | null
  /** The worst time, in one line: "Sun 29 Nov at 02:40: messages waiting too long up to 33 min, mostly queue-a". */
  worstLine: string
  review: string
  /** "3 h last week", "none last week", or "not enough data yet" while last week is not covered enough to compare. */
  before: string
  /** Last week's hours of this system, or null while last week cannot be compared. */
  beforeHours: number | null
  /** The seven days, oldest first: the weekday, its full label, whether it had problems of this system and for how long. */
  strip: { day: string; label: string; dot: Dot; hours: number }[]
}

/** The numbers the live snapshot adds: how much traffic each system of the pillar has (requests or messages a second) and how many systems call each one. */
export interface WeekContext {
  traffic: ReadonlyMap<string, { rps: number; mps: number }>
  /** The busiest third of the pillar's systems that have any traffic. */
  busy: ReadonlySet<string>
  callers: ReadonlyMap<string, number>
}

export function weekContext(s: Snapshot | null, groupId: string): WeekContext | null {
  const g = s?.groups.find((x) => x.id === groupId)
  if (!s || !g) return null
  const traffic = new Map<string, { rps: number; mps: number }>()
  for (const n of g.nodes) traffic.set(n.id, { rps: n.requestsPerSecond ?? 0, mps: (n.queues ?? []).reduce((t, q) => t + (q.outPerSecond ?? 0), 0) })
  const ranked = [...traffic].map(([id, t]) => ({ id, v: Math.max(t.rps, t.mps) })).filter((x) => x.v > 0).sort((x, y) => y.v - x.v)
  return { traffic, busy: new Set(ranked.slice(0, Math.ceil(ranked.length / 3)).map((x) => x.id)), callers: callerCounts(s) }
}

export interface WeekView {
  /** False when the history holds nothing for this yet. */
  available: boolean
  days: DayView[]
  /** How many of the seven days have any data. */
  daysWithData: number
  /** The worst time of the week (not dead letters): "Tue 1 Dec, 14:00 to 15:00", with what it was; null when nothing went wrong. */
  worst: { when: string; title: string; key: string } | null
  /** The systems with most hours with a problem (at most three, not dead letters) and what was wrong. */
  affected: { nodeId: string; name: string; hours: number; redHours: number; what: string }[]
  /** Every system that had a problem this week (not dead letters), most hours first. */
  systems: { nodeId: string; name: string; dot: Dot }[]
  problemHours: number
  /** The comparison with last week, or null while last week is not ready. */
  versus: { before: number } | null
  /** The pillar's system count, and the hotspots (at most five; `hotspotsMore` more also qualified). */
  systemCount: number
  hotspots: HotspotRow[]
  hotspotsMore: number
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

/** One half hour of a day with a problem in it: the week picture is one bar a day made of these. It is red only when something urgent happened in that half hour, and the problems that touch it are listed when it is clicked. */
export interface DayStep { step: number; x0: number; x1: number; rows: StretchRow[]; dot: Dot }
export const STEPS_A_DAY = 48
export function dayStepsOf(rows: readonly StretchRow[]): DayStep[] {
  const out: DayStep[] = []
  for (let step = 0; step < STEPS_A_DAY; step++) {
    const x0 = step / STEPS_A_DAY, x1 = (step + 1) / STEPS_A_DAY
    const here = rows.filter((r) => r.x0 < x1 && r.x1 > x0)
    if (here.length > 0) out.push({ step, x0, x1, rows: here, dot: here.some((r) => r.dot === 'r') ? 'r' : 'a' })
  }
  return out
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

/** The type of problem a person picks in the week's filter: plain words for what went wrong, several kinds of the same sort sharing one. */
const TYPE: Record<string, string> = {
  down: 'System down', missing: 'System down', nodata: 'No recent reading', instances: 'Some copies not responding', errors: 'High error rate', throttled: 'Database throttling',
  capacity: 'Capacity nearly used', cpu: 'High CPU', memory: 'High memory', wait: 'Messages waiting too long', oldest: 'Messages waiting too long', count: 'Messages waiting',
  slow: 'Slow answers', job: 'Scheduled job late or failed', deadLetters: 'Dead letters', other: 'Outside its limits',
}
export const typeOf = (kind: string): string => TYPE[kind] ?? 'Outside its limits'

/**
 * The two lists of the week's filter, which narrow each other: the systems that had the chosen type of problem and the types the chosen system had (with how many problems each has in
 * the other's choice). Neither list is cut by its own choice, so a person can switch to another.
 */
export function weekFilters(rows: readonly StretchRow[], systems: readonly { nodeId: string; name: string; dot: Dot }[], system: string | null, type: string | null): {
  systems: { nodeId: string; name: string; dot: Dot; count: number }[]
  types: { type: string; count: number }[]
} {
  // a problem that ran over several days is one problem, however many day rows it has
  const types = new Map<string, Set<string>>()
  for (const r of rows) if (!system || r.nodeId === system) types.set(typeOf(r.kind), (types.get(typeOf(r.kind)) ?? new Set<string>()).add(r.stretchId))
  const byNode = new Map<string, Set<string>>()
  for (const r of rows) if (!type || typeOf(r.kind) === type) byNode.set(r.nodeId, (byNode.get(r.nodeId) ?? new Set<string>()).add(r.stretchId))
  return {
    systems: systems.filter((x) => byNode.has(x.nodeId)).map((x) => ({ ...x, count: byNode.get(x.nodeId)!.size })).sort((x, y) => x.name.localeCompare(y.name)),
    types: [...types].map(([t, ids]) => ({ type: t, count: ids.size })).sort((x, y) => x.type.localeCompare(y.type)),
  }
}

/** How many separate problems the rows are: one for each problem, however many days it ran over. */
export const problemCount = (rows: readonly Pick<StretchRow, 'stretchId'>[]): number => new Set(rows.map((r) => r.stretchId)).size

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

const R_ERR = 'Review with the team what caused the errors, whether anyone was affected and what is being done about it.'
const R_LOAD = 'Review with the team what was behind the load, whether anything was affected and whether it needs more capacity.'
const R_WAIT = 'Review with the team whether the delay mattered. It usually clears when the workers catch up.'
interface Story { head: (name: string, fig: string | null) => string; meant: string; review: string }
/** Each kind of problem in the past tense, in the same plain words as the Now tab: a title, what it meant and what to review with the team. */
const STORY: Record<string, Story> = {
  down: { head: (n) => `${n} was down`, meant: 'It was not responding, so anything that depends on it could not use it.', review: 'Review with the team what caused it, how long it lasted and whether anything was affected.' },
  missing: { head: (n) => `${n} could not be found in the cloud`, meant: 'The cloud had no resource of this name, so nothing about it could be checked.', review: 'Review with the team whether it should exist and where it went.' },
  nodata: { head: (n) => `${n} was not reporting`, meant: 'Its last reading was too old to trust. It may have been fine, but nobody could tell.', review: 'Review with the team whether it is expected to report and why it went quiet.' },
  instances: { head: (n) => `${n} had some copies not responding`, meant: 'It kept answering, but with less capacity than normal, so it had less room for a busy period.', review: 'Review with the team why some copies stopped responding.' },
  errors: { head: (n, f) => `${n} was failing${f ? ` up to ${f} of` : ''} its requests`, meant: 'Some of its requests failed. Callers often try again, so the effect may have been small.', review: R_ERR },
  throttled: { head: (n, f) => `${n} was rejecting${f ? ` up to ${f} of` : ''} requests`, meant: 'It could not keep up with what was asked of it, so it turned some requests away. Callers usually try again.', review: R_LOAD },
  capacity: { head: (n, f) => `${n} was close to the most it is set up to handle${f ? `, up to ${f}` : ''}`, meant: 'It worked, but there was little room left for a busy moment.', review: 'Review with the team whether this is expected and whether more capacity is planned.' },
  cpu: { head: (n, f) => `${n} was working very hard${f ? `, up to ${f} of its processing power` : ''}`, meant: 'It worked, but there was little room left for a busy moment.', review: 'Review with the team whether this is expected and whether more capacity is planned.' },
  memory: { head: (n, f) => `${n} was using nearly all its memory${f ? `, up to ${f}` : ''}`, meant: 'It worked, but there was little room left for a busy moment.', review: 'Review with the team whether this is expected and whether more capacity is planned.' },
  wait: { head: (n, f) => `${n} was processing messages slower than normal${f ? `, up to ${f} of waiting` : ''}`, meant: 'Work waited longer than normal to be picked up. Nothing was lost.', review: R_WAIT },
  oldest: { head: (n, f) => `${n} was processing messages slower than normal${f ? `, the oldest waited ${f}` : ''}`, meant: 'Work waited longer than normal to be picked up. Nothing was lost.', review: R_WAIT },
  count: { head: (n, f) => `${n} had ${f ?? 'many messages waiting'} to be processed`, meant: 'More work was waiting than usual. If the workers kept up, this cleared by itself.', review: 'Usually clears by itself. If it did not, review with the team what held the work up.' },
  slow: { head: (n, f) => `${n} was slower than promised${f ? `: answers took up to ${f}` : ''}`, meant: 'It answered, but slowly, slower than the limit set for it.', review: 'Review with the team why it was slow and whether anyone noticed.' },
  job: { head: (n) => `${n} had a scheduled job that failed or did not run on time`, meant: 'What the job does (reports, clean-ups, batches) did not happen.', review: 'Review with the team why the job did not complete and whether it needs to run again.' },
  deadLetters: { head: (n, f) => `${n} had${f ? ` up to ${f}` : ''} dead letters`, meant: 'Dead letters (DLQ) are messages that failed again and again and were parked. That work was not done until someone reviewed them and sent them again.', review: 'Review with the team what caused these messages to fail and what is needed to replay them.' },
  other: { head: (n) => `${n} was running outside its limits`, meant: 'One of its readings was past the line set for it.', review: 'Review with the team what was behind it.' },
}
const storyOf = (s: Pick<WeekStretchSnapshot, 'kind' | 'name' | 'peak'>): Story & { title: string } => {
  const st = STORY[s.kind] ?? STORY.other
  return { ...st, title: st.head(s.name, hasFigure(s.kind) && s.peak != null ? figureText(s.kind, s.peak) : null) }
}

/** A problem that can make a hotspot: urgent or worth checking, and not dead letters (messages that fail say little about the system itself). */
const counts = (s: Pick<WeekStretchSnapshot, 'level' | 'kind'>): boolean => s.level <= 2 && s.kind !== 'deadLetters'
const plural = (n: number, one: string, many = `${one}s`): string => `${formatCount(n)} ${n === 1 ? one : many}`
const joinWords = (xs: string[]): string => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const dayText = (ms: number): string => { const d = new Date(ms); return `${WEEKDAY[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]}` }

const dotOf = (level: number): Dot => (level === 1 ? 'r' : 'a')
const worst = (a: Dot, b: Dot): Dot => (a === 'r' || b === 'r' ? 'r' : a === 'a' || b === 'a' ? 'a' : a === 'g' ? b : a)

/** The seven local days ending today, newest first, with every stretch cut to the day and every time with no frames shown as no data. */
export function weekView(week: PillarWeekSnapshot | null, now: Date = new Date(), ctx: WeekContext | null = null): WeekView {
  const empty: WeekView = { available: false, days: [], daysWithData: 0, worst: null, affected: [], systems: [], problemHours: 0, versus: null, systemCount: week?.systemCount ?? 0, hotspots: [], hotspotsMore: 0, note: 'No saved history yet.' }
  if (!week || !week.available || week.runs.length === 0) return empty
  const slot = week.intervalMinutes * 60_000
  const nowMs = now.getTime()
  const ready: Span[] = merge(week.runs.filter((r) => r.ready).map((r): Span => [Date.parse(r.from), Date.parse(r.to)]))
  const stretches = week.stretches.map((s) => ({ s, span: [Date.parse(s.from), Date.parse(s.to)] as Span }))
  // a problem that goes on is one problem: a system's stretches of the same type that overlap or touch share one run, however many levels, kinds of reading or days they were stored in
  const runOf = new Map<(typeof stretches)[number], string>()
  const groups = new Map<string, typeof stretches>()
  for (const x of stretches) groups.set(`${x.s.nodeId}|${typeOf(x.s.kind)}`, [...(groups.get(`${x.s.nodeId}|${typeOf(x.s.kind)}`) ?? []), x])
  for (const [id, list] of groups) {
    let end = -Infinity
    let start = 0
    for (const x of [...list].sort((p, q) => p.span[0] - q.span[0])) {
      if (x.span[0] > end) start = x.span[0]
      end = Math.max(end, x.span[1])
      runOf.set(x, `${id}|${start}`)
    }
  }

  const days: DayView[] = []
  const nodeSpans = new Map<string, Span[]>()
  const nodeDays = new Map<string, Set<number>>()
  // for each system, each day (0 is today): the spans of its problems that count towards a hotspot and the worst dot, for the seven-day strip of its card
  const nodeDayWork = new Map<string, { spans: Span[]; dot: Dot }[]>()
  // what the hotspot card shows: every day the week picture shows for the system (any level, never dead letters), so card and picture tell the same story
  const nodeDayShown = new Map<string, { spans: Span[]; dot: Dot }[]>()
  let all: Span[] = []
  for (let i = 0; i < 7; i++) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
    const a = start.getTime()
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i + 1).getTime()
    const b = Math.min(next, nowMs)
    const frac = (ms: number): number => Math.max(0, Math.min(1, (ms - a) / (next - a)))
    const label = `${WEEKDAY[start.getDay()]} ${start.getDate()} ${MONTH[start.getMonth()]}`
    const covered = ready.map((r) => clip(r, a, b)).filter((x): x is Span => x !== null)
    if (covered.length === 0) { days.push({ label, dot: 'n', hasData: false, hours: 0, summary: 'No data yet', rows: [], today: i === 0, end: frac(b) }); continue }
    // the gaps: the parts of the day with no frame (a short wobble at the very end of today is only the next frame not having arrived)
    const gaps: Span[] = []
    let at = a
    for (const c of covered) { if (c[0] - at > 3 * slot) gaps.push([at, c[0]]); at = c[1] }
    if (b - at > 3 * slot) gaps.push([at, b])
    const rows: (StretchRow | GapRow)[] = []
    const mine: { row: StretchRow; from: number }[] = []
    let dot: Dot = 'g'
    const daySpans: Span[] = []
    for (const entry of stretches) {
      const { s, span } = entry
      const cut = clip(span, a, b)
      if (!cut) continue
      const d = dotOf(s.level)
      dot = worst(dot, d)
      daySpans.push(cut)
      const spans = nodeSpans.get(s.nodeId) ?? []
      spans.push(cut)
      nodeSpans.set(s.nodeId, spans)
      if (s.kind !== 'deadLetters') {
        const shown = nodeDayShown.get(s.nodeId) ?? []
        const seen = shown[i] ?? { spans: [], dot: 'g' as Dot }
        seen.spans.push(cut)
        seen.dot = worst(seen.dot, d)
        shown[i] = seen
        nodeDayShown.set(s.nodeId, shown)
      }
      if (counts(s)) {
        nodeDays.set(s.nodeId, (nodeDays.get(s.nodeId) ?? new Set<number>()).add(i))
        const work = nodeDayWork.get(s.nodeId) ?? []
        const entry = work[i] ?? { spans: [], dot: 'g' as Dot }
        entry.spans.push(cut)
        entry.dot = worst(entry.dot, d)
        work[i] = entry
        nodeDayWork.set(s.nodeId, work)
      }
      const row: StretchRow = {
        type: 'stretch', nodeId: s.nodeId, name: s.name, what: WHAT[s.kind] ?? s.kind, dot: d, hours: (cut[1] - cut[0]) / HOUR,
        when: cut[0] === a && cut[1] >= b ? 'all day' : `${hhmm(cut[0])} to ${cut[1] >= a + 86_400_000 - 60_000 ? '24:00' : hhmm(cut[1])}`,
        figure: rangeText(s), who: s.who ?? null,
        kind: s.kind, title: storyOf(s).title, meant: storyOf(s).meant, review: storyOf(s).review,
        key: `${s.nodeId}|${s.kind}|${s.level}|${cut[0]}`, stretchId: runOf.get(entry)!, x0: frac(cut[0]), x1: frac(cut[1]),
      }
      mine.push({ row, from: cut[0] })
    }
    all = all.concat(daySpans)
    const timeline: { at: number; row: StretchRow | GapRow }[] = [
      ...mine.map((m) => ({ at: m.from, row: m.row as StretchRow | GapRow })),
      ...gaps.map((g) => ({ at: g[0], row: { type: 'gap', when: `${hhmm(g[0])} to ${g[1] >= a + 86_400_000 - 60_000 ? '24:00' : hhmm(g[1])}`, hours: (g[1] - g[0]) / HOUR, x0: frac(g[0]), x1: frac(g[1]) } as StretchRow | GapRow })),
    ].sort((x, y) => x.at - y.at)
    rows.push(...timeline.map((t) => t.row))
    // per system, the day's hours: a system with several stretches counts its time once
    const byNode = new Map<string, Span[]>()
    for (const m of mine) byNode.set(m.row.nodeId, [...(byNode.get(m.row.nodeId) ?? []), [m.from, m.from + m.row.hours * HOUR]])
    const names = new Map(mine.map((m) => [m.row.nodeId, m.row.name]))
    const parts = [...byNode].map(([id, sp]) => ({ name: names.get(id)!, h: total(merge(sp)) / HOUR })).sort((x, y) => y.h - x.h)
    const gapText = gaps.length > 0 ? `no data ${hoursText(total(gaps) / HOUR)}` : ''
    const summary = [parts.length === 0 ? 'Nothing to look at' : parts.map((p) => `${p.name} ${hoursText(p.h)}`).join(' · '), gapText].filter(Boolean).join(' · ')
    days.push({ label, dot, hasData: true, hours: total(merge(daySpans)) / HOUR, summary, rows, today: i === 0, end: frac(b) })
  }

  const previous = week.previous
  const weekCovered = total(ready.map((r) => clip(r, nowMs - 7 * 86_400_000, nowMs)).filter((x): x is Span => x !== null)) / HOUR
  // last week can be compared once its history is there: at least as much of it as of this week (less would make this week look worse than it was)
  const comparable = previous != null && previous.coveredHours >= weekCovered * 0.9
  const before = new Map((previous?.byNode ?? []).map((n) => [n.nodeId, n.hours]))
  const beforeOf = (id: string): string => (comparable ? (before.get(id) ? `${hoursText(before.get(id)!)} last week` : 'none last week') : 'not enough data yet')

  // the worst time and the systems with most hours: dead letters are problems too, so they count here (only the hotspots leave them out)
  const forWeek = stretches
  const bestFirst = (x: { s: WeekStretchSnapshot; span: Span }, y: { s: WeekStretchSnapshot; span: Span }): number =>
    x.s.level - y.s.level || (y.span[1] - y.span[0]) - (x.span[1] - x.span[0]) || y.span[0] - x.span[0]
  const w0 = [...forWeek].sort(bestFirst)[0]
  const worstTime = w0 ? { when: `${dayText(w0.span[0])}, ${hhmm(w0.span[0])} to ${hhmm(w0.span[1])}`, title: storyOf(w0.s).title, key: `${w0.s.nodeId}|${w0.s.kind}|${w0.s.level}|${w0.span[0]}` } : null
  const byNode = new Map<string, { name: string; spans: Span[]; redSpans: Span[]; kinds: Map<string, number> }>()
  for (const { s, span } of forWeek) {
    const e = byNode.get(s.nodeId) ?? { name: s.name, spans: [], redSpans: [], kinds: new Map<string, number>() }
    e.spans.push(span)
    if (s.level === 1) e.redSpans.push(span)
    e.kinds.set(s.kind, (e.kinds.get(s.kind) ?? 0) + 1)
    byNode.set(s.nodeId, e)
  }
  const everyAffected = [...byNode].map(([nodeId, e]) => ({ nodeId, name: e.name, hours: total(merge(e.spans)) / HOUR, redHours: total(merge(e.redSpans)) / HOUR, what: [...e.kinds].sort((x, y) => y[1] - x[1]).map(([k]) => WHAT[k] ?? k).join(', ') }))
    .sort((x, y) => y.hours - x.hours || x.name.localeCompare(y.name))
  const affected = everyAffected.slice(0, 3)
  const systems = everyAffected.map((x): { nodeId: string; name: string; dot: Dot } => ({ nodeId: x.nodeId, name: x.name, dot: x.redHours > 0 ? 'r' : 'a' }))

  // the hotspots: a system that kept coming back (problems on 3 days or in 4 separate times) and matters (busy, depended on by 3 or more, or had urgent attention)
  const weekDays = days
  const qualifying = [...byNode.keys()].flatMap((id): { row: HotspotRow; score: number }[] => {
    const mine = stretches.filter((x) => x.s.nodeId === id && counts(x.s))
    const days = nodeDays.get(id)?.size ?? 0
    // separate times are runs: problems of one type that overlap or touch are one time, as on the card
    const seriousTimes = new Set(mine.map((x) => runOf.get(x))).size
    if (mine.length === 0 || !(days >= 3 || seriousTimes >= 4)) return []
    const urgent = mine.filter((x) => x.s.level === 1).length
    const traffic = ctx?.traffic.get(id)
    const rate = traffic ? Math.max(traffic.rps, traffic.mps) : 0
    const busy = ctx?.busy.has(id) === true
    const callers = ctx?.callers.get(id) ?? 0
    if (!(busy || callers >= 3 || urgent > 0)) return []
    const unit = traffic && traffic.rps >= traffic.mps ? 'requests' : 'messages'
    const rateText = rate > 0 ? `about ${formatCount(Math.round(rate))} ${unit} a second` : null
    const callerText = callers > 0 ? `${plural(callers, 'other system')} ${callers === 1 ? 'depends' : 'depend'} on it` : null
    const matters = joinWords([busy && rateText ? `it is one of the busiest here, ${rateText}` : '', callers >= 3 && callerText ? callerText : '', urgent > 0 ? 'it had urgent attention problems' : ''].filter(Boolean))
    const perKind = new Map<string, number>()
    for (const { s: st } of mine) perKind.set(st.kind, (perKind.get(st.kind) ?? 0) + 1)
    const kindList = [...perKind].sort((x, y) => y[1] - x[1]).map(([k]) => WHAT[k] ?? k)
    const top = [...mine].sort(bestFirst)[0]
    const hours = total(merge(mine.map((x) => x.span))) / HOUR
    const fig = hasFigure(top.s.kind) && top.s.peak != null ? ` up to ${figureText(top.s.kind, top.s.peak)}` : ''
    const worstAt = Date.parse(top.s.peakAt ?? top.s.from)
    const worstLine = `${dayText(worstAt)} at ${hhmm(worstAt)}: ${WHAT[top.s.kind] ?? top.s.kind}${fig}${top.s.who ? `, mostly ${top.s.who}` : ''}`
    const work = nodeDayShown.get(id) ?? []
    const shownDays = work.filter(Boolean).length
    const seen = stretches.filter((x) => x.s.nodeId === id && x.s.kind !== 'deadLetters')
    const shownTimes = new Set(seen.map((x) => runOf.get(x))).size
    const shownHours = total(merge(seen.map((x) => x.span))) / HOUR
    const strip = [6, 5, 4, 3, 2, 1, 0].map((i) => {
      const d = weekDays[i]
      const w = work[i]
      return { day: d.label.split(' ')[0], label: d.label, dot: !d.hasData ? 'n' as Dot : w ? w.dot : 'g' as Dot, hours: w ? total(merge(w.spans)) / HOUR : 0 }
    })
    const row: HotspotRow = {
      nodeId: id, name: byNode.get(id)!.name, dot: dotOf(Math.min(...mine.map((x) => x.s.level))), hours: shownHours, times: shownTimes, days: shownDays,
      tests: `Problems on ${plural(shownDays, 'day')} and ${plural(shownTimes, 'separate time')}, and it matters: ${matters}.`,
      kindList, urgent,
      rate: rate > 0 ? `~${formatCount(Math.round(rate))} ${unit === 'requests' ? 'req/s' : 'msg/s'}` : null,
      callers: callers > 0 ? `${plural(callers, 'system')} ${callers === 1 ? 'depends' : 'depend'} on it` : null,
      worstLine, review: storyOf(top.s).review, before: beforeOf(id), beforeHours: comparable ? before.get(id) ?? 0 : null, strip,
    }
    return [{ row, score: Math.max(rate, 1) * hours }]
  }).sort((x, y) => y.score - x.score || y.row.hours - x.row.hours || x.row.name.localeCompare(y.row.name))
  const hotspots = qualifying.slice(0, 5).map((q) => q.row)

  const problemHours = total(merge(all)) / HOUR
  const daysWithData = days.filter((d) => d.hasData).length
  return {
    available: true, days, daysWithData, worst: worstTime, affected, systems, problemHours,
    versus: comparable ? { before: previous!.problemHours } : null, systemCount: week.systemCount, hotspots, hotspotsMore: Math.max(0, qualifying.length - hotspots.length),
    note: daysWithData < 7 ? `Based on ${daysWithData} of 7 days: the saved history does not go back further.` : `From the saved history, every ${week.intervalMinutes} minutes.`,
  }
}
