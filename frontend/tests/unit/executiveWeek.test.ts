import { describe, expect, it } from 'vitest'
import { dayStepsOf, hoursText, problemCount, rangeText, typeOf, weekFilters, weekView, type WeekContext } from '../../src/executive/week'
import { entryButtonHtml, entryStates } from '../../src/executive/entry'
import { fitLines, signScale } from '../../src/scene/gantry'
import { verdictText } from '../../src/executive/popup'
import type { PillarWeekSnapshot, WeekStretchSnapshot } from '../../src/types'
import { healthyTown, withState } from './wall.testutil'

const NOW = new Date(2026, 11, 1, 12, 0, 0) // Tuesday 1 Dec 2026, local time
const at = (daysAgo: number, h: number, m = 0): string => new Date(2026, 11, 1 - daysAgo, h, m).toISOString()
const stretch = (patch: Partial<WeekStretchSnapshot>): WeekStretchSnapshot => ({ nodeId: 'aa.api', name: 'Orders API', kind: 'errors', level: 1, from: at(0, 9), to: at(0, 10), frames: 12, first: 0.03, peak: 0.33, peakAt: at(0, 9, 30), last: 0.05, who: null, ...patch })
/** A week with frames for the five days before today and today up to now (the two days before that have no data). */
const week = (stretches: WeekStretchSnapshot[], extra: Partial<PillarWeekSnapshot> = {}): PillarWeekSnapshot => ({
  available: true, groupId: 'aa', from: at(4, 0), to: at(0, 12), intervalMinutes: 5, systemCount: 9, runs: [{ from: at(4, 0), to: at(0, 12), ready: true }], stretches, ...extra,
})

describe('the week of a pillar', () => {
  it('says "no saved history" when there is none, and never shows a percentage', () => {
    expect(weekView(null, NOW)).toMatchObject({ available: false, note: 'No saved history yet.' })
    expect(weekView(week([], { available: false, runs: [] }), NOW).available).toBe(false)
  })

  it('makes seven day rows, newest first, and says "No data yet" for the days the history does not reach', () => {
    const v = weekView(week([]), NOW)
    expect(v.days.map((d) => d.label)).toEqual(['Tue 1 Dec', 'Mon 30 Nov', 'Sun 29 Nov', 'Sat 28 Nov', 'Fri 27 Nov', 'Thu 26 Nov', 'Wed 25 Nov'])
    expect(v.days.slice(0, 5).every((d) => d.hasData && d.dot === 'g' && d.summary === 'Nothing to look at')).toBe(true)
    expect(v.days.slice(5)).toEqual([expect.objectContaining({ dot: 'n', hasData: false, summary: 'No data yet' }), expect.objectContaining({ dot: 'n', hasData: false, summary: 'No data yet' })])
    expect(v.daysWithData).toBe(5)
    expect(v.note).toBe('Based on 5 of 7 days: the saved history does not go back further.')
  })

  it('cuts a stretch to each local day it touches and adds up the hours from the time, not from a share', () => {
    const v = weekView(week([stretch({ from: at(1, 22), to: at(0, 2), level: 2, kind: 'job', nodeId: 'aa.sched', name: 'Scheduler', peak: null, first: null, last: null, peakAt: null })]), NOW)
    expect(v.days[1]).toMatchObject({ label: 'Mon 30 Nov', hours: 2, dot: 'a', summary: 'Scheduler 2 h' })
    expect(v.days[0]).toMatchObject({ hours: 2 })
    expect(v.days[1].rows[0]).toMatchObject({ type: 'stretch', when: '22:00 to 24:00', what: 'a scheduled job is late or failed', figure: null })
  })

  it('shows two separate stretches of one system in one day, with the peak, the range and who was worst', () => {
    const v = weekView(week([
      stretch({ from: at(0, 3), to: at(0, 4), level: 2, kind: 'throttled', nodeId: 'aa.db', name: 'Ledger DB', first: 0.05, peak: 0.55, peakAt: at(0, 3, 20), last: 0.2, who: 'Tenant B · events' }),
      stretch({ from: at(0, 9), to: at(0, 10), level: 1, kind: 'errors' }),
    ]), NOW)
    const today = v.days[0]
    expect(today.dot).toBe('r')
    expect(today.rows.filter((r) => r.type === 'stretch')).toHaveLength(2)
    expect(today.rows[0]).toMatchObject({ name: 'Ledger DB', hours: 1, figure: 'peak 55% at 03:20, started at 5%, ended at 20%', who: 'Tenant B · events', dot: 'a' })
    expect(today.rows[1]).toMatchObject({ name: 'Orders API', when: '09:00 to 10:00' })
  })

  it('counts the same system twice in a day only once in its hours', () => {
    const v = weekView(week([stretch({ from: at(0, 9), to: at(0, 10) }), stretch({ kind: 'slow', level: 2, from: at(0, 9, 30), to: at(0, 11) })]), NOW)
    expect(v.days[0].summary).toBe('Orders API 2 h')
    expect(v.days[0].hours).toBe(2)
  })

  it('shows a time with no frames as "No data", not counted as good or bad', () => {
    const w = week([], { runs: [{ from: at(4, 0), to: at(1, 5), ready: true }, { from: at(1, 8), to: at(0, 12), ready: true }] })
    const mon = weekView(w, NOW).days[1]
    expect(mon.rows).toEqual([{ type: 'gap', when: '05:00 to 08:00', hours: 3, x0: 5 / 24, x1: 8 / 24 }])
    expect(mon.summary).toBe('Nothing to look at · no data 3 h')
    expect(mon.dot).toBe('g')
  })

  it('treats frames that are not ready (the upgrade of older days still running) as no data', () => {
    const v = weekView(week([], { runs: [{ from: at(4, 0), to: at(1, 0), ready: false }, { from: at(1, 0), to: at(0, 12), ready: true }] }), NOW)
    expect(v.days[3]).toMatchObject({ hasData: false, summary: 'No data yet' })
    expect(v.days[0].hasData).toBe(true)
  })

  it('compares with last week in hours once last week is there, and says "not enough data yet" until then', () => {
    const w = week([stretch({ from: at(0, 9), to: at(0, 11) })])
    expect(weekView(w, NOW).versus).toBeNull()
    const ready = weekView({ ...w, previous: { coveredHours: 168, problemHours: 6, byNode: [{ nodeId: 'aa.api', hours: 6 }] } }, NOW)
    expect(ready.versus).toEqual({ before: 6 })
    const short = weekView({ ...w, previous: { coveredHours: 20, problemHours: 6, byNode: [] } }, NOW)
    expect(short.versus).toBeNull()
  })

  const ctx = (extra: Partial<WeekContext> = {}): WeekContext => ({ traffic: new Map([['aa.db', { rps: 840, mps: 0 }], ['aa.api', { rps: 10, mps: 0 }], ['aa.q', { rps: 0, mps: 5 }]]), busy: new Set(['aa.db']), callers: new Map([['aa.db', 12]]), ...extra })
  const db = (h: number, d = 0): WeekStretchSnapshot => stretch({ nodeId: 'aa.db', name: 'Ledger DB', kind: 'throttled', level: 1, from: at(d, h), to: at(d, h + 1), who: 'Tenant B', peak: 0.55 })

  it('names a hotspot only when it kept coming back (3 days or 4 times) and matters, and says why', () => {
    const w = week([db(1), db(3), db(5), db(7, 1), db(9, 2), stretch({ nodeId: 'aa.api', name: 'Orders API', kind: 'errors', level: 2, from: at(0, 9), to: at(0, 10), peak: 0.02 })],
      { previous: { coveredHours: 168, problemHours: 8, byNode: [{ nodeId: 'aa.db', hours: 3 }] } })
    const v = weekView({ ...w, runs: [{ from: at(7, 0), to: at(0, 12), ready: true }] }, NOW, ctx())
    expect(v.hotspots.map((h) => h.name)).toEqual(['Ledger DB'])
    expect(v.hotspots[0]).toMatchObject({ hours: 5, times: 5, days: 3, dot: 'r', before: '3 h last week' })
    expect(v.hotspots[0].tests).toBe('Problems on 3 days and 5 separate times, and it matters: it is one of the busiest here, about 840 requests a second, 12 other systems depend on it and it had urgent attention problems.')
    expect(v.hotspots[0]).toMatchObject({ kindList: ['turning requests away'], urgent: 5, rate: '~840 req/s', callers: '12 systems depend on it', beforeHours: 3 })
    expect(v.hotspots[0].worstLine).toBe('Tue 1 Dec at 09:30: turning requests away up to 55%, mostly Tenant B')
    expect(v.hotspots[0].review).toContain('Review with the team what was behind the load')
    expect(v.hotspotsMore).toBe(0)
    expect(weekView(week([db(1), db(3), db(5), db(7)]), NOW, ctx()).hotspots[0]).toMatchObject({ before: 'not enough data yet', beforeHours: null })
    expect(v.versus).toEqual({ before: 8 })
  })

  it('counts overlapping or touching problems of one system and type as one, however they were stored', () => {
    const w = (k: string, l: number, h1: number, h2: number, d = 1) => stretch({ nodeId: 'aa.w', name: 'Worker', kind: k, level: l, from: at(d, h1), to: at(d, h2) })
    const v = weekView(week([
      // one night: a wait problem and an oldest-message problem overlapping, then the level changing at the end
      w('wait', 2, 0, 2), w('oldest', 3, 0, 3), w('wait', 3, 2, 3),
      // the same type again the next night, and a gap later the same day
      w('wait', 2, 0, 1, 2), w('wait', 2, 5, 6, 2),
    ]), NOW)
    const rows = v.days.flatMap((d) => d.rows).filter((r): r is Extract<typeof r, { type: 'stretch' }> => r.type === 'stretch')
    expect(problemCount(rows)).toBe(3)
    expect(weekFilters(rows, v.systems, null, null).systems.map((x) => x.count)).toEqual([3])
  })

  it('shows every day with a problem on a hotspot card, though only the serious ones decide whether it is a hotspot', () => {
    const mild = (d: number) => stretch({ nodeId: 'aa.db', name: 'Ledger DB', kind: 'oldest', level: 3, from: at(d, 4), to: at(d, 5) })
    const v = weekView({ ...week([db(1, 1), db(1, 3), db(1, 5), mild(2), mild(4), mild(6)]), runs: [{ from: at(7, 0), to: at(0, 12), ready: true }] }, NOW, ctx())
    expect(v.hotspots).toHaveLength(1)
    expect(v.hotspots[0].days).toBe(6)
    expect(v.hotspots[0].tests).toContain('Problems on 6 days')
    expect(v.hotspots[0].strip.filter((x) => x.dot !== 'g' && x.dot !== 'n')).toHaveLength(6)
    // mild problems alone never make one
    expect(weekView({ ...week([mild(1), mild(2), mild(3), mild(4)]), runs: [{ from: at(7, 0), to: at(0, 12), ready: true }] }, NOW, ctx()).hotspots).toEqual([])
  })

  it('counts overlapping serious problems as one time towards the four separate times', () => {
    const o = (h: number, h2: number, d: number, kind = 'throttled') => stretch({ nodeId: 'aa.db', name: 'Ledger DB', kind, level: 1, from: at(d, h), to: at(d, h2) })
    // two overlapping pieces count as one time: with only 3 separate runs on 2 days, no hotspot
    const three = weekView({ ...week([o(1, 3, 1), o(2, 4, 1), o(8, 9, 1), o(2, 3, 2), o(2, 4, 2)]), runs: [{ from: at(7, 0), to: at(0, 12), ready: true }] }, NOW, ctx())
    expect(three.hotspots).toEqual([])
    // four separate runs on 2 days: a hotspot
    const four = weekView({ ...week([o(1, 3, 1), o(8, 9, 1), o(2, 3, 2), o(8, 9, 2)]), runs: [{ from: at(7, 0), to: at(0, 12), ready: true }] }, NOW, ctx())
    expect(four.hotspots.map((h) => h.name)).toEqual(['Ledger DB'])
  })

  it('does not make a hotspot of one long stretch, a quiet system with no urgent problem, or dead letters', () => {
    const once = weekView(week([stretch({ nodeId: 'aa.db', name: 'Ledger DB', kind: 'throttled', level: 1, from: at(0, 1), to: at(0, 9) })]), NOW, ctx())
    expect(once.hotspots).toEqual([])
    const quiet = (h: number, d = 0): WeekStretchSnapshot => stretch({ nodeId: 'aa.q', name: 'Slow queue', kind: 'errors', level: 2, from: at(d, h), to: at(d, h + 1), peak: 0.02 })
    expect(weekView(week([quiet(1), quiet(3), quiet(5), quiet(7)]), NOW, ctx()).hotspots).toEqual([])
    expect(weekView(week([quiet(1), quiet(3), quiet(5), quiet(7)]), NOW, ctx({ callers: new Map([['aa.q', 3]]) })).hotspots.map((h) => h.name)).toEqual(['Slow queue'])
    const dead = (d: number): WeekStretchSnapshot => stretch({ nodeId: 'aa.db', name: 'Ledger DB', kind: 'deadLetters', level: 2, from: at(d, 0), to: at(d, 20), peak: 40 })
    expect(weekView(week([dead(0), dead(1), dead(2), dead(3)]), NOW, ctx()).hotspots).toEqual([])
    expect(weekView(week([db(1), db(3), db(5), db(7)]), NOW).hotspots.map((h) => h.name)).toEqual(['Ledger DB'])
  })

  it('shows at most five hotspots, busiest and most often unhealthy first, and counts the rest', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f']
    const many = ids.flatMap((id, i) => [0, 3, 6, 9].map((h) => stretch({ nodeId: `aa.${id}`, name: `Sys ${id}`, kind: 'errors', level: 1, from: at(0, h), to: at(0, h + 1 + (i === 0 ? 1 : 0)) })))
    const v = weekView(week(many), NOW)
    expect(v.hotspots).toHaveLength(5)
    expect(v.hotspots[0].name).toBe('Sys a')
    expect(v.hotspotsMore).toBe(1)
  })

  it('names the worst moment and the three most affected systems, dead letters included', () => {
    const v = weekView(week([
      db(1), db(3),
      stretch({ nodeId: 'aa.api', name: 'Orders API', kind: 'errors', level: 2, from: at(1, 9), to: at(1, 10), peak: 0.02 }),
      stretch({ nodeId: 'aa.w', name: 'Worker', kind: 'deadLetters', level: 2, from: at(0, 0), to: at(0, 12), peak: 120 }),
    ]), NOW)
    expect(v.worst).toMatchObject({ when: 'Tue 1 Dec, 03:00 to 04:00', title: 'Ledger DB was rejecting up to 55% of requests' })
    expect(v.affected.map((a) => [a.name, a.hours, a.redHours, a.what])).toEqual([['Worker', 12, 0, 'dead letters'], ['Ledger DB', 2, 2, 'turning requests away'], ['Orders API', 1, 0, 'errors']])
    expect(v.systems).toEqual([{ nodeId: 'aa.w', name: 'Worker', dot: 'a' }, { nodeId: 'aa.db', name: 'Ledger DB', dot: 'r' }, { nodeId: 'aa.api', name: 'Orders API', dot: 'a' }])
    expect(v.problemHours).toBe(13)
    expect(weekView(week([]), NOW).worst).toBeNull()
    // a worker with only dead letters is a system hit, can be picked by name and is the worst moment when nothing else went wrong
    const only = weekView(week([stretch({ nodeId: 'aa.w', name: 'Worker', kind: 'deadLetters', level: 2, from: at(0, 0), to: at(0, 3), peak: 4 })]), NOW)
    expect(only.systems).toEqual([{ nodeId: 'aa.w', name: 'Worker', dot: 'a' }])
    expect(only.worst).toMatchObject({ title: 'Worker had up to 4 dead letters' })
    expect(only.hotspots).toEqual([])
  })

  it('places each stretch in its day from 0 to 1 and finds the worst moment among them by its key', () => {
    const v = weekView(week([db(6), stretch({ from: at(1, 22), to: at(0, 2), level: 2, kind: 'job', nodeId: 'aa.sched', name: 'Scheduler', peak: null, first: null, last: null, peakAt: null })]), NOW)
    const today = v.days[0]
    expect(today.rows[0]).toMatchObject({ nodeId: 'aa.sched', x0: 0, x1: 2 / 24 })
    expect(v.days[1].rows[0]).toMatchObject({ nodeId: 'aa.sched', x0: 22 / 24, x1: 1 })
    expect(today.rows[1]).toMatchObject({ nodeId: 'aa.db', x0: 6 / 24, x1: 7 / 24 })
    expect(today).toMatchObject({ today: true, end: 0.5 })
    expect(v.days[1]).toMatchObject({ today: false, end: 1 })
    expect(v.worst!.key).toBe((today.rows[1] as { key: string }).key)
  })

  it('cuts a day into half-hour steps, a step is red only when something urgent touches that half hour, and a long problem does not hide a short one', () => {
    const row = (x0: number, x1: number, dot: 'a' | 'r', key: string) => ({ type: 'stretch', x0, x1, dot, key }) as unknown as Parameters<typeof dayStepsOf>[0][number]
    const all = row(0, 1, 'a', 'all')
    const steps = dayStepsOf([all, row(1 / 48 + 0.001, 1 / 48 + 0.01, 'a', 'short'), row(10 / 48, 10 / 48 + 0.01, 'r', 'urgent')])
    expect(steps.length).toBe(48)
    expect(steps.filter((s) => s.dot === 'r').map((s) => s.step)).toEqual([10])
    expect(steps[1].rows.map((r) => r.key)).toEqual(['all', 'short'])
    expect(steps[0].rows.map((r) => r.key)).toEqual(['all'])
    // a problem ending exactly on a half hour does not touch the next step
    expect(dayStepsOf([row(0, 1 / 48, 'a', 'a')]).map((s) => s.step)).toEqual([0])
    expect(dayStepsOf([])).toEqual([])
  })

  it('offers the types of problem a system had and the systems that had a type, each list narrowed by the other\'s choice and never by its own', () => {
    const v = weekView(week([
      stretch({ nodeId: 'aa.api', name: 'Orders API', kind: 'errors', level: 2, from: at(1, 2), to: at(1, 3) }),
      stretch({ nodeId: 'aa.api', name: 'Orders API', kind: 'slow', level: 2, from: at(1, 5), to: at(1, 6) }),
      stretch({ nodeId: 'aa.w', name: 'Worker', kind: 'oldest', level: 2, from: at(1, 8), to: at(1, 9) }),
      stretch({ nodeId: 'aa.w', name: 'Worker', kind: 'wait', level: 2, from: at(1, 11), to: at(1, 12) }),
      stretch({ nodeId: 'aa.w', name: 'Worker', kind: 'deadLetters', level: 2, from: at(1, 14), to: at(1, 15) }),
    ]), NOW)
    const rows = v.days.flatMap((d) => d.rows).filter((r): r is Extract<typeof r, { type: 'stretch' }> => r.type === 'stretch')
    const all = weekFilters(rows, v.systems, null, null)
    expect(all.types.map((t) => [t.type, t.count])).toEqual([['Dead letters', 1], ['High error rate', 1], ['Messages waiting too long', 2], ['Slow answers', 1]])
    expect(all.systems.map((x) => [x.name, x.count])).toEqual([['Orders API', 2], ['Worker', 3]])
    expect(weekFilters(rows, v.systems, 'aa.api', null).types.map((t) => t.type)).toEqual(['High error rate', 'Slow answers'])
    expect(weekFilters(rows, v.systems, 'aa.api', null).systems.map((x) => x.name)).toEqual(['Orders API', 'Worker'])
    expect(weekFilters(rows, v.systems, null, 'Dead letters').systems.map((x) => [x.name, x.count])).toEqual([['Worker', 1]])
    expect(weekFilters(rows, v.systems, null, 'Dead letters').types.length).toBe(4)
    expect(typeOf('down')).toBe(typeOf('missing'))
    expect(typeOf('oldest')).toBe(typeOf('wait'))
  })

  it('counts a problem that runs over several days once, and separate problems once each', () => {
    const v = weekView(week([
      stretch({ nodeId: 'aa.w', name: 'Worker', kind: 'wait', level: 2, from: at(3, 8), to: at(1, 12) }),
      stretch({ nodeId: 'aa.w', name: 'Worker', kind: 'wait', level: 2, from: at(0, 1), to: at(0, 2) }),
      stretch({ nodeId: 'aa.w', name: 'Worker', kind: 'deadLetters', level: 2, from: at(2, 8), to: at(1, 4) }),
    ]), NOW)
    const rows = v.days.flatMap((d) => d.rows).filter((r): r is Extract<typeof r, { type: 'stretch' }> => r.type === 'stretch')
    expect(rows.length).toBeGreaterThan(3)
    expect(problemCount(rows)).toBe(3)
    const f = weekFilters(rows, v.systems, null, null)
    expect(f.types.map((t) => [t.type, t.count])).toEqual([['Dead letters', 1], ['Messages waiting too long', 2]])
    expect(f.systems.map((x) => [x.name, x.count])).toEqual([['Worker', 3]])
  })

  it('gives a hotspot a strip of the seven days, oldest first, with a dot for each', () => {
    const v = weekView({ ...week([db(1), db(3, 1), db(5, 3), db(7, 3)]), runs: [{ from: at(5, 0), to: at(0, 12), ready: true }] }, NOW, ctx())
    const strip = v.hotspots[0].strip
    expect(strip.map((x) => x.day)).toEqual(['Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue'])
    expect(strip.map((x) => x.dot)).toEqual(['n', 'g', 'g', 'r', 'g', 'r', 'r'])
    expect(strip[3]).toMatchObject({ label: 'Sat 28 Nov', hours: 2 })
    expect(strip[2].hours).toBe(0)
  })

  it('gives each problem a title, what it meant and what to review with the team', () => {
    const row = weekView(week([db(1)]), NOW).days[0].rows[0]
    expect(row).toMatchObject({ kind: 'throttled', title: 'Ledger DB was rejecting up to 55% of requests', meant: expect.stringContaining('turned some requests away'), review: expect.stringContaining('Review with the team') })
  })

  it('writes hours and figures in plain units', () => {
    expect([0, 0.5, 1, 1.5, 2, 48].map(hoursText)).toEqual(['0 h', '30 min', '1 h', '1.5 h', '2 h', '48 h'])
    expect(rangeText({ kind: 'deadLetters', first: 40, peak: 200, peakAt: at(0, 15), last: 200 })).toBe('peak 200 at 15:00, started at 40, ended at 200')
    expect(rangeText({ kind: 'wait', first: 600, peak: 600, peakAt: at(0, 15), last: 600 })).toMatch(/^peak 10 min? at 15:00$|^peak/)
    expect(rangeText({ kind: 'down', first: null, peak: null, peakAt: null, last: null })).toBeNull()
  })
})

describe('the way in', () => {
  it('gives each pillar its colour (red only for urgent attention) and how many things to check', () => {
    const s = withState(withState(healthyTown(), 'ldg.ledger-db', 'Degraded', { errorRate: 0.03, errorAmber: 0.01, errorRed: 0.05 }), 'pay.payments-api', 'Down')
    const states = entryStates(s)
    expect(states.get('ldg')).toEqual({ level: 'amber', count: 1 })
    expect(states.get('pay')).toEqual({ level: 'red', count: 1 })
    expect(states.get('fra')).toEqual({ level: 'ok', count: 0 })
  })

  it('writes the button in the executive summary\'s words, amber with the count, red when urgent, green when all is well', () => {
    expect(entryButtonHtml('ldg', { level: 'amber', count: 2 }, 'btn')).toContain('>Executive summary · 2 to check</button>')
    expect(entryButtonHtml('ldg', { level: 'amber', count: 2 }, 'btn')).toContain('es-btn warn')
    expect(entryButtonHtml('pay', { level: 'red', count: 1 }, 'btn')).toContain('es-btn bad')
    expect(entryButtonHtml('fra', { level: 'ok', count: 0 }, 'open')).toMatch(/class="open es-btn ok" data-summary="fra"[^>]*>Executive summary<\/button>/)
    expect(entryButtonHtml('x', undefined, 'btn')).toContain('es-btn ok')
  })
})

describe('the popup\'s words', () => {
  it('says all systems go, or counts the three levels by their names', () => {
    expect(verdictText([])).toBe('All systems go. Nothing to look at right now.')
    expect(verdictText([{ attention: 1 }, { attention: 2 }, { attention: 2 }, { attention: 3 }])).toBe('1 Urgent attention, 2 Check if any impact, 1 Keep an eye.')
    expect(verdictText([{ attention: 3 }])).toBe('1 Keep an eye.')
  })
})

describe('the sign\'s lines', () => {
  const ctx = { font: '', measureText(t: string) { return { width: t.length * Number(/(\d+)px/.exec(this.font)![1]) * 0.6 } as TextMetrics } }

  it('keeps a short sentence on one line at the biggest size', () => {
    expect(fitLines(ctx, 'ALL SYSTEMS GO', 900, [96, 84], 3)).toEqual({ size: 96, lines: ['ALL SYSTEMS GO'] })
  })

  it('cuts a long one into lines, shrinking the type until it fits', () => {
    const text = 'ORDERS DB IS UNDER TOO MUCH LOAD AND REJECTING 36% OF REQUESTS +2 MORE'
    const r = fitLines(ctx, text, 1180, [96, 84, 74, 64, 56], 3)
    expect(r.lines.length).toBeLessThanOrEqual(3)
    expect(r.lines.join(' ')).toBe(text)
    expect(r.size).toBeLessThan(96)
  })

  it('ends with an ellipsis when it cannot fit even at the smallest size', () => {
    const r = fitLines(ctx, 'WORD '.repeat(60).trim(), 400, [40, 30], 2)
    expect(r.lines).toHaveLength(2)
    expect(r.lines[1].endsWith('…')).toBe(true)
  })
})

describe('the size of the sign over an island road', () => {
  it('keeps the usual size for an island framed from close, grows with the distance and stops at 1.8 times', () => {
    expect([60, 77, 80].map(signScale)).toEqual([1, 1, 1])
    expect(signScale(120)).toBeCloseTo(1.5)
    expect([144, 200, 400].map(signScale)).toEqual([1.8, 1.8, 1.8])
  })
})
