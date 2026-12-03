// What the inspector drawer says, as pure functions: a system's numbers in, rows and sentences out.

import { groupWords, withGroupWords } from './groupLabel'
import { regionLabel } from './deadLetters'
import type { ConfigValue, HealthState, ScheduleSnapshot, IncidentSnapshot, JobSnapshot, LinkRef, LogGroup, LogSection, NodeSnapshot, ResourceLink, ScopeInfo, ScopeResource, SettingLayer, SystemDetail } from './types'
import { inboundSplitText } from './inbound'
import { isThrottled, limitRange, partLabel, partName, throttleWho, worstPart } from './tenants'
import { isAbsent, isUnmonitored, QUIET_TEXT } from './signals'
import { formatAge, formatCount, formatMs, formatRate, formatWait, plaqueText, resourceUse } from './visuals'

export type Tone = 'ok' | 'warn' | 'bad' | 'stale' | ''

export const stateTone = (s: HealthState): Tone => (s === 'Healthy' ? 'ok' : s === 'Degraded' ? 'warn' : s === 'Down' ? 'bad' : 'stale')

const pct = (v: number, digits = 0): string => `${(v * 100).toFixed(digits)}%`

/** What a missing app says: it names the cloud the environment says it uses (scope.cloud), and the inventory when it does not say. */
export const notFoundText = (cloud?: string | null): string => `not found in ${cloud ? cloud : 'the inventory'}`

const jobName = (j: { name: string; region?: string | null }): string => (j.region ? `${j.name} (${j.region})` : j.name)

/** The jobs of a function that are failing or late, in words. */
export function jobReasons(n: Pick<NodeSnapshot, 'jobs'>, now: number = Date.now()): string[] {
  return (n.jobs ?? []).flatMap((j) =>
    j.status === 'Failed' ? [`Job ${jobName(j)} failed its last run${j.lastRun ? ` at ${dayTime(j.lastRun, now)}` : ''}.`]
      : j.status === 'Overdue' ? [`Job ${jobName(j)} should have run${j.next ? ` at ${dayTime(j.next, now)}` : ''} and has not.`]
        : [])
}

/** In words, why the system is not healthy. Empty for a healthy one. Each line names the number and the line it crossed. */
/**
 * For a store with a database for each tenant: which tenant is closest to its limit and how close (`past` says which line it is past), whether that tenant is
 * turning requests away, and how many more are over the amber line. Null when the store has no tenants or its busiest tenant is under the line (the plain wording then says what is wrong).
 */
export function tenantHot(n: NodeSnapshot, past: string): string | null {
  // a database with no tenants that is split into parts: the same words, without a tenant's name
  if (!n.tenants && n.parts && n.utilisation != null && n.utilisation >= n.resourceAmber) {
    const part = worstPart(n)
    if (part && part.utilisation != null) {
      const word = part.kind === 'Shared' ? partName(part) : `${partLabel(n)} ${part.name}`
      const turning = (part.throttled ?? 0) >= n.throttleAmber && (part.throttled ?? 0) > 0 ? `, turning away ${pct(part.throttled!, 1)} of its requests` : ''
      const hotCount = n.parts.filter((p) => p.state === 'Degraded' || p.state === 'Down').length
      const rest = hotCount > 1 ? `; ${hotCount - 1} other ${partLabel(n)}${hotCount === 2 ? ' is' : 's are'} in trouble too` : n.parts.length > 1 ? '; the rest of it is fine' : ''
      const pastPart = part.utilisation >= n.resourceRed ? `past the red line of ${pct(n.resourceRed)}` : part.utilisation >= n.resourceAmber ? `past the amber line of ${pct(n.resourceAmber)}` : past
      return `${word.charAt(0).toUpperCase()}${word.slice(1)} is at ${pct(part.utilisation)} of its capacity (${pastPart})${turning}${rest}.`
    }
  }
  const live = (n.tenants ?? []).filter((u) => u.state !== 'Stale' && u.utilisation != null)
  if (live.length === 0) return null
  const sorted = [...live].sort((a, b) => b.utilisation! - a.utilisation!)
  const top = sorted[0]
  if (top.utilisation! < n.resourceAmber) return null
  // a database split into parts says which part is in trouble, with that part's own numbers, and that the rest is fine
  const part = worstPart(top)
  if (part && part.utilisation != null) {
    const word = part.kind === 'Shared' ? partName(part) : `${partLabel(n)} ${part.name}`
    const turning = (part.throttled ?? 0) >= n.throttleAmber && (part.throttled ?? 0) > 0 ? `, turning away ${pct(part.throttled!, 1)} of its requests` : ''
    const hotCount = (top.parts ?? []).filter((p) => p.state === 'Degraded' || p.state === 'Down').length
    const rest = hotCount > 1 ? `; ${hotCount - 1} other ${partLabel(n)}${hotCount === 2 ? ' is' : 's are'} in trouble too` : (top.parts ?? []).length > 1 ? '; the rest of it is fine' : ''
    const more = sorted.slice(1).filter((u) => u.utilisation! >= n.resourceAmber).length
    const pastPart = part.utilisation >= n.resourceRed ? `past the red line of ${pct(n.resourceRed)}` : part.utilisation >= n.resourceAmber ? `past the amber line of ${pct(n.resourceAmber)}` : past
    return `${top.name}: ${word} is at ${pct(part.utilisation)} of its capacity (${pastPart})${turning}${rest}${more > 0 ? `; ${more} more tenant${more === 1 ? ' is' : 's are'} over the line` : ''}.`
  }
  const throttling = isThrottled(top, n.throttleAmber) ? `, turning away ${pct(top.throttled!, 1)} of its requests` : ''
  const others = sorted.slice(1).filter((u) => u.utilisation! >= n.resourceAmber).length
  return `${top.name} is at ${pct(top.utilisation!)} of its capacity (${past})${throttling}${others > 0 ? `; ${others} more tenant${others === 1 ? ' is' : 's are'} over the line` : ''}.`
}

/** The Overview's throttled figure for a database with no tenants that is split into parts: "32.8% · container audit-log". Null without parts in trouble. */
function nodePartWho(n: NodeSnapshot): string | null {
  const part = n.parts ? worstPart(n) : null
  if (!part || part.throttled == null || n.throttled == null || n.throttled < n.throttleAmber || n.throttled <= 0) return null
  return `${(n.throttled * 100).toFixed(1)}% · ${partName(part)}`
}

export function reasons(n: NodeSnapshot, cloud?: string | null): string[] {
  if (isUnmonitored(n)) return []
  if (n.app === 'Missing') return [`The app is ${notFoundText(cloud)}: the cloud has no resource of this name, so nothing here is shown as healthy.`]
  if (n.state === 'Stale') return ['No fresh data: the last reading is too old to trust, so nothing here is shown as healthy.']
  const jobs = jobReasons(n)
  if (n.state === 'Down') return jobs.length > 0 ? jobs : ['Down: the system is not answering.']
  const out: string[] = [...jobs]
  if (n.app === 'Stopped') out.push('The app is stopped, so this building is under construction and its jobs are not judged.')
  if (isAbsent(n, 'errors')) { /* nothing measures errors here, so there is nothing to say about them */ }
  else if (n.errorRate >= n.errorRed) out.push(`Errors are at ${pct(n.errorRate, 1)}, past the red line of ${pct(n.errorRed, 1)}.`)
  else if (n.errorRate >= n.errorAmber) out.push(`Errors are at ${pct(n.errorRate, 1)}, past the amber line of ${pct(n.errorAmber, 1)}.`)
  if (!isAbsent(n, 'latency') && n.latencyMs > n.slaLatencyMs) out.push(`Latency is ${formatMs(n.latencyMs)}, over the SLA of ${formatMs(n.slaLatencyMs)}.`)
  if (!isAbsent(n, 'instances') && n.instancesHealthy < n.instancesTotal) out.push(n.instancesHealthy === 0 && n.instancesTotal > 0 ? `None of the ${n.instancesTotal} instances is healthy, so it counts as down.` : `${n.instancesTotal - n.instancesHealthy} of ${n.instancesTotal} instances are unhealthy.`)
  const use = resourceUse(n)
  if (use >= n.resourceAmber) {
    const line = use >= n.resourceRed ? 'red' : 'amber'
    const past = `past the ${line} line of ${pct(line === 'red' ? n.resourceRed : n.resourceAmber)}`
    // a store with a database for each tenant says which tenant is hot, and whether it is turning requests away
    out.push(tenantHot(n, past) ?? `Resources are at ${pct(use)}, ${past}.`)
  }
  if (!isAbsent(n, 'throttled') && (n.throttled ?? 0) >= n.throttleAmber && (n.throttled ?? 0) > 0) {
    const who = throttleWho(n.tenants ?? [], n.throttleAmber) ?? nodePartWho(n)
    out.push(who ? `Turning away requests (throttled): ${who}.` : `Turning away ${pct(n.throttled!, 1)} of requests (throttled).`)
  }
  if (!isAbsent(n, 'backlog') && (n.oldestMessageSeconds ?? 0) >= n.backlogAmber && (n.oldestMessageSeconds ?? 0) > 0) out.push(`The oldest message has waited ${formatAge(n.oldestMessageSeconds!)}, past the ${formatAge(n.backlogAmber)} line.`)
  // the wait of a queue: how long a message arriving now waits (the backlog over the rate the consumers take messages out), judged when a limit holds and a queue has the rate; the count is judged only when the wait cannot be
  const byWait = judgesByWait(n)
  if (byWait && !isAbsent(n, 'backlog')) {
    const over = queuesOverWait(n)
    const shown = over.slice(0, 3).map((q) => q.stalled ? `${q.name}: ${formatCount(q.backlog ?? 0)} messages are waiting and none are being processed.` : `${q.name}: a new message waits about ${formatWait(q.waitSeconds!)}, past the limit of ${formatWait(n.waitAmberSeconds!)}.`)
    if (over.length > shown.length) shown.push(`${over.length - shown.length} more queues are over the limit.`)
    out.push(...shown)
  }
  if (!byWait && !isAbsent(n, 'backlog') && n.backlogCountAmber != null && (n.queueDepth ?? 0) >= n.backlogCountAmber) out.push(`${formatCount(n.queueDepth!)} message${n.queueDepth === 1 ? ' is' : 's are'} waiting, past the line of ${formatCount(n.backlogCountAmber)}.`)
  if (!isAbsent(n, 'deadLetters') && (n.deadLetters ?? 0) > 0) out.push(`${formatCount(n.deadLetters!)} message${n.deadLetters === 1 ? ' is' : 's are'} in the dead-letter queue.`)
  // a rule the server knows and this list does not must never leave an amber system "nothing to flag": say what the server says (tests/unit/degradedRules.test.ts keeps the lists in step)
  if (out.length === 0 && n.state === 'Degraded' && n.reason) out.push(`${n.reason.charAt(0).toUpperCase()}${n.reason.slice(1)}.`)
  return out
}

export interface Row {
  label: string
  value: string
  tone: Tone
}

/** The key numbers of a system, in reading order. Numbers a source does not give are left out, not shown as zero. */
/** What a database runs on, as the town names it: "Cosmos DB · Document". Null for any system that says no engine. */
export function engineText(n: Pick<NodeSnapshot, 'engine'>): string | null {
  return n.engine ? `${n.engine.name} · ${n.engine.typeName}` : null
}

/** `brokers` is how many brokers the hub has: with more than one, the town's message total is not this broker's own, and its label says so. */
export function overviewRows(n: NodeSnapshot, nameOf: (id: string) => string = (id) => id, cloud?: string | null, townMessages?: number | null, brokers = 1): Row[] {
  const engine = engineText(n)
  const rows = [...(engine ? [{ label: 'Engine', value: engine, tone: '' } as Row] : []), ...ownRows(n, nameOf, cloud)]
  // the broker's own building: what all the queues of the town take in, each queue counted where it is read. It comes from the systems that read the queues, so it is shown even when the broker itself has no fresh numbers.
  // A queue does not say which broker holds it, so with several brokers each shows the same town-wide number, labelled as the town's rather than as its own.
  return n.kind === 'Broker' && townMessages != null ? [{ label: brokers > 1 ? 'Messages (town)' : 'Messages', value: `${messageRate(townMessages)} msg/s through the queues`, tone: '' }, ...rows] : rows
}

function ownRows(n: NodeSnapshot, nameOf: (id: string) => string, cloud?: string | null): Row[] {
  if (isUnmonitored(n)) return [{ label: 'Data', value: 'no source configured', tone: '' }]
  if (n.app === 'Missing') return [{ label: 'App', value: notFoundText(cloud), tone: 'stale' }]
  if (n.state === 'Stale') return [{ label: 'Data', value: 'none fresh', tone: 'stale' }, ...sourceRows(n)]
  const rows: Row[] = []
  if (n.app === 'Running' || n.app === 'Stopped') rows.push({ label: 'App', value: n.app === 'Running' ? 'running' : 'stopped (under construction)', tone: n.app === 'Stopped' ? 'warn' : '' })
  if (!isAbsent(n, 'instances')) rows.push({ label: 'Instances', value: plaqueText(n), tone: n.instancesHealthy < n.instancesTotal ? 'warn' : '' })
  if (!isAbsent(n, 'requests')) rows.push({ label: 'Requests', value: `${formatRate(n.requestsPerSecond)}/s`, tone: '' })
  const split = isAbsent(n, 'requests') ? null : inboundSplitText(n, nameOf)
  if (split) rows.push({ label: 'Comes from', value: `${split}${n.inboundEstimated ? ' (estimated)' : ' (measured)'}`, tone: '' })
  if (!isAbsent(n, 'errors')) rows.push(n.quiet ? { label: 'Errors', value: QUIET_TEXT, tone: '' } : { label: 'Errors', value: pct(n.errorRate, 2), tone: n.errorRate >= n.errorRed ? 'bad' : n.errorRate >= n.errorAmber ? 'warn' : '' })
  if (!isAbsent(n, 'latency')) rows.push(n.quiet ? { label: 'Latency / SLA', value: QUIET_TEXT, tone: '' } : { label: 'Latency / SLA', value: `${formatMs(n.latencyMs)} / ${formatMs(n.slaLatencyMs)}`, tone: n.latencyMs > n.slaLatencyMs ? 'warn' : '' })
  if (!isAbsent(n, 'requests') && !isAbsent(n, 'instances')) rows.push({ label: 'Load', value: pct(n.load), tone: '' })
  const hot = (v: number) => (v >= n.resourceRed ? 'bad' : v >= n.resourceAmber ? 'warn' : '') as Tone
  if (n.cpu != null && !isAbsent(n, 'cpu')) rows.push({ label: 'CPU', value: pct(n.cpu), tone: hot(n.cpu) })
  if (n.memory != null && !isAbsent(n, 'memory')) rows.push({ label: 'Memory', value: pct(n.memory), tone: hot(n.memory) })
  if (n.utilisation != null && !isAbsent(n, 'utilisation')) rows.push({ label: 'Capacity used', value: pct(n.utilisation), tone: hot(n.utilisation) })
  if (n.throttled != null && !isAbsent(n, 'throttled')) rows.push({ label: 'Throttled', value: throttleWho(n.tenants ?? [], n.throttleAmber) ?? nodePartWho(n) ?? pct(n.throttled, 1), tone: n.throttled >= n.throttleRed ? 'bad' : n.throttled >= n.throttleAmber && n.throttled > 0 ? 'warn' : '' })
  const provisioned = limitRange(n.tenants ?? (n.limit != null ? [{ limit: n.limit }] : []))
  if (provisioned) rows.push({ label: 'Provisioned', value: provisioned, tone: '' })
  if (n.queueDepth != null && !isAbsent(n, 'backlog')) rows.push({ label: 'Waiting', value: `${formatRate(n.queueDepth)} messages`, tone: '' })
  if (n.oldestMessageSeconds != null && !isAbsent(n, 'backlog')) rows.push({ label: 'Oldest message', value: formatAge(n.oldestMessageSeconds), tone: n.oldestMessageSeconds >= n.backlogRed ? 'bad' : n.oldestMessageSeconds >= n.backlogAmber ? 'warn' : '' })
  if (n.deadLetters != null && !isAbsent(n, 'deadLetters')) rows.push({ label: 'Dead letters', value: formatCount(n.deadLetters), tone: n.deadLetters > 0 ? 'bad' : '' })
  rows.push(...sourceRows(n))
  return rows
}

/**
 * Where a system's numbers come from when one of the sources is late: a row for each source with how long ago it last answered, and for a late one the signals
 * that are left out because of it. Nothing when every source is fresh (the server then says nothing about them).
 */
export function sourceRows(n: Pick<NodeSnapshot, 'sources'>): Row[] {
  const sources = n.sources ?? []
  if (!sources.some((s) => !s.fresh)) return []
  return [...sources].sort((a, b) => Number(a.fresh) - Number(b.fresh) || a.source.localeCompare(b.source)).map((s) => ({
    label: `From ${s.source}`,
    value: s.fresh ? `${formatAge(s.ageSeconds)} ago` : `${formatAge(s.ageSeconds)} ago, late${s.signals.length > 0 ? `: no ${s.signals.join(', ')}` : ''}`,
    tone: (s.fresh ? '' : 'stale') as Tone,
  }))
}

const JOB_TONE: Record<JobSnapshot['status'], Tone> = { Ok: '', Failed: 'bad', Overdue: 'warn' }

/** One row for each scheduled job of a function, in each region: how it stands, when it last ran and when it runs next. Nothing for a building without jobs. */
export function jobRows(n: Pick<NodeSnapshot, 'jobs'> & { id?: string }, now: number = Date.now(), schedules?: readonly ScheduleSnapshot[]): Row[] {
  return (n.jobs ?? []).map((j) => {
    const mapped = schedules?.find((x) => (n.id === undefined || x.system === n.id) && x.job.toLowerCase() === j.name.toLowerCase())
    // with the island's schedules at hand, a job says which services it starts work for, or that the file does not say
    const target = !schedules ? null : mapped && mapped.services.length > 0 ? `starts ${mapped.services.join(', ')}` : 'not mapped'
    return {
      label: jobName(j),
      value: [j.status === 'Ok' ? 'ok' : j.status === 'Failed' ? 'failed' : 'overdue', j.lastRun ? `ran ${dayTime(j.lastRun, now)}` : null, j.next ? `next ${dayTime(j.next, now)}` : null, target].filter(Boolean).join(' · '),
      tone: JOB_TONE[j.status],
    }
  })
}

/** "sev 2, 3 open": the worst open incident of an island and how many there are. */
export function incidentSummary(incidents: readonly IncidentSnapshot[]): string {
  if (incidents.length === 0) return ''
  const worst = Math.min(...incidents.map((i) => i.severity))
  return `sev ${worst}, ${incidents.length} open`
}

export const SEVERITY_WORD: Record<number, string> = { 1: 'storm', 2: 'rain', 3: 'overcast', 4: 'light clouds' }

/**
 * "19:49" for a time today, "yesterday 00:00" or "tomorrow 00:00" a day either side, and "29 Oct 00:00" any other day, in the viewer's own time zone.
 * A daily job with only a time of day cannot be told from one that ran a week ago.
 */
export function dayTime(iso: string, now: number): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (v: number) => String(v).padStart(2, '0')
  const time = `${p(d.getHours())}:${p(d.getMinutes())}`
  const midnight = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()
  const days = Math.round((midnight(d) - midnight(new Date(now))) / 86_400_000)
  if (days === 0) return time
  if (days === -1) return `yesterday ${time}`
  if (days === 1) return `tomorrow ${time}`
  return `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })} ${time}`
}

/** "12:04:09" in the viewer's own time zone. */
export function clockTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (v: number) => String(v).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** "4 s ago", "2 min ago". */
export function ago(iso: string | null | undefined, now: number): string {
  if (!iso) return 'never'
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  return s < 90 ? `${s} s ago` : `${Math.round(s / 60)} min ago`
}

/** The four sections of the Logs tab, in the order they are shown, with the heading each has. */
export const LOG_SECTION_TITLE: Record<string, string> = {
  failed: '5xx requests',
  slow: 'Slow requests',
  logs: 'Warnings and errors',
  exceptions: 'Exceptions',
}

/** The heading of a section; the slow one says the line it is measured against. */
export function logSectionTitle(section: LogSection, slowOverMs: number): string {
  const title = LOG_SECTION_TITLE[section.id] ?? section.id
  return section.id === 'slow' ? `${title} (over ${formatMs(slowOverMs)})` : title
}

/** The text of a section's tab: its short title and how many entries it holds. The slow section's SLA line goes in the tab's tooltip, see logSectionTitle. */
export function logTabLabel(section: LogSection): string {
  return `${LOG_TAB_TITLE[section.id] ?? section.id} ${section.groups.length}`
}

const LOG_TAB_TITLE: Record<string, string> = { failed: '5xx', slow: 'Slow', logs: 'Warnings and errors', exceptions: 'Exceptions' }

/** The tab that shows: the chosen one when this system has it, otherwise the first with entries, otherwise the first. */
export function pickLogSection(sections: readonly LogSection[], chosen: string): LogSection | undefined {
  return sections.find((s) => s.id === chosen) ?? sections.find((s) => s.groups.length > 0) ?? sections[0]
}

/** A header link as a button: the store's own name when the link names one in brackets ("5xx in search (appi-1)"), the whole name when it does not. */
export function logLinkLabel(name: string): { text: string; title: string } {
  const m = /^(.*?)\s*\(([^()]+)\)$/.exec(name)
  return m ? { text: m[2], title: m[1] } : { text: name, title: name }
}

/** What an empty section says, so an empty list is never mistaken for a list that failed to load. */
export function logSectionEmpty(section: LogSection, window: string, before?: string): string {
  const what = { failed: 'No 5xx requests', slow: 'No slow requests', logs: 'No warnings or errors', exceptions: 'No exceptions' }[section.id] ?? 'Nothing'
  return before ? `${what} in the ${window} before ${before}.` : `${what} in the last ${window}.`
}

/** While a page looks at the past, the Logs tab follows the viewed time: it is read again once the time has moved this far from the time it was read for... */
export const LOGS_FOLLOW_MS = 5 * 60_000
/** ...but a clock that runs at speed does not make a read each frame: reads are at least this far apart, unless the time jumped by more than an hour. */
export const LOGS_FOLLOW_GAP_MS = 10_000
const LOGS_JUMP_MS = 60 * 60_000

/**
 * Whether the Logs tab is read again. <paramref name="read"/> is the viewed time the logs on screen were read for (null: they were read for now), <paramref name="viewed"/> the viewed time now
 * (null: live). Going into the past or back to live reads at once; moving through the past reads when the time has moved five minutes, at most once in ten seconds, and a jump of an hour
 * or more at once. `due` says it is time to read, `wait` how many milliseconds to hold off first when reading now would be too soon.
 */
export function logsFollow(read: number | null, viewed: number | null, sinceReadMs: number): { due: boolean; wait: number } {
  if (viewed === null && read === null) return { due: false, wait: 0 }
  if ((viewed === null) !== (read === null)) return { due: true, wait: 0 }
  const moved = Math.abs((viewed as number) - (read as number))
  if (moved < LOGS_FOLLOW_MS) return { due: false, wait: 0 }
  if (moved >= LOGS_JUMP_MS || sinceReadMs >= LOGS_FOLLOW_GAP_MS) return { due: true, wait: 0 }
  return { due: true, wait: LOGS_FOLLOW_GAP_MS - sinceReadMs }
}

/** How many times an entry repeated, written as "×4"; nothing for one. */
export function repeatLabel(group: LogGroup): string {
  return group.count > 1 ? `×${group.count}` : ''
}

/** What a request group adds to its text: its status and how long the newest one took. */
export function groupDetail(group: LogGroup): string {
  return [group.result, group.durationMs != null ? formatMs(group.durationMs) : null].filter((x): x is string => !!x).join(' · ')
}

/** The links in a section's header that are safe to draw (only http and https). */
export function sectionLinks(section: { links?: ResourceLink[] | null }): ResourceLink[] {
  return (section.links ?? []).filter((l) => l.name.length > 0 && isWebAddress(l.url))
}

export const LAYER_WORD: Record<SettingLayer, string> = {
  System: 'this system',
  Pillar: '{group} defaults',
  App: 'defaults.yaml',
  BuiltIn: 'built in',
}

/** Where a setting came from, in the town's words: the island's own defaults are called after its groupLabel ("team defaults"; "pillar defaults" by default). */
export function layerWord(layer: SettingLayer, groupLabel?: string | null): string {
  return withGroupWords(LAYER_WORD[layer], groupWords(groupLabel))
}

/** The settings with the ones the system sets itself first, since those are the ones someone chose. The order inside a layer is kept. */
export function configOrder(rows: readonly ConfigValue[]): ConfigValue[] {
  const rank: Record<SettingLayer, number> = { System: 0, Pillar: 1, App: 2, BuiltIn: 3 }
  return rows.map((r, i) => ({ r, i })).sort((a, b) => rank[a.r.layer] - rank[b.r.layer] || a.i - b.i).map((x) => x.r)
}

export interface LinkItem {
  /** The system to open on click; null for lines that are only words (a caller outside, a topic). */
  id: string | null
  name: string
  where: string
  /** Where a link between systems comes from: written in a registry file, or found in the telemetry (with the last day it was seen). Absent for lines that are not links. */
  origin?: LinkOrigin
}

export interface LinkOrigin {
  found: boolean
  /** yyyy-MM-dd of the last day the telemetry showed a found link; null for a declared one. */
  lastSeen: string | null
}

export interface LinkSection {
  id: string
  title: string
  items: LinkItem[]
}

const linkItem = (l: LinkRef): LinkItem => ({
  id: l.id,
  name: l.name,
  where: l.kind === 'Vendor' ? 'Third party' : l.islandName,
  origin: { found: l.found, lastSeen: l.lastSeen ?? null },
})

/** The words on a link's tag, and the hover text that says when it was last seen. */
export function originLabel(o: LinkOrigin): { text: string; title: string } {
  return o.found
    ? { text: 'Seen in calls', title: o.lastSeen ? `Found in the telemetry, last seen ${o.lastSeen}` : 'Found in the telemetry' }
    : { text: 'Declared', title: 'Written in a registry file' }
}

/** The Links tab: who this system calls and who calls it, through the gateway or not, and its messaging. Empty sections are left out. */
export function linkSections(d: SystemDetail): LinkSection[] {
  const sections: LinkSection[] = [
    { id: 'calls', title: 'Calls', items: d.calls.map(linkItem) },
    { id: 'calledBy', title: 'Called by', items: d.calledBy.map(linkItem) },
    { id: 'gatewayCalls', title: 'Calls through the gateway', items: d.gatewayCalls.map(linkItem) },
    { id: 'gatewayCalledBy', title: 'Called through the gateway by', items: d.gatewayCalledBy.map(linkItem) },
    { id: 'outside', title: 'Called from outside', items: d.outsideCallers.map((c) => ({ id: null, name: c, where: 'Outside caller' })) },
    { id: 'topics', title: 'Topics published', items: d.serviceTopics.map((t) => ({ id: null, name: t, where: 'Topic' })) },
    {
      id: 'subscriptions',
      title: 'Messages',
      items: d.subscriptions.map((s) => ({ id: null, name: s.topic, where: `${s.publisher} → ${s.consumer}` })),
    },
  ]
  return sections.filter((s) => s.items.length > 0)
}

export interface ScopeRow {
  key: string
  value: string
  /** How the value was found, in words. */
  note: string
}

export interface ScopeView {
  rows: ScopeRow[]
  resources: ScopeResource[]
  problems: string[]
  /** What the inventory is doing, when that matters; empty once it has been read. */
  status: string
}

const VIA: Record<string, string> = {
  explicit: 'named in the environment file',
  name: 'found by its name',
  tag: 'found by its tag',
  'telemetry.role': 'set on this system',
  'scope.telemetryRole': 'derived from the environment template',
}

const WORKSPACE_VIA: Record<string, string> = {
  id: 'its id is given, so nothing is looked up',
  name: 'found by its name',
}

const INVENTORY: Record<string, string> = {
  none: 'No inventory source is configured, so only what the rules say on their own is shown.',
  waiting: 'Waiting for the first read of the inventory.',
  failed: 'The last read of the inventory failed. What was read before is shown.',
  read: '',
}

/**
 * The "where it lives" part of the Config tab. Null when the environment has no scope rules at all (nothing is drawn); a value the rules do not give
 * is left out, not shown empty.
 */
export function scopeView(s: ScopeInfo | null | undefined): ScopeView | null {
  if (!s) return null
  const rows: ScopeRow[] = []
  if (s.subscription) rows.push({ key: 'account', value: s.subscription, note: VIA[s.subscriptionVia ?? ''] ?? '' })
  if (s.workspace) rows.push({ key: 'telemetry store', value: s.workspace, note: WORKSPACE_VIA[s.workspaceVia ?? ''] ?? 'from the environment' })
  if (s.serviceCode) rows.push({ key: 'service code', value: s.serviceCode, note: 'matched against resource names' })
  if (s.telemetryRole) rows.push({ key: 'telemetry role', value: s.telemetryRole, note: VIA[s.telemetryRoleVia ?? ''] ?? '' })
  if (s.instances != null) rows.push({ key: 'instances', value: String(s.instances), note: 'added up over the resources that are counted' })
  const resources = [...s.resources].sort((a, b) => a.name.localeCompare(b.name))
  return { rows, resources, problems: [...s.problems], status: INVENTORY[s.inventoryState] ?? '' }
}

/** Only http and https addresses become links, whatever the server sent. */
export function isWebAddress(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

/** The links of one resource that are safe to draw. None when the environment has no link rules for it. */
export function resourceLinks(r: ScopeResource): ResourceLink[] {
  return (r.links ?? []).filter((l) => l.name.length > 0 && isWebAddress(l.url))
}

export interface OverviewLinks {
  /** Links that sit in the "Open in" section: a system's own resources, then any tenant resource with no Tenants row on the Overview. */
  items: { resource: string; tenant: string | null; link: ResourceLink }[]
  /** Links of a tenant's resource, by the lower-cased tenant name, for the tenant's own row. */
  onRows: Map<string, ResourceLink[]>
  /** Links of the system's own resources beyond the ones listed. Tenant resources are always all listed. */
  more: number
}

const OVERVIEW_LINK_LIMIT = 6

/**
 * The links of the Overview tab. A tenant resource whose tenant has a row there (`rowTenants`, the names that row shows) goes on that row; every other link
 * goes under "Open in". Null when no resource has a link, so a town without link rules shows nothing.
 */
export function overviewLinks(s: ScopeInfo | null | undefined, rowTenants: Iterable<string> = []): OverviewLinks | null {
  if (!s) return null
  const rows = new Set([...rowTenants].map((t) => t.toLowerCase()))
  const own: OverviewLinks['items'] = []
  const rest: OverviewLinks['items'] = []
  const onRows = new Map<string, ResourceLink[]>()
  for (const r of s.resources) {
    for (const link of resourceLinks(r)) {
      if (!r.tenant) own.push({ resource: r.name, tenant: null, link })
      else if (rows.has(r.tenant.toLowerCase())) onRows.set(r.tenant.toLowerCase(), [...(onRows.get(r.tenant.toLowerCase()) ?? []), link])
      else rest.push({ resource: r.name, tenant: r.tenant, link })
    }
  }
  if (own.length === 0 && rest.length === 0 && onRows.size === 0) return null
  return { items: [...own.slice(0, OVERVIEW_LINK_LIMIT), ...rest], onRows, more: Math.max(0, own.length - OVERVIEW_LINK_LIMIT) }
}

/** Messages a second in as few digits as say something: 120, 3.4, 0.05. */
export function messageRate(perSecond: number): string {
  return perSecond >= 10 ? `${Math.round(perSecond)}` : perSecond >= 1 ? perSecond.toFixed(1) : perSecond.toFixed(2)
}

/** Whether the system is judged by how long a message waits: a limit holds now and at least one queue has both its backlog and the rate its consumers take messages out. */
export function judgesByWait(n: Pick<NodeSnapshot, 'waitAmberSeconds' | 'queues'>): boolean {
  return n.waitAmberSeconds != null && (n.queues ?? []).some((q) => q.backlog != null && q.outPerSecond != null)
}

/** The queues over the wait limit: the stalled ones first (most waiting first), then the longest waits. */
export function queuesOverWait(n: Pick<NodeSnapshot, 'waitAmberSeconds' | 'queues'>): NonNullable<NodeSnapshot['queues']> {
  const line = n.waitAmberSeconds
  if (line == null) return []
  return (n.queues ?? []).filter((q) => q.stalled === true || (q.waitSeconds != null && q.waitSeconds >= line))
    .sort((a, b) => Number(b.stalled === true) - Number(a.stalled === true) || (a.stalled === true ? (b.backlog ?? 0) - (a.backlog ?? 0) : (b.waitSeconds ?? 0) - (a.waitSeconds ?? 0)))
}

/** How many of a queue's busiest kinds of message the drawer lists before the rest go behind "more". */
export const TYPES_SHOWN = 5

/** Messages a second of one kind, in words: nothing under a hundredth of a message a second is written as zero. */
export function typeRate(perSecond: number): string {
  return perSecond > 0 && perSecond < 0.01 ? 'under 0.01 msg/s' : `${messageRate(perSecond)} msg/s`
}

/** The kinds of message one queue handled: the busiest few, and what is left behind them (how many kinds and their rates added up), plus all of them for the full list. */
export interface QueueTypes {
  top: { name: string; text: string }[]
  all: { name: string; text: string }[]
  /** Kinds past the busiest few, including the quietest ones the source left out; null when there are none. */
  more: { count: number; text: string; cut: number } | null
  total: string
}

/** One queue a consumer reads, as a row of the drawer: its name, what waits and what is dead-lettered in words, and the link to its dead letters. */
export interface QueueRegionLink { region: string; count: number; link: ResourceLink | null }
/** The queue's own page in the cloud portal, in one namespace; label is its region when the queue is in several namespaces. */
export interface QueuePageLink { name: string; url: string; label: string | null }
export interface QueueRow { name: string; text: string; tone: Tone; link: ResourceLink | null; types: QueueTypes | null; regions: QueueRegionLink[]; pages: QueuePageLink[] }

/** A queue's kinds of message for the drawer. Null when the environment does not measure them (no list at all) or the queue handled none. */
export function queueTypes(q: Pick<NonNullable<NodeSnapshot['queues']>[number], 'types' | 'typesCut'>): QueueTypes | null {
  const listed = [...(q.types ?? [])].sort((a, b) => b.perSecond - a.perSecond || a.type.localeCompare(b.type))
  if (listed.length === 0) return null
  const all = listed.map((t) => ({ name: t.type, text: typeRate(t.perSecond) }))
  const rest = listed.slice(TYPES_SHOWN)
  const cut = q.typesCut ?? 0
  const restRate = rest.reduce((a, t) => a + t.perSecond, 0)
  return {
    top: all.slice(0, TYPES_SHOWN),
    all,
    more: rest.length + cut > 0 ? { count: rest.length + cut, text: cut > 0 ? `${typeRate(restRate)} and more` : typeRate(restRate), cut } : null,
    total: `${messageRate(listed.reduce((a, t) => a + t.perSecond, 0))} msg/s`,
  }
}

/** The messages a second all the queues of the given systems take in, each queue counted where it is read (a message that crosses two queues is counted twice, as it is work for two). Null when no queue is measured. */
export function messagesPerSecond(nodes: readonly Pick<NodeSnapshot, 'queues' | 'state'>[]): number | null {
  const rates = nodes.filter((n) => n.state !== 'Stale').flatMap((n) => n.queues ?? []).map((q) => q.perSecond).filter((x): x is number => x != null)
  return rates.length === 0 ? null : rates.reduce((a, b) => a + b, 0)
}

/**
 * The queues a consumer reads, worst first (most dead letters, then the biggest backlog), as rows. A number nothing measures is left out of the words, and a
 * link that is not a web address is dropped. Nothing for a system that reads no queue.
 */
/** What a queue's row says about waiting: how long a message arriving now waits and how fast the consumers take messages out, or that nothing is taken out. Null when the rate is not measured or nothing waits. */
function queueWaitText(q: NonNullable<NodeSnapshot['queues']>[number]): string | null {
  if (q.backlog == null) return null
  if (q.outPerSecond == null) return null
  if (q.stalled) return 'none being processed'
  if (q.backlog <= 0) return 'nothing waiting'
  return q.waitSeconds != null ? `a new message waits about ${formatWait(q.waitSeconds)} (${messageRate(q.outPerSecond)} msg/s processed)` : null
}

export function queueRows(n: Pick<NodeSnapshot, 'queues'>): QueueRow[] {
  const rows = (n.queues ?? []).map((q) => {
    const parts = [q.backlog != null ? `${Math.round(q.backlog)} waiting` : null, q.deadLetters != null ? `${Math.round(q.deadLetters)} dead` : null, q.perSecond != null ? `${messageRate(q.perSecond)} msg/s` : null, queueWaitText(q)].filter((p): p is string => p !== null)
    const web = (l?: ResourceLink | null) => (l && l.name !== '' && /^https?:\/\//i.test(l.url) ? l : null)
    // dead letters in several regions: each region has its own count and its own support tool, so the one link for all is not shown
    const regions = (q.deadLetterRegions ?? []).filter((r) => r.count > 0).map((r) => ({ region: regionLabel(r), count: Math.round(r.count), link: web(r.link) }))
    const link = regions.length > 0 ? null : web(q.link)
    const pages = (q.queueLinks ?? []).filter((l) => web(l)).map((l) => ({ name: l.name, url: l.url, label: l.label ?? null }))
    return { q, row: { name: q.name, text: parts.join(' · ') || 'no numbers', tone: ((q.deadLetters ?? 0) > 0 ? 'bad' : '') as Tone, link, types: queueTypes(q), regions, pages } }
  })
  return rows.sort((a, b) => (b.q.deadLetters ?? 0) - (a.q.deadLetters ?? 0) || (b.q.backlog ?? 0) - (a.q.backlog ?? 0) || a.q.name.localeCompare(b.q.name)).map((r) => r.row)
}

/** What kind of outside place a vendor's building is, for the inspector and the lists: a third party, or one of the company's own services outside the monitored platform, with its island when it shares one. */
export function vendorWhere(v?: { internal: boolean; islandName?: string | null }): string {
  return (v?.internal ? 'Internal service' : 'Third party') + (v?.islandName ? `, ${v.islandName}` : '')
}

export interface TagRow { key: string; value: string }
export interface TagsResource { name: string; type: string; place: string; tags: TagRow[] }
export interface TagsView {
  /** How many resources the system has. */
  total: number
  /** Tags with the same value on every resource, shown once. Empty when there is a single resource. */
  shared: TagRow[]
  /** Each resource with the tags that are not shared. */
  resources: TagsResource[]
}

const byKey = (a: TagRow, b: TagRow) => a.key.localeCompare(b.key, undefined, { sensitivity: 'base' })

/**
 * What the Tags tab shows: the tags of the system's resources, as the cloud provider keeps them. A tag with the same value on every resource is
 * listed once; each resource then lists only what differs. Null when no resource has a tag, so the tab is not offered.
 */
export function tagsView(s: ScopeInfo | null | undefined): TagsView | null {
  if (!s || !s.resources.some((r) => r.tags && Object.keys(r.tags).length > 0)) return null
  const all = [...s.resources].sort((a, b) => a.name.localeCompare(b.name))
  const tagsOf = (r: ScopeResource): Record<string, string> => r.tags ?? {}
  const first = all.length > 1 ? Object.entries(tagsOf(all[0])) : []
  const sharedKeys = new Set(first.filter(([k, v]) => all.every((r) => tagsOf(r)[k] === v)).map(([k]) => k))
  const shared = first.filter(([k]) => sharedKeys.has(k)).map(([key, value]) => ({ key, value })).sort(byKey)
  const resources = all.map((r) => ({
    name: r.name,
    type: r.type,
    place: [r.tenant, r.region].filter(Boolean).join(' · '),
    tags: Object.entries(tagsOf(r)).filter(([k]) => !sharedKeys.has(k)).map(([key, value]) => ({ key, value })).sort(byKey),
  }))
  return { total: all.length, shared, resources }
}
