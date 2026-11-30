import { describe, expect, it } from 'vitest'
import { queueRows } from '../../src/inspectorModel'
import { checkSnapshot } from '../../src/snapshotGuard'
import type { QueueSnapshot } from '../../src/types'
import { healthyTown } from './wall.testutil'

// Phase 3, slice 5: a consumer's drawer lists the queues it reads, each with a link to that queue's dead letters in the team's queue explorer, when the environment names one.

const q = (name: string, backlog: number | null, deadLetters: number | null, link: QueueSnapshot['link'] = undefined): QueueSnapshot => ({ name, backlog, deadLetters, link })
const tool = { name: 'Open in queue explorer', url: 'https://support.example.test/queues/x' }

describe('the queues of a consumer', () => {
  it('are rows with what waits, what is dead-lettered and the link', () => {
    expect(queueRows({ queues: [q('q-a-in', 25, 2, tool)] })).toEqual([{ name: 'q-a-in', text: '25 waiting · 2 dead', tone: 'bad', link: tool, types: null, regions: [], pages: [] }])
  })

  it('put the queue with dead letters first, then the biggest backlog', () => {
    const rows = queueRows({ queues: [q('a', 1, 0), q('b', 150, 0), q('c', 0, 3), q('d', null, null)] })
    expect(rows.map((r) => r.name)).toEqual(['c', 'b', 'a', 'd'])
    expect(rows[3]!.text).toBe('no numbers') // a queue nothing measures is still listed
    expect(rows[0]!.tone).toBe('bad')
    expect(rows[1]!.tone).toBe('')
  })

  it('are nothing for a system that reads none', () => {
    expect(queueRows({})).toEqual([])
    expect(queueRows({ queues: null })).toEqual([])
  })

  it('drop a link that is not a web address, so a link can never run a script', () => {
    expect(queueRows({ queues: [q('a', 1, 1, { name: 'x', url: 'javascript:alert(1)' })] })[0]!.link).toBeNull()
    expect(queueRows({ queues: [q('a', 1, 1, { name: 'x', url: '//evil.example.test' })] })[0]!.link).toBeNull()
    expect(queueRows({ queues: [q('a', 1, 1, { name: '', url: 'https://ok.example.test' })] })[0]!.link).toBeNull()
  })
})

describe('dead letters in more than one region', () => {
  const north = { name: 'Queue explorer East', url: 'https://north.example.test/queues/a' }
  const west = { name: 'Queue explorer Far', url: 'https://west.example.test/queues/a' }
  const split = (): QueueSnapshot => ({ name: 'a', backlog: 0, deadLetters: 11, link: tool, deadLetterRegions: [{ region: 'northeurope', label: 'North', count: 3, link: north }, { region: 'westeurope', label: 'West', count: 8, link: west }] })

  it('give the drawer row a tag, a count and its own link for each region, and not the one link for all', () => {
    const row = queueRows({ queues: [split()] })[0]!
    expect(row.link).toBeNull()
    expect(row.regions).toEqual([{ region: 'North', count: 3, link: north }, { region: 'West', count: 8, link: west }])
    expect(row.text).toBe('0 waiting · 11 dead')
  })

  it('drop a regional link that is not a web address, and a region with no dead letters', () => {
    const q2: QueueSnapshot = { ...split(), deadLetterRegions: [{ region: 'westeurope', label: 'West', count: 8, link: { name: 'x', url: 'javascript:1' } }, { region: 'northeurope', label: 'North', count: 0, link: north }] }
    expect(queueRows({ queues: [q2] })[0]!.regions).toEqual([{ region: 'West', count: 8, link: null }])
  })

  it('pass the snapshot guard, which repairs a bad region entry', () => {
    const t = healthyTown() as any
    t.groups[0].nodes[0].queues = [{ ...split(), deadLetterRegions: [{ region: 'westeurope', count: 8, link: west }, { region: '', count: 2 }, { region: 'x', count: 'many' }, { region: 'northeurope', count: 3, link: { name: 'T', url: 'javascript:1' } }, 'junk'] }]
    expect(checkSnapshot(t).snapshot!.groups[0].nodes[0].queues![0].deadLetterRegions).toEqual([{ region: 'westeurope', label: 'westeurope', count: 8, link: west }, { region: 'northeurope', label: 'northeurope', count: 3, link: null }])
  })
})

describe('messages a second in the queue rows', () => {
  it('are shown after what waits and what is dead', () => {
    const rows = queueRows({ queues: [{ name: 'a', backlog: 3, deadLetters: 1, perSecond: 2.5 }, { name: 'b', backlog: null, deadLetters: null, perSecond: 0.05 }, { name: 'c', backlog: 1, deadLetters: null, perSecond: 120.4 }] })
    const text = (n: string) => rows.find((r) => r.name === n)!.text

    expect(text('a')).toBe('3 waiting · 1 dead · 2.5 msg/s')
    expect(text('b')).toBe('0.05 msg/s')
    expect(text('c')).toBe('1 waiting · 120 msg/s')
  })

  it('are left out when nothing measures them', () => {
    expect(queueRows({ queues: [{ name: 'a', backlog: 3, deadLetters: null }] })[0]!.text).toBe('3 waiting')
  })
})

describe('the snapshot guard and the sources of a system', () => {
  const nodeOf = (t: any) => t.groups.flatMap((g: any) => g.nodes)[0]

  it('keeps the sources with a name, repairs a bad age, and treats a missing list as none', () => {
    const t = healthyTown() as any
    nodeOf(t).sources = [{ source: 'platform', ageSeconds: 240, fresh: false, signals: ['cpu', 5] }, { source: '', ageSeconds: 1, fresh: true, signals: [] }, { source: 'telemetry', ageSeconds: -3, fresh: 'yes', signals: [] }, 'junk']
    expect(nodeOf(checkSnapshot(t).snapshot!).sources).toEqual([
      { source: 'platform', ageSeconds: 240, fresh: false, signals: ['cpu'] },
      { source: 'telemetry', ageSeconds: 0, fresh: false, signals: [] },
    ])

    delete nodeOf(t).sources
    expect(nodeOf(checkSnapshot(t).snapshot!).sources).toBeNull()
  })
})

describe('the snapshot guard and queues', () => {
  const nodeOf = (t: any) => t.groups.flatMap((g: any) => g.nodes)[0]

  it('keeps well formed queues, drops one without a name and a link that is not a web address, and treats a missing list as none', () => {
    const t = healthyTown() as any
    nodeOf(t).queues = [{ name: 'a', backlog: 3, deadLetters: 1, perSecond: 2.5, link: { name: 'Tool', url: 'https://t.example.test/a' } }, { name: '', backlog: 1 }, { name: 'b', backlog: 'x', link: { name: 'Tool', url: 'javascript:1' } }, 'junk']
    expect(nodeOf(checkSnapshot(t).snapshot!).queues).toEqual([
      { name: 'a', backlog: 3, deadLetters: 1, link: { name: 'Tool', url: 'https://t.example.test/a' }, perSecond: 2.5, outPerSecond: null, waitSeconds: null, stalled: null, types: null, typesCut: 0, deadLetterRegions: null, queueLinks: null },
      { name: 'b', backlog: null, deadLetters: null, link: null, perSecond: null, outPerSecond: null, waitSeconds: null, stalled: null, types: null, typesCut: 0, deadLetterRegions: null, queueLinks: null },
    ])

    delete nodeOf(t).queues
    expect(nodeOf(checkSnapshot(t).snapshot!).queues).toBeNull()
  })
})

describe('the links to a queue\'s own page in the cloud portal', () => {
  const north = { name: 'Azure queue', url: 'https://portal.example.test/ns-north/queues/a', label: 'North' }
  const west = { name: 'Azure queue', url: 'https://portal.example.test/ns-west/queues/a', label: 'West' }
  const nodeOf = (t: any) => t.groups.flatMap((g: any) => g.nodes)[0]

  it('are listed on the queue row, one for each namespace that holds the queue, beside the support tool link', () => {
    const row = queueRows({ queues: [{ name: 'a', backlog: 4, deadLetters: 0, link: tool, queueLinks: [north, west] }] })[0]!
    expect(row.pages).toEqual([north, west])
    expect(row.link).toEqual(tool)
  })

  it('have no label when the queue is in one namespace only', () => {
    const row = queueRows({ queues: [{ name: 'a', backlog: 4, deadLetters: 0, queueLinks: [{ name: 'Azure queue', url: 'https://portal.example.test/ns/queues/a' }] }] })[0]!
    expect(row.pages).toEqual([{ name: 'Azure queue', url: 'https://portal.example.test/ns/queues/a', label: null }])
  })

  it('drop an address that is not a web address, so a link can never run a script', () => {
    const row = queueRows({ queues: [{ name: 'a', backlog: 1, deadLetters: 0, queueLinks: [{ name: 'x', url: 'javascript:alert(1)' }, { name: 'y', url: '//evil.example.test' }, { name: '', url: 'https://ok.example.test' }, north] }] })[0]!
    expect(row.pages).toEqual([north])
  })

  it('are none when the environment names no template', () => {
    expect(queueRows({ queues: [{ name: 'a', backlog: 1, deadLetters: 0 }] })[0]!.pages).toEqual([])
  })

  it('pass the snapshot guard only as web addresses with a name', () => {
    const t = healthyTown() as any
    nodeOf(t).queues = [{ name: 'a', backlog: 3, queueLinks: [north, { name: 'Bad', url: 'javascript:1' }, { name: '', url: 'https://x.example.test' }, 'junk', { name: 'One', url: 'https://one.example.test/q' }] }]
    expect(nodeOf(checkSnapshot(t).snapshot!).queues[0].queueLinks).toEqual([north, { name: 'One', url: 'https://one.example.test/q', label: null }])
  })
})
