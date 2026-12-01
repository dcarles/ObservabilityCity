import { describe, expect, it } from 'vitest'
import { dayCells, dayClass, hotspotRows, weekView, worstMoment } from '../../src/executive/week'
import { entryButtonHtml, entryStates } from '../../src/executive/entry'
import { fitLines } from '../../src/scene/gantry'
import { verdictText } from '../../src/executive/popup'
import type { PillarWeekSnapshot, WeekSampleSnapshot } from '../../src/types'
import { healthyTown, withState } from './wall.testutil'

const NOW = new Date(2026, 10, 30, 12, 0, 0) // Monday 30 Nov 2026, local time
const hourAgo = (h: number): string => new Date(NOW.getTime() - h * 3_600_000).toISOString()
const sample = (h: number, unhealthy = 0, down = 0, systems: string[] = []): WeekSampleSnapshot => ({ at: hourAgo(h), unhealthy, down, deadLetters: 0, systems })
const week = (samples: WeekSampleSnapshot[], extra: Partial<PillarWeekSnapshot> = {}): PillarWeekSnapshot => ({ available: samples.length > 0, groupId: 'aa', from: samples[0]?.at ?? null, to: samples.at(-1)?.at ?? null, intervalMinutes: 60, samples, hotspots: [], previousSamples: 0, previousHealthySamples: 0, ...extra })

describe('the week of a pillar', () => {
  it('colours a day by how much of it was healthy', () => {
    expect([100, 99, 98, 95, 94, null].map((p) => dayClass(p))).toEqual(['g', 'g', 'a', 'a', 'r', 'n'])
  })

  it('shares each of the last seven days into healthy looks, in local time, and leaves a day with no frame empty', () => {
    const cells = dayCells([sample(1), sample(2), sample(3, 1), sample(4)], NOW) // all today (it is 12:00), one of four not healthy
    expect(cells).toHaveLength(7)
    expect(cells[6]).toEqual({ label: 'Mon', pct: 75, cls: 'r' })
    expect(cells[0]).toEqual({ label: 'Tue', pct: null, cls: 'n' })
  })

  it('finds the worst moment: the longest run of the worst look, with the systems that were not healthy', () => {
    const samples = [sample(8), sample(7, 1, 0, ['A']), sample(6, 2, 0, ['A', 'B']), sample(5, 2, 0, ['A', 'B']), sample(4, 1, 0, ['A']), sample(3)]
    expect(worstMoment(samples, 60)).toEqual({ when: 'Mon 06:00 to 08:00', systems: ['A', 'B'] })
    expect(worstMoment([sample(2), sample(1)], 60)).toBeNull()
  })

  it('counts a down system as worse than any number of degraded ones', () => {
    expect(worstMoment([sample(5, 5), sample(4, 1, 1, ['D'])], 60)?.systems).toEqual(['D'])
  })

  it('says how healthy the week was and better or worse than the week before', () => {
    const samples = [sample(4), sample(3), sample(2, 1), sample(1)]
    const v = weekView(week(samples, { previousSamples: 4, previousHealthySamples: 4 }), NOW)
    expect(v.available).toBe(true)
    expect(v.healthyPct).toBe(75)
    expect(v.previousPct).toBe(100)
    expect(v.delta).toBe(-25)
  })

  it('has no comparison when the history does not go back a second week, and says the week is short when it is', () => {
    const v = weekView(week([sample(30), sample(1)]), NOW)
    expect(v.delta).toBeNull()
    expect(v.note).toMatch(/goes back 1 day, so this is less than a full week/)
  })

  it('says there is nothing to show when the history holds nothing', () => {
    expect(weekView(null, NOW).available).toBe(false)
    expect(weekView(week([]), NOW).note).toMatch(/holds nothing/)
  })

  it('turns the server\'s hotspots into hours, share, and better or worse than last week', () => {
    const rows = hotspotRows({ intervalMinutes: 60, hotspots: [
      { nodeId: 'a', name: 'A', samples: 100, unhealthySamples: 30, downSamples: 2, deadLetterSamples: 0, episodes: 3, reason: 'error rate 5%', requestsPerSecond: 12, previousUnhealthySamples: 10 },
      { nodeId: 'b', name: 'B', samples: 100, unhealthySamples: 5, downSamples: 0, deadLetterSamples: 0, episodes: 1, reason: null, requestsPerSecond: 1, previousUnhealthySamples: null },
    ] })
    expect(rows[0]).toMatchObject({ name: 'A', hours: 30, share: 30, episodes: 3, versus: 'worse', busy: 12 })
    expect(rows[1]).toMatchObject({ versus: null, reason: null })
  })
})

describe('the way in', () => {
  it('gives each pillar its colour and how many things to check', () => {
    const s = withState(withState(healthyTown(), 'ldg.ledger-db', 'Degraded', { errorRate: 0.03, errorAmber: 0.01, errorRed: 0.05 }), 'pay.payments-api', 'Down')
    const states = entryStates(s)
    expect(states.get('ldg')).toEqual({ level: 'amber', count: 1 })
    expect(states.get('pay')).toEqual({ level: 'down', count: 1 })
    expect(states.get('fra')).toEqual({ level: 'ok', count: 0 })
  })

  it('writes the button in the executive summary\'s words, amber with the count, red when down, green when all is well', () => {
    expect(entryButtonHtml('ldg', { level: 'amber', count: 2 }, 'btn')).toContain('>Executive summary · 2 to check</button>')
    expect(entryButtonHtml('ldg', { level: 'amber', count: 2 }, 'btn')).toContain('es-btn warn')
    expect(entryButtonHtml('pay', { level: 'down', count: 1 }, 'btn')).toContain('es-btn bad')
    expect(entryButtonHtml('fra', { level: 'ok', count: 0 }, 'open')).toMatch(/class="open es-btn ok" data-summary="fra"[^>]*>Executive summary<\/button>/)
    expect(entryButtonHtml('x', undefined, 'btn')).toContain('es-btn ok')
  })
})

describe('the popup\'s words', () => {
  it('says all systems go, or counts what is urgent, needs attention and is to watch', () => {
    expect(verdictText([], [])).toBe('All systems go. Nothing is amber or red.')
    expect(verdictText([{ level: 'red' }, { level: 'amber' }, { level: 'amber' }], ['urgent', 'attention', 'watch'])).toBe('1 urgent, 1 needs attention, 1 to watch.')
    expect(verdictText([{ level: 'amber' }, { level: 'amber' }], ['attention', 'attention'])).toBe('2 need attention.')
  })
})

describe('the sign\'s lines', () => {
  const ctx = { font: '', measureText(t: string) { return { width: t.length * Number(/(\d+)px/.exec(this.font)![1]) * 0.6 } as TextMetrics } }

  it('keeps a short sentence on one line at the biggest size', () => {
    expect(fitLines(ctx, 'ALL SYSTEMS GO', 900, [56, 48], 2)).toEqual({ size: 56, lines: ['ALL SYSTEMS GO'] })
  })

  it('cuts a long one into two lines, shrinking the type until it fits', () => {
    const r = fitLines(ctx, 'ORDERS DB IS UNDER TOO MUCH LOAD AND REJECTING 36% OF REQUESTS +2 MORE', 940, [56, 48, 42, 36], 2)
    expect(r.lines).toHaveLength(2)
    expect(r.lines.join(' ')).toBe('ORDERS DB IS UNDER TOO MUCH LOAD AND REJECTING 36% OF REQUESTS +2 MORE')
    expect(r.size).toBeLessThan(56)
  })

  it('ends with an ellipsis when it cannot fit even at the smallest size', () => {
    const r = fitLines(ctx, 'WORD '.repeat(60).trim(), 400, [40, 30], 2)
    expect(r.lines).toHaveLength(2)
    expect(r.lines[1].endsWith('…')).toBe(true)
  })
})
