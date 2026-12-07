import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { callerCounts, compareProblems, attentionLevel, pillarLine, problemsOf, problemsOfNode, toneOf, trendText, type Problem } from '../../src/executive/problems'
import type { NodeSnapshot, Snapshot } from '../../src/types'
import { healthyTown, withState } from './wall.testutil'

// The executive summary says in plain words what the amber and red rules say. Each rule of the server has a case in shared-test-data/degraded-rules/ (a system the real snapshot builder
// made from numbers that trip only that rule); these tests prove every one gets a plain sentence with its figure, what it means and what to do, and that the order is the one rule.

const folder = resolve(__dirname, '../../../shared-test-data/degraded-rules')
const cases = readdirSync(folder).filter((f) => f.endsWith('.json')).sort().map((f) => ({ rule: f.replace(/\.json$/, ''), node: JSON.parse(readFileSync(resolve(folder, f), 'utf8')) as NodeSnapshot }))

describe('every rule of the server', () => {
  it.each(cases.map((c) => [c.rule, c.node] as const))('%s: has a plain sentence with the service and a figure, what it means and what to do', (_rule, node) => {
    const [p] = problemsOfNode({ ...node, reason: null }, 'g')

    expect(p).toBeTruthy()
    expect(p.headline).toContain(node.name)
    expect(p.headline).not.toMatch(/degraded|amber/i) // it says what is wrong, not that something is "degraded"
    expect(p.meaning.length).toBeGreaterThan(20)
    expect(p.whatToDo.length).toBeGreaterThan(10)
    expect(p.whatToDo).toMatch(/^(Review with the team|Usually clears)/) // a suggestion for a director or product owner, never an order
    expect([1, 2, 3]).toContain(p.attention)
    expect(p.figures.length).toBeGreaterThan(0)
    expect(['down', 'red', 'amber']).toContain(p.level)
  })

  it('names the figure in the sentence for the rules that have one', () => {
    const say = (rule: string): string => problemsOfNode({ ...cases.find((c) => c.rule === rule)!.node, reason: null }, 'g')[0].headline
    expect(say('error-rate')).toMatch(/is failing \d+(\.\d)?% of requests/)
    expect(say('instances')).toMatch(/\d+ of its \d+ copies not responding/)
    expect(say('waiting-count')).toMatch(/has 424 messages waiting/)
    expect(say('oldest-message')).toMatch(/processing messages slower than normal/)
    expect(say('queue-wait')).toMatch(/processing messages slower than normal/)
    expect(say('no-response')).toMatch(/ is down$/)
  })
})

const node = (patch: Partial<NodeSnapshot> = {}): NodeSnapshot => ({ ...structuredClone(healthyTown().groups.find((g) => g.id === 'ldg')!.nodes[0]), ...patch })

describe('the sentences the manager asked for', () => {
  it('a failing service says how much of its requests fail', () => {
    const [p] = problemsOfNode(node({ name: 'Orders API', kind: 'Api', state: 'Degraded', errorRate: 0.1, errorAmber: 0.01, errorRed: 0.05 }), 'g')
    expect(p.headline).toBe('Orders API is failing 10% of requests')
    expect(p.level).toBe('red')
  })

  it('a database that turns requests away says it is under too much load and how much it rejects', () => {
    const [p] = problemsOfNode(node({ name: 'Orders DB', kind: 'Database', state: 'Degraded', throttled: 0.1, throttleAmber: 0.01, throttleRed: 0.5, errorRate: 0, tenants: null }), 'g')
    expect(p.headline).toBe('Orders DB is under too much load and rejecting 10% of requests')
    expect(p.level).toBe('amber')
    expect(p.figures).toContain('amber line 1.0%')
  })

  it('a worker with dead letters says how many and that they are in a queue, and explains what a dead letter is', () => {
    const [p] = problemsOfNode(node({ name: 'Orders worker', kind: 'Worker', deadLetters: 10, queues: [{ name: 'q', backlog: 0, deadLetters: 10 }] as never }), 'g')
    expect(p.headline).toBe('Orders worker has 10 dead letters in a queue')
    expect(p.meaning).toMatch(/^Dead letters \(DLQ\) are messages that failed again and again/)
    expect(p.level).toBe('amber')
  })

  it('a worker that is slow to take messages says so, with how long the oldest has waited', () => {
    const [p] = problemsOfNode(node({ name: 'Orders worker', kind: 'Worker', state: 'Degraded', oldestMessageSeconds: 180, backlogAmber: 60, backlogRed: 600, waitAmberSeconds: null, backlogCountAmber: null, queues: null }), 'g')
    expect(p.headline).toBe('Orders worker is processing messages slower than normal')
    expect(p.figures).toContain('oldest message has waited 3m')
  })

  it('a service that is down says it is down', () => {
    const [p] = problemsOfNode(node({ name: 'Orders API', state: 'Down' }), 'g')
    expect(p.headline).toBe('Orders API is down')
    expect(p.level).toBe('down')
  })

  it('leaves out a system that has no source at all, and says a missing reading is not health', () => {
    expect(problemsOfNode(node({ state: 'Stale', absent: ['requests', 'errors', 'latency', 'instances', 'cpu', 'memory', 'utilisation', 'throttled', 'backlog', 'deadLetters'] }), 'g')).toEqual([])
    expect(problemsOfNode(node({ name: 'Orders API', state: 'Stale' }), 'g')[0].headline).toBe('Orders API is not reporting')
  })

  it('keeps one problem for one system, with its other readings in the figures, and the dead letters as a problem of their own', () => {
    const list = problemsOfNode(node({ name: 'Orders API', state: 'Degraded', errorRate: 0.1, errorAmber: 0.01, errorRed: 0.05, latencyMs: 4000, slaLatencyMs: 1000, deadLetters: 3 }), 'g')
    expect(list.map((p) => p.kind)).toEqual(['errors', 'deadLetters'])
    expect(list[0].figures).toContain('answer time 4.0 s')
  })
})

describe('slow answers', () => {
  const slow = (latencyMs: number, urgentLatencyMs: number | null): Problem[] =>
    problemsOfNode(node({ name: 'Orders API', state: 'Degraded', latencyMs, slaLatencyMs: 1000, urgentLatencyMs }), 'g').filter((p) => p.kind === 'slow')

  it('is worth a check while it is over the limit, and says so without a technical word', () => {
    const [p] = slow(2000, 3000)
    expect(p.attention).toBe(2)
    expect(p.headline).toBe('Orders API is slower than promised: answers are taking 2.0 s')
    expect(p.meaning).toBe('It answers, but slowly: answers are taking 2.0 s where 1.0 s is the limit.')
  })

  it('is urgent from the urgent line the config sets, and only then', () => {
    expect(slow(3000, 3000)[0].attention).toBe(1)
    expect(slow(3000, 3000)[0].headline).toBe('Orders API is much slower than promised: answers are taking 3.0 s')
    expect(slow(3000, 3000)[0].level).toBe('red')
    expect(slow(2999, 3000)[0].attention).toBe(2)
    expect(slow(9000, null)[0].attention).toBe(2) // no urgent line set: never urgent
  })
})

describe('the one order', () => {
  const problem = (patch: Partial<Problem>): Problem => ({ key: patch.key ?? 'k', nodeId: 'n', groupId: 'g', name: patch.name ?? 'N', level: 'amber', kind: 'errors', headline: '', meaning: '', whatToDo: '', attention: 2, figures: '', dependents: 0, overshoot: 1, trend: null, redIn: null, value: null, redLine: null, ...patch })
  const order = (list: Problem[]): string[] => [...list].sort(compareProblems).map((p) => p.key)

  it('puts urgent attention first, then check if any impact, then keep an eye, and down before red inside a level', () => {
    expect(order([problem({ key: 'amber' }), problem({ key: 'red', level: 'red', attention: 1 }), problem({ key: 'down', level: 'down', attention: 1 }), problem({ key: 'eye', attention: 3 })])).toEqual(['down', 'red', 'amber', 'eye'])
  })

  it('puts dead letters after the other amber problems, and systems with no reading last', () => {
    expect(order([problem({ key: 'nodata', kind: 'nodata', dependents: 9 }), problem({ key: 'dlq', kind: 'deadLetters', dependents: 9 }), problem({ key: 'slow', dependents: 0 })])).toEqual(['slow', 'dlq', 'nodata'])
  })

  it('puts the system more others depend on first, then one that is getting worse, then the bigger overshoot, then the name', () => {
    expect(order([problem({ key: 'few', dependents: 1 }), problem({ key: 'many', dependents: 4 })])).toEqual(['many', 'few'])
    expect(order([problem({ key: 'steady', trend: 'steady' }), problem({ key: 'rising', trend: 'rising' }), problem({ key: 'falling', trend: 'falling' })])).toEqual(['rising', 'steady', 'falling'])
    expect(order([problem({ key: 'small', overshoot: 1.2 }), problem({ key: 'big', overshoot: 6 })])).toEqual(['big', 'small'])
    expect(order([problem({ key: 'b', name: 'B' }), problem({ key: 'a', name: 'A' })])).toEqual(['a', 'b'])
  })

  it('counts the systems that call each one directly', () => {
    const s = healthyTown()
    const counts = callerCounts(s)
    const called = s.groups.flatMap((g) => g.nodes).filter((n) => n.calls.length > 0)[0].calls[0]
    expect(counts.get(called)).toBeGreaterThanOrEqual(1)
  })

  it('lists a snapshot in that order and can keep one pillar', () => {
    let s: Snapshot = healthyTown()
    s = withState(s, 'ldg.ledger-db', 'Degraded', { errorRate: 0.03 })
    s = withState(s, 'pay.payments-api', 'Down')
    expect(problemsOf(s).map((p) => p.kind)).toEqual(['down', 'errors'])
    expect(problemsOf(s, { groupId: 'ldg' }).map((p) => p.nodeId)).toEqual(['ldg.ledger-db'])
    expect(problemsOf(healthyTown())).toEqual([])
  })
})

describe('how much attention, and which way it is going', () => {
  it('gives each kind of problem the same level as the saved history does (shared-test-data/problem-facts/levels.json)', () => {
    const levels = JSON.parse(readFileSync(resolve(__dirname, '../../../shared-test-data/problem-facts/levels.json'), 'utf8')) as Record<string, { kind: string; level: number }>
    for (const c of cases) {
      const expected = levels[c.rule]
      const [p] = problemsOfNode({ ...c.node, reason: null }, 'g')
      expect({ rule: c.rule, kind: p.kind, attention: p.attention }).toEqual({ rule: c.rule, kind: expected.kind, attention: expected.level })
    }
  })

  it('is urgent for down, errors and throttling past the red line; check for the rest that needs a question; keep an eye for early signs', () => {
    expect([attentionLevel('down', true), attentionLevel('errors', true), attentionLevel('throttled', true), attentionLevel('slow', true)]).toEqual([1, 1, 1, 1])
    expect([attentionLevel('errors', false), attentionLevel('throttled', false), attentionLevel('instances', false), attentionLevel('slow', false), attentionLevel('job', false), attentionLevel('deadLetters', false), attentionLevel('missing', true)]).toEqual([2, 2, 2, 2, 2, 2, 2])
    expect([attentionLevel('wait', false), attentionLevel('oldest', false), attentionLevel('count', false), attentionLevel('capacity', false), attentionLevel('nodata', false), attentionLevel('other', false)]).toEqual([3, 3, 3, 3, 3, 3])
    expect([attentionLevel('cpu', true), attentionLevel('memory', true), attentionLevel('capacity', true), attentionLevel('wait', true)]).toEqual([2, 2, 2, 2])
  })

  it('colours the sign red only for urgent attention', () => {
    expect(toneOf([])).toBe('ok')
    expect(toneOf([{ attention: 3 }, { attention: 2 }])).toBe('amber')
    expect(toneOf([{ attention: 2 }, { attention: 1 }])).toBe('red')
  })

  it('says rising, steady or falling from the same figure an hour ago, and when it would turn red at that pace', () => {
    const now = withState(healthyTown(), 'ldg.ledger-api', 'Degraded', { errorRate: 0.03, errorAmber: 0.01, errorRed: 0.05 })
    const hourAgo = withState(healthyTown(), 'ldg.ledger-api', 'Degraded', { errorRate: 0.02, errorAmber: 0.01, errorRed: 0.05 })
    const [rising] = problemsOf(now, { before: hourAgo })
    expect(rising.trend).toBe('rising')
    expect(rising.redIn).toBe('about 2 hours')
    expect(trendText(rising)).toBe('Rising over the last hour. At this pace it turns red in about 2 hours.')

    const [falling] = problemsOf(hourAgo, { before: now })
    expect(falling.trend).toBe('falling')
    expect(trendText(falling)).toBe('Falling over the last hour.')

    const [steady] = problemsOf(now, { before: structuredClone(now) })
    expect(steady.trend).toBe('steady')
    expect(steady.redIn).toBeNull()
  })

  it('says nothing about the trend without history', () => {
    const now = withState(healthyTown(), 'ldg.ledger-api', 'Degraded', { errorRate: 0.03 })
    expect(problemsOf(now)[0].trend).toBeNull()
  })

  it('calls a change under 5% steady, and anything more rising or falling', () => {
    const at = (rate: number) => withState(healthyTown(), 'ldg.ledger-api', 'Degraded', { errorRate: rate, errorAmber: 0.01, errorRed: 0.5 })
    expect(problemsOf(at(0.0315), { before: at(0.03) })[0].trend).toBe('steady')
    expect(problemsOf(at(0.0316), { before: at(0.03) })[0].trend).toBe('rising')
    expect(problemsOf(at(0.0284), { before: at(0.03) })[0].trend).toBe('falling')
  })

  it('judges a problem by the last half hour when there is a frame from then, and by the hour otherwise', () => {
    const dead = (n: number) => withState(healthyTown(), 'ldg.ledger-api', 'Degraded', { deadLetters: n })
    const fine = healthyTown()
    const half = (n: number) => ({ snapshot: dead(n), hours: 0.5 })
    // no frame from half an hour ago: not there an hour ago is new
    const [fresh] = problemsOf(dead(4), { before: fine })
    expect([fresh.kind, fresh.trend]).toEqual(['deadLetters', 'new'])
    expect(trendText(fresh)).toBe('Started recently, so there is no trend yet.')
    // not there half an hour ago: new, whatever it was an hour ago
    expect(problemsOf(dead(4), { before: dead(1), recent: { snapshot: fine, hours: 0.5 } })[0].trend).toBe('new')
    // unchanged for half an hour is steady even if it was lower an hour ago
    const [calm] = problemsOf(dead(4), { before: dead(1), recent: half(4) })
    expect([calm.trend, trendText(calm)]).toEqual(['steady', 'Steady over the last 30 minutes.'])
    // grown or shrunk over the half hour
    const [growing] = problemsOf(dead(4), { before: fine, recent: half(2) })
    expect([growing.trend, trendText(growing)]).toEqual(['rising', 'Rising over the last 30 minutes.'])
    expect(problemsOf(dead(2), { before: dead(4), recent: half(4) })[0].trend).toBe('falling')
    // only the half hour, no frame an hour ago
    expect(problemsOf(dead(4), { recent: half(4) })[0].trend).toBe('steady')
    expect(problemsOf(dead(5), { recent: half(4) })[0].trend).toBe('rising')
    // the hour decides when there is no half-hour frame
    expect(problemsOf(dead(4), { before: dead(2) })[0].trend).toBe('rising')
    expect(problemsOf(dead(4), { before: dead(4) })[0].trend).toBe('steady')
    // a stalled queue follows the messages waiting in it
    const stalled = (n: number) => withState(healthyTown(), 'ldg.ledger-api', 'Degraded', { waitAmberSeconds: 600, waitRedSeconds: 1800, queues: [{ name: 'sbq-x', backlog: n, deadLetters: 0, link: null, perSecond: 0, outPerSecond: 0, waitSeconds: null, stalled: true }] as never })
    const [stuck] = problemsOf(stalled(300), { recent: { snapshot: stalled(300), hours: 0.5 } })
    expect([stuck.kind, stuck.trend]).toEqual(['wait', 'steady'])
    expect(problemsOf(stalled(400), { recent: { snapshot: stalled(300), hours: 0.5 } })[0].trend).toBe('rising')
    expect(problemsOf(stalled(200), { recent: { snapshot: stalled(300), hours: 0.5 } })[0].trend).toBe('falling')
    expect(problemsOf(stalled(300), { recent: { snapshot: healthyTown(), hours: 0.5 } })[0].trend).toBe('new')
    // a figure under its line an hour ago was not a problem yet
    const under = withState(healthyTown(), 'ldg.ledger-api', 'Healthy', { errorRate: 0.005, errorAmber: 0.01, errorRed: 0.05 })
    const over = withState(healthyTown(), 'ldg.ledger-api', 'Degraded', { errorRate: 0.03, errorAmber: 0.01, errorRed: 0.05 })
    expect(problemsOf(over, { before: under })[0].trend).toBe('new')
  })
})

describe('the line of a pillar\'s sign', () => {
  it('says all systems go with nothing wrong', () => {
    expect(pillarLine([])).toEqual({ level: 'ok', text: 'All systems go' })
  })

  it('says the worst problem and how many more there are', () => {
    const list = problemsOf(withState(withState(healthyTown(), 'ldg.ledger-db', 'Degraded', { errorRate: 0.03 }), 'ldg.ledger-api', 'Down'))
    expect(pillarLine(list)).toEqual({ level: 'red', text: 'Ledger API is down +1 more' })
    expect(pillarLine(list.slice(0, 1))).toEqual({ level: 'red', text: 'Ledger API is down' })
  })
})
