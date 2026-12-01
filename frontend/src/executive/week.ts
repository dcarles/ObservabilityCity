// The "This week" and "Hotspots" tabs of the executive summary, as pure functions: the server's week of one pillar (hourly looks at the saved history) in, words and numbers out.
// Nothing here guesses: an hour with no frame is not counted, and a week the history does not hold says so.

import type { PillarWeekSnapshot, WeekHotspotSnapshot, WeekSampleSnapshot } from '../types'

export type DayClass = 'g' | 'a' | 'r' | 'n'

export interface DayCell {
  /** "Mon". */
  label: string
  /** The share of that day's looks with nothing degraded or down, 0 to 100; null when no frame was saved that day. */
  pct: number | null
  cls: DayClass
}

export interface HotspotRow {
  nodeId: string
  name: string
  /** How many hours of the week it was not healthy, and the share of the looks. */
  hours: number
  share: number
  down: number
  episodes: number
  reason: string | null
  /** Requests a second on average. */
  busy: number
  /** "worse", "better" or "the same" against the week before, null when the history does not go back that far. */
  versus: 'worse' | 'better' | 'same' | null
}

export interface WeekView {
  available: boolean
  /** The share of the week's looks with no system degraded or down: dead letters are counted on their own, as everywhere else. */
  healthyPct: number | null
  previousPct: number | null
  /** Points better (positive) or worse (negative) than the week before, null without a week before. */
  delta: number | null
  days: DayCell[]
  worst: { when: string; systems: string[] } | null
  hotspots: HotspotRow[]
  /** The looks the week rests on, and how long a look is: "2 days of history" when the week is short. */
  samples: number
  note: string
}

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const dayClass = (pct: number | null): DayClass => (pct == null ? 'n' : pct >= 99 ? 'g' : pct >= 95 ? 'a' : 'r')
const pct1 = (healthy: number, all: number): number => Math.round((healthy / all) * 1000) / 10
const hhmm = (d: Date): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
const dayKey = (d: Date): string => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

/** The seven days ending today (local time), each with the share of its looks that were healthy. */
export function dayCells(samples: readonly WeekSampleSnapshot[], now: Date): DayCell[] {
  const days: { date: Date; all: number; healthy: number }[] = []
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
    days.push({ date: d, all: 0, healthy: 0 })
  }
  const index = new Map(days.map((d, i) => [dayKey(d.date), i]))
  for (const s of samples) {
    const i = index.get(dayKey(new Date(s.at)))
    if (i == null) continue
    days[i].all++
    if (s.unhealthy === 0) days[i].healthy++
  }
  return days.map((d) => {
    const pct = d.all > 0 ? Math.round((d.healthy / d.all) * 100) : null
    return { label: DAY[d.date.getDay()], pct, cls: dayClass(pct) }
  })
}

/** The worst stretch: the longest run of looks at the week's highest count of down and unhealthy systems, with the names at its start. Null when nothing was ever wrong. */
export function worstMoment(samples: readonly WeekSampleSnapshot[], intervalMinutes: number): WeekView['worst'] {
  const score = (s: WeekSampleSnapshot): number => s.down * 1000 + s.unhealthy
  const top = Math.max(0, ...samples.map(score))
  if (top === 0) return null
  let best: [number, number] = [0, 0]
  let start = -1
  for (let i = 0; i <= samples.length; i++) {
    const on = i < samples.length && score(samples[i]) === top
    if (on && start < 0) start = i
    if (!on && start >= 0) {
      if (i - start > best[1] - best[0] || best[1] === best[0]) best = [start, i]
      start = -1
    }
  }
  const first = new Date(samples[best[0]].at)
  const last = new Date(new Date(samples[best[1] - 1].at).getTime() + intervalMinutes * 60_000)
  return { when: `${DAY[first.getDay()]} ${hhmm(first)} to ${hhmm(last)}`, systems: samples[best[0]].systems.slice(0, 3) }
}

export function hotspotRows(week: Pick<PillarWeekSnapshot, 'hotspots' | 'intervalMinutes'>): HotspotRow[] {
  return week.hotspots.map((h: WeekHotspotSnapshot) => {
    const prev = h.previousUnhealthySamples ?? null
    return {
      nodeId: h.nodeId, name: h.name, hours: Math.round((h.unhealthySamples * week.intervalMinutes) / 60), share: h.samples > 0 ? Math.round((h.unhealthySamples / h.samples) * 100) : 0,
      down: h.downSamples, episodes: h.episodes, reason: h.reason ?? null, busy: h.requestsPerSecond,
      versus: prev == null ? null : h.unhealthySamples > prev ? 'worse' : h.unhealthySamples < prev ? 'better' : 'same',
    }
  })
}

export function weekView(week: PillarWeekSnapshot | null, now: Date = new Date()): WeekView {
  if (!week || !week.available || week.samples.length === 0) {
    return { available: false, healthyPct: null, previousPct: null, delta: null, days: dayCells([], now), worst: null, hotspots: [], samples: 0, note: 'The saved history holds nothing for this yet, so there is no week to show.' }
  }
  const healthy = week.samples.filter((s) => s.unhealthy === 0).length
  const healthyPct = pct1(healthy, week.samples.length)
  const previousPct = week.previousSamples > 0 ? pct1(week.previousHealthySamples, week.previousSamples) : null
  const first = new Date(week.samples[0].at)
  const days = Math.max(1, Math.round((now.getTime() - first.getTime()) / 86_400_000))
  return {
    available: true, healthyPct, previousPct, delta: previousPct == null ? null : Math.round((healthyPct - previousPct) * 10) / 10,
    days: dayCells(week.samples, now), worst: worstMoment(week.samples, week.intervalMinutes), hotspots: hotspotRows(week), samples: week.samples.length,
    note: days < 7 ? `The saved history goes back ${days} ${days === 1 ? 'day' : 'days'}, so this is less than a full week.` : 'Read from the saved history, one look an hour. Dead letters are counted on their own, as everywhere else.',
  }
}
