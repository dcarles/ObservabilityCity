import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { queueRows, reasons } from '../../src/inspectorModel'
import { beaconLevel, formatWait } from '../../src/visuals'
import type { NodeSnapshot } from '../../src/types'

// The server decides amber with a list of named rules (DegradedRules.cs). Each rule has a case in shared-test-data/degraded-rules/<rule>.json, a system the real snapshot
// builder made from numbers that trip only that rule (the backend tests keep the list of cases equal to the list of rules). The drawer and the wall explain a system with their
// own list, reasons(): these tests prove it can say why for every case on its own, without the server's line to lean on, so a rule added on the server and not here fails.

const folder = resolve(__dirname, '../../../shared-test-data/degraded-rules')
const cases = readdirSync(folder).filter((f) => f.endsWith('.json')).sort().map((f) => ({ rule: f.replace(/\.json$/, ''), node: JSON.parse(readFileSync(resolve(folder, f), 'utf8')) as NodeSnapshot }))

describe('the cases of the degraded rules', () => {
  it('are there, one for each rule the server has', () => {
    expect(cases.length).toBeGreaterThanOrEqual(12)
    expect(cases.map((c) => c.rule)).toContain('waiting-count')
    expect(cases.map((c) => c.rule)).toContain('queue-wait')
  })

  it.each(cases.map((c) => [c.rule, c.node] as const))('%s: the drawer says why on its own, with no help from the server\'s line', (_rule, node) => {
    expect(node.state === 'Degraded' || node.state === 'Down').toBe(true)
    expect(node.reason).toBeTruthy() // the server always says why
    const own = reasons({ ...node, reason: null })

    expect(own.length).toBeGreaterThan(0)
    expect(own.join(' ')).not.toMatch(/nothing to flag/i)
  })
})

describe('the roof beacon of every degraded case', () => {
  it.each(cases.map((c) => [c.rule, c.node] as const))('%s: is not green, so the light agrees with the state', (_rule, node) => {
    expect(['amber', 'red']).toContain(beaconLevel(node))
  })
})

describe('an amber system the drawer\'s own list cannot explain', () => {
  const node = cases.find((c) => c.rule === 'cpu')!.node
  const quiet = { ...node, cpu: 0.1 } // every number inside its line, as if the server had a rule this list lacks

  it('shows the server\'s line instead of nothing', () => {
    expect(reasons({ ...quiet, state: 'Degraded', reason: 'a new rule is tripped' })).toEqual(['A new rule is tripped.'])
  })

  it('says nothing when the server has no line either, and for a healthy system', () => {
    expect(reasons({ ...quiet, state: 'Degraded', reason: null })).toEqual([])
    expect(reasons({ ...quiet, state: 'Healthy', reason: null })).toEqual([])
  })
})

describe('the waiting-count rule', () => {
  const node = cases.find((c) => c.rule === 'waiting-count')!.node

  it('is named in the drawer with the number and the line', () => {
    expect(reasons({ ...node, reason: null })).toEqual(['424 messages are waiting, past the line of 100.'])
  })

  it('does not apply to a system with no such line', () => {
    expect(reasons({ ...node, reason: null, backlogCountAmber: null, state: 'Healthy' })).toEqual([])
  })
})

describe('the queue-wait rule', () => {
  const node = cases.find((c) => c.rule === 'queue-wait')!.node

  it('names the queue, how long a new message waits and the limit', () => {
    expect(reasons({ ...node, reason: null })).toEqual(['sbq-aa-orders-batch: a new message waits about 4.8 h, past the limit of 10 min.'])
  })

  it('says a queue is stalled when messages wait and none are taken out', () => {
    const queues = [{ ...node.queues![0], outPerSecond: 0, waitSeconds: null, stalled: true, backlog: 1200 }]
    expect(reasons({ ...node, queues, reason: null })).toEqual(['sbq-aa-orders-batch: 1.2k messages are waiting and none are being processed.'])
  })

  it('does not flag a big count on fast workers, even past the count line', () => {
    const queues = [{ ...node.queues![0], backlog: 3000, outPerSecond: 400, waitSeconds: 8 }]
    expect(reasons({ ...node, queues, queueDepth: 3000, backlogCountAmber: 300, state: 'Healthy', reason: null })).toEqual([])
  })

  it('judges the count again when no queue has the rate', () => {
    const queues = [{ ...node.queues![0], outPerSecond: null, waitSeconds: null, stalled: null }]
    expect(reasons({ ...node, queues, queueDepth: 424, backlogCountAmber: 100, reason: null })).toEqual(['424 messages are waiting, past the line of 100.'])
  })

  it('lists the worst three queues and counts the rest', () => {
    const q = (name: string, waitSeconds: number) => ({ ...node.queues![0], name, waitSeconds })
    const queues = [q('a', 700), q('b', 9000), q('c', 800), q('d', 5000), q('e', 4000)]
    const lines = reasons({ ...node, queues, reason: null })
    expect(lines.map((l) => l.split(':')[0])).toEqual(['b', 'd', 'e', '2 more queues are over the limit.'.split(':')[0]])
  })
})

describe('a queue row', () => {
  const queue = { name: 'q', backlog: 258086, deadLetters: 0, perSecond: 114, link: null, outPerSecond: 15, waitSeconds: 17206, stalled: false } as any

  it('says how long a new message waits and how fast messages are processed', () => {
    expect(queueRows({ queues: [queue] })[0].text).toContain('a new message waits about 4.8 h (15 msg/s processed)')
  })

  it('says when none is being processed, and says nothing about waiting for an empty or unmeasured queue', () => {
    expect(queueRows({ queues: [{ ...queue, outPerSecond: 0, waitSeconds: null, stalled: true }] })[0].text).toContain('none being processed')
    expect(queueRows({ queues: [{ ...queue, backlog: 0, waitSeconds: 0 }] })[0].text).toContain('nothing waiting')
    expect(queueRows({ queues: [{ ...queue, outPerSecond: null, waitSeconds: null, stalled: null }] })[0].text).not.toContain('waits')
    expect(queueRows({ queues: [{ ...queue, backlog: 0.2, outPerSecond: 190, waitSeconds: 0.001 }] })[0].text).toContain('a new message waits about 1 ms')
  })
})

describe('formatWait', () => {
  it.each([[0.3, '300 ms'], [0.004, '4 ms'], [40, '40 s'], [600, '10 min'], [17206, '4.8 h'], [18000, '5 h'], [200000, '2.3 days']])('says %s seconds as %s', (seconds, words) => {
    expect(formatWait(seconds)).toBe(words)
  })
})
