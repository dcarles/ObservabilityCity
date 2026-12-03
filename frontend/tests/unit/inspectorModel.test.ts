import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { engineText, sourceRows, ago, clockTime, configOrder, groupDetail, incidentSummary, linkSections, logSectionEmpty, logsFollow, LOGS_FOLLOW_GAP_MS, LOGS_FOLLOW_MS, logSectionTitle, originLabel, isWebAddress, overviewLinks, overviewRows, reasons, repeatLabel, resourceLinks, scopeView, tagsView, logLinkLabel, logTabLabel, pickLogSection, sectionLinks, stateTone } from '../../src/inspectorModel'
import type { ConfigValue, LogGroup, LogSection, ScopeInfo, ScopeResource, SystemDetail, NodeSnapshot, Snapshot } from '../../src/types'

const bad = JSON.parse(readFileSync(resolve(__dirname, '../../../shared-test-data/snapshots/bad-day.json'), 'utf8')) as Snapshot
const all = bad.groups.flatMap((g) => g.nodes)
const healthy = (): NodeSnapshot => ({ ...all.find((n) => n.state === 'Healthy' && n.kind === 'Api')! })
const node = (patch: Partial<NodeSnapshot>): NodeSnapshot => ({ ...healthy(), ...patch })

describe('what a database runs on', () => {
  const engine = { id: 'cosmos', name: 'Cosmos DB', type: 'document', typeName: 'Document' }

  it('reads the engine and its type together', () => {
    expect(engineText(node({ engine }))).toBe('Cosmos DB · Document')
  })

  it('says nothing for a system that names no engine', () => {
    expect(engineText(node({ engine: undefined }))).toBeNull()
    expect(overviewRows(node({ engine: undefined })).some((r) => r.label === 'Engine')).toBe(false)
  })

  it('puts the engine first in the overview, even when the database has no fresh numbers', () => {
    expect(overviewRows(node({ engine }))[0]).toEqual({ label: 'Engine', value: 'Cosmos DB · Document', tone: '' })
    expect(overviewRows(node({ engine, state: 'Stale' }))[0]!.label).toBe('Engine')
  })

  it('is in the sample towns: every database of the golden town has one', () => {
    const dbs = all.filter((n) => n.kind === 'Database')
    expect(dbs.length).toBeGreaterThan(0)
    expect(dbs.every((n) => engineText(n) !== null)).toBe(true)
    expect(all.filter((n) => n.kind !== 'Database').every((n) => !n.engine)).toBe(true)
  })
})

describe('why a system is not healthy', () => {
  it('says so when no instance is healthy', () => {
    expect(reasons(node({ instancesTotal: 4, instancesHealthy: 0 }))).toContain('None of the 4 instances is healthy, so it counts as down.')
  })

  it('says nothing about a healthy one', () => {
    expect(reasons(node({ errorRate: 0, latencyMs: 1, instancesHealthy: 3, instancesTotal: 3, cpu: 0.1, memory: 0.1, utilisation: null, throttled: null }))).toEqual([])
  })

  it('names the number and the line it crossed', () => {
    const n = node({ errorRate: 0.03, errorAmber: 0.01, errorRed: 0.05, latencyMs: 900, slaLatencyMs: 300, instancesTotal: 5, instancesHealthy: 3 })

    expect(reasons(n)).toEqual([
      'Errors are at 3.0%, past the amber line of 1.0%.',
      'Latency is 900 ms, over the SLA of 300 ms.',
      '2 of 5 instances are unhealthy.',
    ])
  })

  it('says red when errors are past the red line', () => {
    expect(reasons(node({ errorRate: 0.07, errorAmber: 0.01, errorRed: 0.05 }))[0]).toBe('Errors are at 7.0%, past the red line of 5.0%.')
  })

  it('names resources, throttling, a late consumer and dead letters', () => {
    const n = node({ errorRate: 0, cpu: 0.9, resourceAmber: 0.8, resourceRed: 0.95, throttled: 0.05, throttleAmber: 0.001, oldestMessageSeconds: 120, backlogAmber: 60, deadLetters: 3 })

    const text = reasons(n).join(' ')
    expect(text).toContain('Resources are at 90%, past the amber line of 80%')
    expect(text).toContain('Turning away 5.0% of requests')
    expect(text).toContain('oldest message has waited 2m')
    expect(text).toContain('3 messages are in the dead-letter queue')
  })

  describe('a store with a database for each tenant', () => {
    const unit = (id: string, name: string, utilisation: number, throttled = 0) =>
      ({ id, name, kind: 'Customer', database: id, state: 'Healthy', utilisation, throttled, requestsPerSecond: 1 }) as never
    const store = (tenants: never[], patch: Partial<NodeSnapshot> = {}) =>
      node({ cpu: 0, memory: 0, utilisation: 0.97, resourceAmber: 0.8, resourceRed: 0.95, throttleAmber: 0.001, tenants, ...patch })

    it('names the tenant that is over its limit, how far, and that it is turning requests away', () => {
      const n = store([unit('acme', 'Acme', 0.97, 0.032), unit('qa', 'QA', 0.4)], { throttled: 0.032 })
      expect(reasons(n)[0]).toBe('Acme is at 97% of its capacity (past the red line of 95%), turning away 3.2% of its requests.')
    })

    it('says how many more tenants are over the line, and the throttled ones by name', () => {
      const n = store([unit('acme', 'Acme', 0.97, 0.032), unit('bore', 'Borealis', 0.9), unit('qa', 'QA', 0.85, 0.2)], { throttled: 0.2 })
      expect(reasons(n)[0]).toBe('Acme is at 97% of its capacity (past the red line of 95%), turning away 3.2% of its requests; 2 more tenants are over the line.')
      expect(reasons(n)[1]).toBe('Turning away requests (throttled): 20.0% · QA +1 more.')
    })

    it('does not blame a tenant that is under the line: the plain wording is used', () => {
      const n = store([unit('acme', 'Acme', 0.5)], { utilisation: 0.9 })
      expect(reasons(n)[0]).toBe('Resources are at 90%, past the amber line of 80%.')
    })

    it('keeps the plain wording for a store without tenants', () => {
      expect(reasons(store([]))[0]).toBe('Resources are at 97%, past the red line of 95%.')
    })
  })

  it('explains a system that is down, and one with no data', () => {
    expect(reasons(node({ state: 'Down' }))).toEqual(['Down: the system is not answering.'])
    expect(reasons(node({ state: 'Stale' }))[0]).toMatch(/No fresh data/)
  })
})

describe('the overview rows', () => {
  it('lists the numbers every system has, and colours the ones past a line', () => {
    const rows = overviewRows(node({ errorRate: 0.06, errorRed: 0.05, errorAmber: 0.01, latencyMs: 100, slaLatencyMs: 300, cpu: null, memory: null, utilisation: null, throttled: null, queueDepth: null, oldestMessageSeconds: null, deadLetters: null }))

    expect(rows.map((r) => r.label)).toEqual(['Instances', 'Requests', 'Errors', 'Latency / SLA', 'Load'])
    expect(rows.find((r) => r.label === 'Errors')).toMatchObject({ value: '6.00%', tone: 'bad' })
    expect(rows.find((r) => r.label === 'Latency / SLA')).toMatchObject({ value: '100 ms / 300 ms', tone: '' })
  })

  it('names the worst throttled tenant on the Throttled row', () => {
    const t = (name: string, throttled: number) => ({ id: name, name, kind: 'Customer' as const, database: 'd', state: 'Healthy' as const, utilisation: 0.5, throttled, requestsPerSecond: 1 })
    const row = (tenants: ReturnType<typeof t>[]) => overviewRows(node({ throttled: 0.032, throttleAmber: 0.01, throttleRed: 0.1, tenants })).find((r) => r.label === 'Throttled')!.value
    expect(row([t('Acme Retail', 0.032), t('Globex', 0)])).toBe('3.2% · Acme Retail')
    expect(row([t('Acme Retail', 0.032), t('Globex', 0.02)])).toBe('3.2% · Acme Retail +1 more')
    expect(overviewRows(node({ throttled: 0.032 })).find((r) => r.label === 'Throttled')!.value).toBe('3.2%')
  })

  it('shows what the tenant databases are provisioned at, one size or the range', () => {
    const t = (limit: number | null) => ({ id: String(limit), name: 'T', kind: 'Customer' as const, database: 'd', state: 'Healthy' as const, utilisation: 0.5, throttled: 0, requestsPerSecond: 1, limit })
    const row = (limits: (number | null)[]) => overviewRows(node({ tenants: limits.map(t) })).find((r) => r.label === 'Provisioned')?.value
    expect(row([20000, 20000])).toBe('20,000')
    expect(row([4000, 20000])).toBe('4,000 to 20,000')
    expect(row([null])).toBeUndefined()
    expect(overviewRows(node({})).map((r) => r.label)).not.toContain('Provisioned')
  })

  it('adds what a source reports, and leaves out what it does not', () => {
    const rows = overviewRows(node({ cpu: 0.5, memory: 0.9, utilisation: 0.4, throttled: 0.02, throttleRed: 0.02, queueDepth: 12, oldestMessageSeconds: 30, deadLetters: 4 }))
    const labels = rows.map((r) => r.label)

    expect(labels).toEqual(expect.arrayContaining(['CPU', 'Memory', 'Capacity used', 'Throttled', 'Waiting', 'Oldest message', 'Dead letters']))
    expect(rows.find((r) => r.label === 'Memory')!.tone).toBe('warn')
    expect(rows.find((r) => r.label === 'Throttled')!.tone).toBe('bad')
    expect(rows.find((r) => r.label === 'Dead letters')!.tone).toBe('bad')
    expect(overviewRows(node({ cpu: null })).map((r) => r.label)).not.toContain('CPU')
  })

  it('shows only that there is no data for a stale system', () => {
    expect(overviewRows(node({ state: 'Stale' }))).toEqual([{ label: 'Data', value: 'none fresh', tone: 'stale' }])
  })
})

describe('words for states and incidents', () => {
  it('has a tone for every state', () => {
    expect(['Healthy', 'Degraded', 'Down', 'Stale'].map((s) => stateTone(s as never))).toEqual(['ok', 'warn', 'bad', 'stale'])
  })

  it('sums an islands incidents up by the worst', () => {
    const at = '2026-10-26T00:00:00Z'
    expect(incidentSummary([])).toBe('')
    expect(incidentSummary([{ id: 'a', title: 'x', severity: 3, startedAt: at }, { id: 'b', title: 'y', severity: 2, startedAt: at }, { id: 'c', title: 'z', severity: 4, startedAt: at }])).toBe('sev 2, 3 open')
  })

  it('says how long ago', () => {
    const now = new Date('2026-10-26T12:00:00Z').getTime()
    expect(ago('2026-10-26T11:59:56Z', now)).toBe('4 s ago')
    expect(ago('2026-10-26T11:55:00Z', now)).toBe('5 min ago')
    expect(ago(null, now)).toBe('never')
    expect(ago('2026-10-26T12:00:05Z', now)).toBe('0 s ago')
  })

  it('writes a clock time, and nothing for a bad one', () => {
    expect(clockTime('2026-10-26T12:04:09Z')).toMatch(/^\d\d:\d\d:\d\d$/)
    expect(clockTime('not a time')).toBe('')
  })
})

describe('the Logs tab', () => {
  const group = (over: Partial<LogGroup> = {}): LogGroup => ({ at: '2026-11-01T12:00:00Z', text: 'GET /a', count: 1, ...over })
  const section = (id: string, groups: LogGroup[] = []): LogSection => ({ id, groups, more: 0 })

  it('names its four sections, and the slow one names the line it is measured against', () => {
    expect(logSectionTitle(section('failed'), 800)).toBe('5xx requests')
    expect(logSectionTitle(section('logs'), 800)).toBe('Warnings and errors')
    expect(logSectionTitle(section('exceptions'), 800)).toBe('Exceptions')
    expect(logSectionTitle(section('slow'), 800)).toBe('Slow requests (over 800 ms)')
    expect(logSectionTitle(section('other'), 800)).toBe('other')
  })

  it('says what an empty section is empty of, over the window the server used', () => {
    expect(logSectionEmpty(section('failed'), '4h')).toBe('No 5xx requests in the last 4h.')
    expect(logSectionEmpty(section('slow'), '30m')).toBe('No slow requests in the last 30m.')
    expect(logSectionEmpty(section('logs'), '4h')).toBe('No warnings or errors in the last 4h.')
    expect(logSectionEmpty(section('exceptions'), '4h')).toBe('No exceptions in the last 4h.')
    expect(logSectionEmpty(section('exceptions'), '4h', 'Sat 21 Nov 20:30')).toBe('No exceptions in the 4h before Sat 21 Nov 20:30.')
  })

  it('shows a repeat as a count and nothing for a single entry', () => {
    expect(repeatLabel(group({ count: 1 }))).toBe('')
    expect(repeatLabel(group({ count: 12 }))).toBe('×12')
  })

  it('adds the status and the time the newest request took, when it has them', () => {
    expect(groupDetail(group())).toBe('')
    expect(groupDetail(group({ result: '500' }))).toBe('500')
    expect(groupDetail(group({ result: '500', durationMs: 812 }))).toContain('500 · ')
    expect(groupDetail(group({ durationMs: 812 }))).not.toContain('·')
  })

  it('draws a header link only when it is a web address, whatever the server sent', () => {
    const links = [{ name: 'Trace', url: 'https://tracing.example.test/trace/1' }, { name: 'Bad', url: 'javascript:alert(1)' }, { name: '', url: 'https://x.example.test' }]
    expect(sectionLinks({ links }).map((l) => l.name)).toEqual(['Trace'])
    expect(sectionLinks({})).toEqual([])
  })
})

describe('the config rows', () => {
  const row = (key: string, layer: ConfigValue['layer']): ConfigValue => ({ key, value: '1', layer, source: '' })

  it('put what the system sets itself first, then its pillar, then the defaults, keeping the order inside a layer', () => {
    const sorted = configOrder([row('a', 'BuiltIn'), row('b', 'App'), row('c', 'System'), row('d', 'Pillar'), row('e', 'System'), row('f', 'App')])

    expect(sorted.map((r) => r.key)).toEqual(['c', 'e', 'd', 'b', 'f', 'a'])
  })
})

describe('the links tab', () => {
  const detail: SystemDetail = {
    id: 'aa.api', name: 'Aa API', kind: 'Api', islandId: 'aa', islandName: 'Alpha', file: 'pillars/aa.yaml', config: [],
    calls: [{ id: 'hub.db', name: 'Hub DB', kind: 'System', islandId: 'hub', islandName: 'Platform hub', found: false, lastSeen: null }, { id: 'ext.bureau', name: 'Bureau', kind: 'Vendor', islandId: '', islandName: '', found: false, lastSeen: null }],
    calledBy: [], gatewayCalls: [], gatewayCalledBy: [{ id: 'bb.api', name: 'Bb API', kind: 'System', islandId: 'bb', islandName: 'Beta', found: true, lastSeen: '2026-10-29' }],
    outsideCallers: ['mobile-app'], serviceTopics: ['aa.events'], subscriptions: [{ topic: 'aa.events', publisher: 'aa.api', consumer: 'bb.worker' }],
  }

  it('lists only the sections that have something, in reading order', () => {
    expect(linkSections(detail).map((s) => s.id)).toEqual(['calls', 'gatewayCalledBy', 'outside', 'topics', 'subscriptions'])
  })

  it('opens systems but not words, and names third parties as such', () => {
    const [calls, , outside] = linkSections(detail)
    expect(calls.items.map((i) => [i.id, i.where])).toEqual([['hub.db', 'Platform hub'], ['ext.bureau', 'Third party']])
    expect(outside.items).toEqual([{ id: null, name: 'mobile-app', where: 'Outside caller' }])
  })

  it('names a subscription by its topic, with who publishes it and who reads it', () => {
    const subs = linkSections(detail).find((s) => s.id === 'subscriptions')!
    expect(subs.items[0]).toEqual({ id: null, name: 'aa.events', where: 'aa.api → bb.worker' })
  })

  it('tags a link found in the telemetry with the day it was last seen, and a declared link as declared', () => {
    const [calls, gatewayCalledBy] = linkSections(detail)

    expect(calls.items.map((i) => i.origin)).toEqual([{ found: false, lastSeen: null }, { found: false, lastSeen: null }])
    expect(gatewayCalledBy.items[0].origin).toEqual({ found: true, lastSeen: '2026-10-29' })
    expect(originLabel(gatewayCalledBy.items[0].origin!)).toEqual({ text: 'Seen in calls', title: 'Found in the telemetry, last seen 2026-10-29' })
    expect(originLabel(calls.items[0].origin!)).toEqual({ text: 'Declared', title: 'Written in a registry file' })
  })

  it('shows a third-party building what it calls through the gateway, as seen in the telemetry', () => {
    const vendor: SystemDetail = {
      ...detail, id: 'ext.pyd', name: 'Payment disbursement service', kind: 'Api', calls: [], gatewayCalledBy: [], outsideCallers: [], serviceTopics: [], subscriptions: [],
      calledBy: [{ id: 'ldg.ledger-api', name: 'Ledger API', kind: 'System', islandId: 'ldg', islandName: 'Core Ledger', found: false, lastSeen: null }],
      gatewayCalls: [{ id: 'shp.orders-api', name: 'Orders API', kind: 'System', islandId: 'shp', islandName: 'Shipping', found: true, lastSeen: null }],
    }
    const sections = linkSections(vendor)
    expect(sections.map((s) => s.id)).toEqual(['calledBy', 'gatewayCalls'])
    expect(sections[1].items.map((i) => [i.id, i.where])).toEqual([['shp.orders-api', 'Shipping']])
    expect(originLabel(sections[1].items[0].origin!)).toEqual({ text: 'Seen in calls', title: 'Found in the telemetry' })
  })

  it('gives words that are not links no origin', () => {
    const outside = linkSections(detail).find((s) => s.id === 'outside')!
    expect(outside.items[0].origin).toBeUndefined()
  })

  it('has nothing for a system with no links at all', () => {
    expect(linkSections({ ...detail, calls: [], gatewayCalledBy: [], outsideCallers: [], serviceTopics: [], subscriptions: [] })).toEqual([])
  })
})

describe('the scope rows', () => {
  const scope = (patch: Partial<ScopeInfo> = {}): ScopeInfo => ({
    subscription: 'sub-name', subscriptionVia: 'name', workspace: 'ws-prd', serviceCode: 'ord', telemetryRole: 'OrdersApi', telemetryRoleVia: 'telemetry.role',
    resources: [], instances: null, problems: [], inventoryState: 'read', ...patch,
  })

  it('draws nothing for an environment without scope rules', () => {
    expect(scopeView(null)).toBeNull()
    expect(scopeView(undefined)).toBeNull()
  })

  it('lists what the rules give, each with how it was found, in words that name no one cloud', () => {
    expect(scopeView(scope())!.rows).toEqual([
      { key: 'account', value: 'sub-name', note: 'found by its name' },
      { key: 'telemetry store', value: 'ws-prd', note: 'from the environment' },
      { key: 'service code', value: 'ord', note: 'matched against resource names' },
      { key: 'telemetry role', value: 'OrdersApi', note: 'set on this system' },
    ])
  })

  it('says how the workspace was settled: by its name, or by an id that is given outright', () => {
    const note = (via: string | null) => scopeView(scope({ workspaceVia: via }))!.rows.find((r) => r.key === 'telemetry store')!.note

    expect(note('name')).toBe('found by its name')
    expect(note('id')).toBe('its id is given, so nothing is looked up')
    expect(note(null)).toBe('from the environment')
    expect(note('something-new')).toBe('from the environment')
  })

  it('leaves out a value the rules do not give instead of showing it empty', () => {
    const rows = scopeView(scope({ subscription: null, subscriptionVia: null, workspace: null, serviceCode: null, telemetryRole: null, telemetryRoleVia: null }))!.rows

    expect(rows).toEqual([])
  })

  it('adds the instance count as a row when the rules count one, and leaves it out when they do not', () => {
    expect(scopeView(scope({ instances: 3 }))!.rows.at(-1)).toEqual({ key: 'instances', value: '3', note: 'added up over the resources that are counted' })
    expect(scopeView(scope({ instances: 0 }))!.rows.at(-1)!.value).toBe('0') // a plan that runs nothing is a count, not a missing one
    expect(scopeView(scope({ instances: null }))!.rows.map((r) => r.key)).not.toContain('instances')
  })

  it('keeps the count of each resource', () => {
    const v = scopeView(scope({ resources: [{ name: 'a', type: 't', region: 'r', tenant: null, instances: 2 }, { name: 'b', type: 't', region: null, tenant: null, instances: null }] }))!

    expect(v.resources.map((r) => r.instances)).toEqual([2, null])
  })

  it('says where a derived role came from', () => {
    expect(scopeView(scope({ telemetryRoleVia: 'scope.telemetryRole' }))!.rows.at(-1)!.note).toBe('derived from the environment template')
  })

  it('sorts the resources by name and keeps the tenant', () => {
    const v = scopeView(scope({ resources: [{ name: 'b', type: 't', region: 'r', tenant: 'Acme Bank', instances: null }, { name: 'a', type: 't', region: null, tenant: null, instances: null }] }))!

    expect(v.resources.map((r) => r.name)).toEqual(['a', 'b'])
    expect(v.resources[1].tenant).toBe('Acme Bank')
  })

  it('explains an inventory that is not there yet, is missing or failed, and says nothing once read', () => {
    expect(scopeView(scope({ inventoryState: 'read' }))!.status).toBe('')
    expect(scopeView(scope({ inventoryState: 'waiting' }))!.status).toMatch(/first read/)
    expect(scopeView(scope({ inventoryState: 'none' }))!.status).toMatch(/No inventory source/)
    expect(scopeView(scope({ inventoryState: 'failed' }))!.status).toMatch(/failed/)
  })

  it('passes on the problems the rules could not settle', () => {
    expect(scopeView(scope({ problems: ['No resource found for x'] }))!.problems).toEqual(['No resource found for x'])
  })
})

describe('the links to a system\'s resources', () => {
  const res = (name: string, patch: Partial<ScopeResource> = {}): ScopeResource => ({ name, type: 't', ...patch })
  const portal = (name: string) => ({ name: 'Portal', url: `https://portal.example.test/${name}` })
  const scope = (resources: ScopeResource[]): ScopeInfo => ({
    subscription: null, subscriptionVia: null, workspace: null, serviceCode: null, telemetryRole: null, telemetryRoleVia: null,
    resources, instances: null, problems: [], inventoryState: 'read',
  })

  it('accepts only http and https addresses', () => {
    expect(isWebAddress('https://portal.example.test/x')).toBe(true)
    expect(isWebAddress('http://intranet.example.test/x')).toBe(true)
    expect(isWebAddress('javascript:alert(1)')).toBe(false)
    expect(isWebAddress('data:text/html,hi')).toBe(false)
    expect(isWebAddress('/relative')).toBe(false)
    expect(isWebAddress('')).toBe(false)
  })

  it('keeps the safe links of a resource and drops the rest', () => {
    const r = res('a', { links: [portal('a'), { name: 'Bad', url: 'javascript:alert(1)' }, { name: '', url: 'https://x.example.test/' }] })
    expect(resourceLinks(r)).toEqual([portal('a')])
  })

  it('has no links for a resource without link rules', () => {
    expect(resourceLinks(res('a'))).toEqual([])
    expect(resourceLinks(res('a', { links: null }))).toEqual([])
  })

  it('shows nothing on the overview when no resource has a link', () => {
    expect(overviewLinks(null)).toBeNull()
    expect(overviewLinks(scope([res('a'), res('b', { tenant: 'Acme' })]))).toBeNull()
  })

  it('puts a tenant resource on its tenant row, and everything else under Open in', () => {
    const v = overviewLinks(scope([res('a', { links: [portal('a')] }), res('t1', { tenant: 'Acme', links: [portal('t1')] }), res('t2', { tenant: 'Borealis', links: [portal('t2')] })]), ['acme'])!
    expect(v.onRows.get('acme')).toEqual([portal('t1')])
    expect(v.items).toEqual([{ resource: 'a', tenant: null, link: portal('a') }, { resource: 't2', tenant: 'Borealis', link: portal('t2') }])
  })

  it('keeps every tenant resource under Open in when no tenant has a row, with no limit', () => {
    const dbs = Array.from({ length: 9 }, (_, i) => res(`d${i}`, { tenant: `T${i}`, links: [portal(`d${i}`)] }))
    const v = overviewLinks(scope(dbs))!
    expect(v.items).toHaveLength(9)
    expect(v.onRows.size).toBe(0)
  })

  it('has no Open in items when every link is on a row', () => {
    const v = overviewLinks(scope([res('t1', { tenant: 'Acme', links: [portal('t1')] })]), ['Acme'])!
    expect(v.items).toEqual([])
    expect(v.onRows.size).toBe(1)
  })

  it('lists only the first few and says how many more there are', () => {
    const many = Array.from({ length: 9 }, (_, i) => res(`r${i}`, { links: [portal(`r${i}`)] }))
    const v = overviewLinks(scope(many))!
    expect(v.items).toHaveLength(6)
    expect(v.more).toBe(3)
  })
})

describe('the Logs sub-tabs', () => {
  const sec = (id: string, n: number) => ({ id, groups: Array.from({ length: n }, () => ({ at: '2026-11-01T10:00:00Z', text: 't', count: 1 })) }) as never
  it('writes the short title and the count', () => {
    expect(logTabLabel(sec('failed', 0))).toBe('5xx 0')
    expect(logTabLabel(sec('slow', 9))).toBe('Slow 9')
    expect(logTabLabel(sec('logs', 2))).toBe('Warnings and errors 2')
  })
  it('opens the chosen tab, else the first with entries, else the first', () => {
    const all = [sec('failed', 0), sec('slow', 3), sec('exceptions', 1)]
    expect(pickLogSection(all, 'exceptions')?.id).toBe('exceptions')
    expect(pickLogSection(all, '')?.id).toBe('slow')
    expect(pickLogSection(all, 'logs')?.id).toBe('slow')
    expect(pickLogSection([sec('failed', 0), sec('slow', 0)], '')?.id).toBe('failed')
    expect(pickLogSection([], '')).toBeUndefined()
  })
  it('names a link button after the store in its brackets, and keeps a whole name that has none', () => {
    expect(logLinkLabel('5xx in App Insights (appi-1)')).toEqual({ text: 'appi-1', title: '5xx in App Insights' })
    expect(logLinkLabel('5xx in App Insights')).toEqual({ text: '5xx in App Insights', title: '5xx in App Insights' })
  })
})

describe('where the numbers come from when a source is late', () => {
  const src = (source: string, ageSeconds: number, fresh: boolean, signals: string[]) => ({ source, ageSeconds, fresh, signals })

  it('says nothing when every source is fresh or the server did not say', () => {
    expect(sourceRows({ sources: null })).toEqual([])
    expect(sourceRows({ sources: [src('platform', 5, true, ['cpu'])] })).toEqual([])
  })

  it('lists the late source first with its age and what is left out, then the fresh ones with theirs', () => {
    const rows = sourceRows({ sources: [src('telemetry', 8, true, ['requests']), src('platform', 240, false, ['cpu', 'memory'])] })

    expect(rows).toEqual([
      { label: 'From platform', value: '4m ago, late: no cpu, memory', tone: 'stale' },
      { label: 'From telemetry', value: '8s ago', tone: '' },
    ])
  })

  it('is listed in the overview of a grey system too, after "none fresh"', () => {
    const rows = overviewRows(node({ state: 'Stale', sources: [src('inventory', 30, true, ['instances']), src('telemetry', 400, false, ['requests'])] }))

    expect(rows.map((r) => r.label)).toEqual(['Data', 'From telemetry', 'From inventory'])
    expect(rows[0]!.value).toBe('none fresh')
  })

  it('is listed in the overview of a system that still shows numbers', () => {
    const rows = overviewRows(node({ state: 'Healthy', sources: [src('platform', 240, false, ['cpu']), src('telemetry', 8, true, ['requests'])] }))

    expect(rows.map((r) => r.label)).toContain('From platform')
  })
})

describe('the Logs tab following the viewed time', () => {
  const T = Date.parse('2026-11-21T12:00:00Z')
  const MIN = 60_000
  it('does nothing while live', () => expect(logsFollow(null, null, 99_999)).toEqual({ due: false, wait: 0 }))
  it('reads at once when the page goes into the past, and when it comes back to live', () => {
    expect(logsFollow(null, T, 0)).toEqual({ due: true, wait: 0 })
    expect(logsFollow(T, null, 0)).toEqual({ due: true, wait: 0 })
  })
  it('keeps the logs it has until the time has moved five minutes', () => {
    expect(logsFollow(T, T + LOGS_FOLLOW_MS - 1, 99_999).due).toBe(false)
    expect(logsFollow(T, T - LOGS_FOLLOW_MS + 1, 99_999).due).toBe(false)
    expect(logsFollow(T, T + LOGS_FOLLOW_MS, LOGS_FOLLOW_GAP_MS)).toEqual({ due: true, wait: 0 })
    expect(logsFollow(T, T - LOGS_FOLLOW_MS, LOGS_FOLLOW_GAP_MS)).toEqual({ due: true, wait: 0 })
  })
  it('holds back a fast clock: a read too soon after the last waits for the rest of the ten seconds', () => {
    expect(logsFollow(T, T + 10 * MIN, 3_000)).toEqual({ due: true, wait: LOGS_FOLLOW_GAP_MS - 3_000 })
  })
  it('does not hold back a jump of an hour or more', () => {
    expect(logsFollow(T, T + 60 * MIN, 1)).toEqual({ due: true, wait: 0 })
    expect(logsFollow(T, T - 6 * 60 * MIN, 1)).toEqual({ due: true, wait: 0 })
  })
})

describe('the tags tab', () => {
  const res = (name: string, tags?: Record<string, string>, extra: Record<string, unknown> = {}) => ({ name, type: 't', tags, ...extra })
  const scope = (resources: any[]): ScopeInfo => ({ subscription: null, resources, instances: null, problems: [], inventoryState: 'read' } as unknown as ScopeInfo)

  it('is not offered when no resource has a tag', () => {
    expect(tagsView(null)).toBeNull()
    expect(tagsView(scope([res('a'), res('b', {})]))).toBeNull()
  })

  it('lists one resource with all its tags, sorted by key', () => {
    const v = tagsView(scope([res('a', { team: 'x', Env: 'prod' })]))!
    expect(v.shared).toEqual([])
    expect(v.resources[0].tags).toEqual([{ key: 'Env', value: 'prod' }, { key: 'team', value: 'x' }])
  })

  it('shows a tag with the same value on every resource once, and the rest per resource', () => {
    const v = tagsView(scope([res('b', { env: 'prod', tenant: 'B' }, { region: 'north' }), res('a', { env: 'prod', tenant: 'A' }, { tenant: 'Acme' })]))!
    expect(v.total).toBe(2)
    expect(v.shared).toEqual([{ key: 'env', value: 'prod' }])
    expect(v.resources.map((r) => r.name)).toEqual(['a', 'b'])
    expect(v.resources[0].tags).toEqual([{ key: 'tenant', value: 'A' }])
  })

  it('shares nothing when one resource lacks the tag or has another value, and keeps tag-less resources listed', () => {
    const v = tagsView(scope([res('a', { env: 'prod' }), res('b', { env: 'stg' }), res('c')]))!
    expect(v.shared).toEqual([])
    expect(v.resources.find((r) => r.name === 'c')!.tags).toEqual([])
  })
})
