// The executive summary's problems, as pure functions: a snapshot in, plain sentences with their figures out. A person who is not an engineer reads these, so each problem
// names the service and what is wrong with the number beside it ("Orders API is failing 10% of requests"), says what that means, and what to do about it. It never says more than the data shows: it does not claim anyone is affected.
// The words come from the same readings and lines that decided the colour (the rules in DegradedRules.cs, proved case by case in tests/unit/executiveProblems.test.ts); no AI.

import { dlqCount } from '../deadLetters'
import { judgesByWait, queuesOverWait } from '../inspectorModel'
import { isAbsent, isUnmonitored } from '../signals'
import { throttleWho, throttledUnits } from '../tenants'
import type { NodeSnapshot, Snapshot } from '../types'
import { formatAge, formatCount, formatMs, formatWait, resourceUse } from '../visuals'

/** How bad by the building's own lines: down (not responding), red or amber. */
export type Level = 'down' | 'red' | 'amber'
/** How much attention it deserves, for a person who is not an engineer: 1 urgent attention, 2 check if any impact, 3 keep an eye. The same table as ProblemFacts.LevelOf in the backend (proved by shared-test-data/problem-facts). */
export type Attention = 1 | 2 | 3
/** `new`: the problem started less than an hour ago and its figure has not moved since it was first seen. */
export type Trend = 'rising' | 'steady' | 'falling' | 'new'
export type ProblemKind = 'down' | 'missing' | 'nodata' | 'instances' | 'errors' | 'throttled' | 'capacity' | 'cpu' | 'memory' | 'wait' | 'oldest' | 'count' | 'slow' | 'job' | 'deadLetters' | 'other'

/** The attention a kind of problem deserves, from whether it is past its red line. Identical to ProblemFacts.LevelOf in the backend, which keeps it in the saved history. */
export function attentionLevel(kind: ProblemKind, red: boolean): Attention {
  switch (kind) {
    case 'down': return 1
    case 'errors': case 'throttled': case 'slow': return red ? 1 : 2
    case 'capacity': case 'cpu': case 'memory': case 'wait': case 'oldest': case 'count': return red ? 2 : 3
    case 'nodata': case 'other': return 3
    default: return 2 // instances, jobs, missing apps and dead letters: worth asking about
  }
}
/** The names of the three levels, and the short ones for a row's badge. */
export const ATTENTION_NAME: Record<Attention, string> = { 1: 'Urgent attention', 2: 'Check if any impact', 3: 'Keep an eye' }
export const ATTENTION_BADGE: Record<Attention, string> = { 1: 'Urgent', 2: 'Check impact', 3: 'Keep an eye' }

export interface Problem {
  /** Unique and stable while the problem lasts: its kind and the system's id. */
  key: string
  nodeId: string
  groupId: string | null
  /** The system's name, as the town shows it. */
  name: string
  level: Level
  /** 1 urgent attention, 2 check if any impact, 3 keep an eye. */
  attention: Attention
  kind: ProblemKind
  /** The sentence: the service, what is wrong, and the figure. */
  headline: string
  /** What it means for the business, in plain words. */
  meaning: string
  /** What a manager can do about it: who to ask and what to ask. */
  whatToDo: string
  /** The exact figures behind the sentence ("error rate 33.2%, red line 5%"), small type for the people who want them. */
  figures: string
  /** How many other systems call this one directly: the more there are, the more a failure spreads. */
  dependents: number
  /** How far past its amber line the reading is (reading / line); 0 when there is no line to measure against. */
  overshoot: number
  /** Which way the figure has moved over the last hour (or, when there is a frame from about half an hour ago, over the last half hour), when history says. */
  trend: Trend | null
  /** The stretch of time the trend looks at: the last hour, or the last half hour when history has a frame from then. */
  trendOver?: 'hour' | 'recent'
  /** When the figure keeps its pace: "about 2 h" until it reaches the red line, when it is rising towards one. */
  redIn: string | null
  /** The number the trend follows and the red line it is heading for, null when the problem has no single figure. */
  value: number | null
  /** For a stalled queue: its name, so the trend follows that queue's messages waiting. */
  queueName?: string
  redLine: number | null
  /** The amber line the figure is measured against, null when there is none. */
  amberLine?: number | null
}

/** A "36%" or "0.4%" a person can read: whole numbers from 10% up, one decimal below. */
export const share = (v: number): string => `${v >= 0.1 ? Math.round(v * 100) : (v * 100).toFixed(1).replace(/\.0$/, '')}%`
const exact = (v: number, digits = 1): string => `${(v * 100).toFixed(digits)}%`
const plural = (n: number, one: string, many = `${one}s`): string => `${formatCount(n)} ${n === 1 ? one : many}`
const are = (n: number): string => (n === 1 ? 'is' : 'are')

const LEVEL_RANK: Record<Level, number> = { down: 0, red: 1, amber: 2 }
const TREND_RANK: Record<string, number> = { rising: 0, new: 1, steady: 1, falling: 2, none: 1 }

type Parts = Omit<Problem, 'key' | 'nodeId' | 'groupId' | 'name' | 'dependents' | 'trend' | 'redIn' | 'attention'>

/** The first condition that holds for a system that is not down, with the others in `also`. Null when the system is fine by its own numbers. */
function conditions(n: NodeSnapshot): Parts[] {
  const out: Parts[] = []
  const name = n.name
  const store = n.kind === 'Database' || n.kind === 'Cache'

  // instances: some of them are not answering
  if (!isAbsent(n, 'instances') && n.instancesTotal > 0 && n.instancesHealthy < n.instancesTotal && n.instancesHealthy > 0) {
    const bad = n.instancesTotal - n.instancesHealthy
    out.push({
      level: 'amber', kind: 'instances', overshoot: bad / n.instancesTotal * 2,
      headline: `${name} has ${bad} of its ${n.instancesTotal} copies not responding`,
      meaning: 'It is still answering, but with less capacity than normal, so it has less room for a busy period.',
      whatToDo: 'Review with the team why some copies are not responding and whether they are coming back by themselves.',
      figures: `${n.instancesHealthy} of ${n.instancesTotal} instances healthy`, value: bad, redLine: n.instancesTotal,
    })
  }

  // errors
  if (!isAbsent(n, 'errors') && n.errorRate >= n.errorAmber) {
    const red = n.errorRate >= n.errorRed
    out.push({
      level: red ? 'red' : 'amber', kind: 'errors', overshoot: n.errorAmber > 0 ? n.errorRate / n.errorAmber : 1,
      headline: store ? `${name} is returning errors on ${share(n.errorRate)} of requests` : `${name} is failing ${share(n.errorRate)} of requests`,
      meaning: red ? 'A large share of its requests are failing at the moment.' : 'Some of its requests are failing. Callers often try again, so the effect may be small.',
      whatToDo: 'Review with the team what is causing the errors, whether anyone is affected and what is being done about it.',
      figures: `error rate ${exact(n.errorRate)}, amber line ${exact(n.errorAmber)}, red line ${exact(n.errorRed)}`, value: n.errorRate, redLine: n.errorRed, amberLine: n.errorAmber,
    })
  }

  // a store turning requests away
  const throttling = !isAbsent(n, 'throttled') && (n.throttled ?? 0) >= n.throttleAmber && (n.throttled ?? 0) > 0
  if (throttling) {
    const t = n.throttled!
    const who = throttleWho(n.tenants ?? [], n.throttleAmber)
    const hot = throttledUnits(n.tenants ?? [], n.throttleAmber)[0]
    out.push({
      level: t >= n.throttleRed ? 'red' : 'amber', kind: 'throttled', overshoot: n.throttleAmber > 0 ? t / n.throttleAmber : 1,
      headline: `${name} is under too much load and rejecting ${share(hot?.throttled ?? t)} of requests${hot ? ` for ${hot.name}` : ''}`,
      meaning: 'It cannot keep up with what is asked of it, so it turns some requests away. Callers usually try again.',
      whatToDo: 'Review with the team what is behind the load, whether anything is affected and whether it needs more capacity.',
      figures: `${who ?? `${exact(t)} rejected`}, amber line ${exact(n.throttleAmber)}, red line ${exact(n.throttleRed)}`, value: hot?.throttled ?? t, redLine: n.throttleRed, amberLine: n.throttleAmber,
    })
  }

  // capacity, CPU or memory
  const use = resourceUse(n)
  if (use >= n.resourceAmber) {
    const cpu = !isAbsent(n, 'cpu') ? n.cpu ?? 0 : 0
    const mem = !isAbsent(n, 'memory') ? n.memory ?? 0 : 0
    const cap = !isAbsent(n, 'utilisation') ? n.utilisation ?? 0 : 0
    const which: ProblemKind = cap >= cpu && cap >= mem ? 'capacity' : cpu >= mem ? 'cpu' : 'memory'
    const red = use >= n.resourceRed
    const words = which === 'capacity' ? `${name} has used ${share(use)} of its capacity` : which === 'cpu' ? `${name} is using ${share(use)} of its processing power` : `${name} is using ${share(use)} of its memory`
    out.push({
      level: red ? 'red' : 'amber', kind: which, overshoot: n.resourceAmber > 0 ? use / n.resourceAmber : 1,
      headline: words,
      meaning: which === 'capacity' ? 'It is close to the most it is set up to handle. It works for now, but there is little room left for a busy moment.' : 'It is working hard, so there is little room left for a busy moment.',
      whatToDo: 'Review with the team whether this is expected and whether more capacity is planned if it keeps up.',
      figures: `${which === 'capacity' ? 'capacity' : which === 'cpu' ? 'CPU' : 'memory'} ${exact(use, 0)}, amber line ${exact(n.resourceAmber, 0)}, red line ${exact(n.resourceRed, 0)}`, value: use, redLine: n.resourceRed, amberLine: n.resourceAmber,
    })
  }

  // messages waiting too long
  const byWait = judgesByWait(n) && !isAbsent(n, 'backlog')
  if (byWait) {
    const over = queuesOverWait(n)
    if (over.length > 0) {
      const stalled = over.find((q) => q.stalled)
      const slowest = [...over].filter((q) => !q.stalled).sort((a, b) => (b.waitSeconds ?? 0) - (a.waitSeconds ?? 0))[0]
      const more = over.length > 1 ? ` (${over.length} queues are over the limit)` : ''
      out.push({
        level: stalled ? 'red' : (slowest?.waitSeconds ?? 0) >= (n.waitRedSeconds ?? Infinity) ? 'red' : 'amber', kind: 'wait',
        overshoot: stalled ? 4 : n.waitAmberSeconds ? (slowest?.waitSeconds ?? 0) / n.waitAmberSeconds : 1,
        headline: stalled ? `${name} has stopped processing messages: ${plural(stalled.backlog ?? 0, 'message')} ${are(stalled.backlog ?? 0)} waiting` : `${name} is processing messages slower than normal`,
        meaning: stalled ? 'No messages are being picked up from it, so the work they carry is waiting. Nothing is lost. How much that matters depends on what the queue is for.' : 'Work is waiting longer than normal to be picked up. Nothing is lost.',
        whatToDo: stalled ? 'Review with the team what this queue is for, why nothing is being picked up and whether it matters.' : 'Review with the team whether the delay matters. It usually clears when the workers catch up.',
        figures: stalled ? `${stalled.name}: ${formatCount(stalled.backlog ?? 0)} waiting, none taken out${more}` : `${slowest.name}: a new message waits about ${formatWait(slowest.waitSeconds ?? 0)}, limit ${formatWait(n.waitAmberSeconds ?? 0)}${more}`,
        value: stalled ? (stalled.backlog ?? 0) : slowest?.waitSeconds ?? null, queueName: stalled?.name,
        redLine: stalled ? null : n.waitRedSeconds ?? null, amberLine: stalled ? null : n.waitAmberSeconds ?? null,
      })
    }
  } else if (!isAbsent(n, 'backlog') && (n.oldestMessageSeconds ?? 0) >= n.backlogAmber && (n.oldestMessageSeconds ?? 0) > 0) {
    const age = n.oldestMessageSeconds!
    out.push({
      level: age >= n.backlogRed ? 'red' : 'amber', kind: 'oldest', overshoot: n.backlogAmber > 0 ? age / n.backlogAmber : 1,
      headline: `${name} is processing messages slower than normal`,
      meaning: 'Work is waiting longer than normal to be picked up. Nothing is lost.',
      whatToDo: 'Review with the team whether the delay matters. It usually clears when the workers catch up.',
      figures: `oldest message has waited ${formatAge(age)}, amber line ${formatAge(n.backlogAmber)}, red line ${formatAge(n.backlogRed)}`, value: age, redLine: n.backlogRed, amberLine: n.backlogAmber,
    })
  }
  if (!byWait && !isAbsent(n, 'backlog') && n.backlogCountAmber != null && (n.queueDepth ?? 0) >= n.backlogCountAmber) {
    const depth = n.queueDepth!
    out.push({
      level: n.backlogCountRed != null && depth >= n.backlogCountRed ? 'red' : 'amber', kind: 'count', overshoot: depth / n.backlogCountAmber,
      headline: `${name} has ${plural(depth, 'message')} waiting to be processed`,
      meaning: 'More work is waiting than usual. If the workers are keeping up this clears by itself.',
      whatToDo: 'Usually clears by itself. If it does not, review with the team what is holding the work up.',
      figures: `${formatCount(depth)} waiting, amber line ${formatCount(n.backlogCountAmber)}${n.backlogCountRed != null ? `, red line ${formatCount(n.backlogCountRed)}` : ''}`, value: depth, redLine: n.backlogCountRed ?? null, amberLine: n.backlogCountAmber,
    })
  }

  // slow answers
  if (!isAbsent(n, 'latency') && n.latencyMs > n.slaLatencyMs) {
    const much = n.urgentLatencyMs != null && n.latencyMs >= n.urgentLatencyMs // far past the limit: the config's multiple of it
    out.push({
      level: much ? 'red' : 'amber', kind: 'slow', overshoot: n.slaLatencyMs > 0 ? n.latencyMs / n.slaLatencyMs : 1,
      headline: `${name} is ${much ? 'much ' : ''}slower than promised: answers are taking ${formatMs(n.latencyMs)}`,
      meaning: `It answers, but ${much ? 'far too ' : ''}slowly: answers are taking ${formatMs(n.latencyMs)} where ${formatMs(n.slaLatencyMs)} is the limit.`,
      whatToDo: 'Review with the team why it is slow and whether anyone has noticed.',
      figures: `answer time ${formatMs(n.latencyMs)}, limit ${formatMs(n.slaLatencyMs)}`, value: n.latencyMs, redLine: n.urgentLatencyMs ?? null, amberLine: n.slaLatencyMs,
    })
  }

  // scheduled jobs
  for (const j of n.jobs ?? []) {
    if (j.status === 'Ok') continue
    const label = j.region ? `${j.name} (${j.region})` : j.name
    out.push({
      level: 'amber', kind: 'job', overshoot: 2,
      headline: j.status === 'Failed' ? `${name}: the scheduled job ${label} failed` : `${name}: the scheduled job ${label} has not run when it should`,
      meaning: j.status === 'Failed' ? 'The last run of this job failed, so what it does (reports, clean-ups, batches) did not happen.' : 'This job should have run by now and has not, so what it does did not happen.',
      whatToDo: 'Review with the team why the job did not complete and whether it needs to run again.',
      figures: `${j.status === 'Failed' ? 'failed' : 'overdue'}${j.lastRun ? `, last run ${j.lastRun}` : ''}`, value: null, redLine: null,
    })
  }
  return out
}

function deadLettersProblem(n: NodeSnapshot): Parts | null {
  if (n.state === 'Stale' || isUnmonitored(n) || isAbsent(n, 'deadLetters')) return null
  const dead = dlqCount(n)
  if (dead <= 0) return null
  const queues = (n.queues ?? []).filter((q) => (q.deadLetters ?? 0) > 0)
  const where = queues.length > 1 ? ` in ${queues.length} queues` : queues.length === 1 ? ' in a queue' : ''
  return {
    level: 'amber', kind: 'deadLetters', overshoot: 1,
    headline: `${n.name} has ${plural(dead, 'dead letter')}${where}`,
    meaning: 'Dead letters (DLQ) are messages that failed again and again and were parked. That work has not been done until someone reviews them and sends them again.',
    whatToDo: 'Review with the team what is causing these messages to fail and what is needed to replay them.',
    figures: queues.length > 0 ? queues.slice(0, 3).map((q) => `${q.name}: ${formatCount(q.deadLetters ?? 0)}`).join(', ') + (queues.length > 3 ? ` and ${queues.length - 3} more` : '') : `${formatCount(dead)} dead letters`, value: dead, redLine: null,
  }
}

/** The problems of one system, worst first (without the trend, which needs history). */
export function problemsOfNode(n: NodeSnapshot, groupId: string | null, callers: ReadonlyMap<string, number> = new Map()): Problem[] {
  if (isUnmonitored(n)) return []
  const base = { nodeId: n.id, groupId, name: n.name, dependents: callers.get(n.id) ?? 0, trend: null, redIn: null }
  const make = (p: Parts): Problem => ({ ...base, ...p, attention: attentionLevel(p.kind, p.level !== 'amber'), key: `${p.kind}:${n.id}${p.kind === 'job' ? `:${p.headline}` : ''}` })
  const out: Problem[] = []
  if (n.app === 'Missing') {
    out.push(make({ level: 'red', kind: 'missing', overshoot: 0, headline: `${n.name} cannot be found in the cloud`, meaning: 'The cloud has no resource of this name, so nothing about it can be checked and it is not shown as healthy.', whatToDo: 'Review with the team whether it should exist and where it went.', figures: 'not found in the inventory', value: null, redLine: null }))
  } else if (n.state === 'Stale') {
    out.push(make({ level: 'amber', kind: 'nodata', overshoot: 0, headline: `${n.name} is not reporting`, meaning: 'The last reading is too old to trust, so it is not shown as healthy. It may be fine, but nobody can tell.', whatToDo: 'Review with the team whether it is expected to report and why it has gone quiet.', figures: 'no fresh data', value: null, redLine: null }))
  } else if (n.state === 'Down') {
    const none = n.instancesTotal > 0 && n.instancesHealthy === 0
    out.push(make({
      level: 'down', kind: 'down', overshoot: 0, headline: `${n.name} is down`,
      meaning: none ? `None of its ${n.instancesTotal} copies is responding, so anything that depends on it cannot use it.` : 'It is not responding, so anything that depends on it cannot use it.',
      whatToDo: 'Review with the team now what is causing it, what is being done and when it will be back.',
      figures: none ? `0 of ${n.instancesTotal} instances healthy` : 'no responses', value: null, redLine: null,
    }))
  } else {
    const found = conditions(n)
    if (found.length > 0) {
      const order = [...found].sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || b.overshoot - a.overshoot)
      const [first, ...rest] = order
      // the other conditions of the same system go into the first one's figures, so one system is one problem
      const extra = rest.filter((r) => r.kind !== 'job' || first.kind === 'job')
      out.push(make({ ...first, figures: [first.figures, ...extra.map((r) => r.figures)].join(' · '), meaning: extra.length > 0 ? `${first.meaning} It also shows: ${extra.map((r) => r.headline.replace(`${n.name} `, '')).join('; ')}.` : first.meaning }))
    } else if (n.state === 'Degraded') {
      const reason = n.reason ? `${n.reason.charAt(0).toUpperCase()}${n.reason.slice(1)}` : 'It is running outside its limits'
      out.push(make({ level: 'amber', kind: 'other', overshoot: 1, headline: `${n.name} is running outside its limits: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`, meaning: 'One of its readings is past the line set for it.', whatToDo: 'Review with the team what is behind it.', figures: reason, value: null, redLine: null }))
    }
  }
  const dead = deadLettersProblem(n)
  if (dead) out.push(make(dead))
  return out
}

/** How many systems call each system directly, across the whole snapshot. */
export function callerCounts(s: Pick<Snapshot, 'groups' | 'vendors'>): Map<string, number> {
  const counts = new Map<string, number>()
  const nodes = [...s.groups.flatMap((g) => g.nodes), ...s.vendors.map((v) => v.node)]
  for (const n of nodes) for (const to of new Set([...(n.calls ?? []), ...(n.gatewayCalls ?? [])])) counts.set(to, (counts.get(to) ?? 0) + 1)
  return counts
}

const kindRank = (p: Pick<Problem, 'kind'>): number => (p.kind === 'nodata' ? 2 : p.kind === 'deadLetters' ? 1 : 0)

/** The one order every view uses: urgent attention first, then check if any impact, then keep an eye; inside a level down first, then red over amber, dead letters after the other amber problems and systems with no reading last, then the system most others depend on, a worsening one before a steady one, and the biggest overshoot. */
export function compareProblems(a: Problem, b: Problem): number {
  return a.attention - b.attention
    || LEVEL_RANK[a.level] - LEVEL_RANK[b.level]
    || kindRank(a) - kindRank(b)
    || b.dependents - a.dependents
    || TREND_RANK[a.trend ?? 'none'] - TREND_RANK[b.trend ?? 'none']
    || b.overshoot - a.overshoot
    || a.name.localeCompare(b.name)
    || a.key.localeCompare(b.key)
}

/** All problems in a snapshot, in the shared order. `groupId` keeps only one pillar's systems; `before` is the snapshot an hour ago and `recent` the one about half an hour ago (with its age in hours), for the trend. */
export function problemsOf(s: Snapshot, opts: { groupId?: string | null; before?: Snapshot | null; recent?: Recent | null } = {}): Problem[] {
  const callers = callerCounts(s)
  const found: Problem[] = []
  for (const g of s.groups) {
    if (opts.groupId != null && g.id !== opts.groupId) continue
    for (const n of g.nodes) found.push(...problemsOfNode(n, g.id, callers))
  }
  if (opts.groupId == null) for (const v of s.vendors) found.push(...problemsOfNode(v.node, null, callers))
  if (opts.before || opts.recent) withTrends(found, opts.before ?? null, 1, opts.recent ?? null)
  return found.sort(compareProblems)
}

const before = (s: Snapshot): Map<string, NodeSnapshot> => new Map([...s.groups.flatMap((g) => g.nodes), ...s.vendors.map((v) => v.node)].map((n) => [n.id, n]))

/** A change smaller than this (a twentieth of the figure) is steady. */
const STEADY_BELOW = 0.05
/** A snapshot from earlier, and how long ago it was in hours. */
export interface Recent { snapshot: Snapshot; hours: number }

/**
 * Fills the trend and the time to red. When there is a frame from about half an hour ago the problem is judged against it: not there then = `new`, otherwise unchanged (under 5%)
 * is steady, bigger is rising and smaller is falling, so a problem that has been the same for half an hour never says "getting worse" because of what it was an hour ago.
 * Without that frame the hour-ago frame decides (not there an hour ago = `new`); without any frame there is no trend.
 */
export function withTrends(problems: Problem[], then: Snapshot | null, hours = 1, recent: Recent | null = null): void {
  const earlier = then ? before(then) : null
  const lately = recent ? before(recent.snapshot) : null
  for (const p of problems) {
    if (p.value == null) continue
    const wasProblem = (v: number | null): boolean => v != null && v > 0 && (p.amberLine == null || v >= p.amberLine)
    const hourOld = earlier?.get(p.nodeId)
    const hourAgo = hourOld ? oldValue(hourOld, p) : null
    const recentOld = lately?.get(p.nodeId)
    const lately30 = recentOld ? oldValue(recentOld, p) : null
    let was: number | null = null
    let span = hours
    let over: 'hour' | 'recent' = 'hour'
    if (recent && lately30 != null) {
      if (!wasProblem(lately30)) { p.trend = 'new'; continue }
      was = lately30; span = recent.hours; over = 'recent'
    } else if (hourAgo != null) {
      if (!wasProblem(hourAgo)) { p.trend = 'new'; continue }
      was = hourAgo
    }
    if (was == null) continue
    p.trendOver = over
    const delta = p.value - was
    const scale = Math.max(Math.abs(was), Math.abs(p.value), 1e-9)
    p.trend = Math.abs(delta) / scale < STEADY_BELOW ? 'steady' : delta > 0 ? 'rising' : 'falling'
    if (p.trend === 'rising' && p.redLine != null && p.value < p.redLine && span > 0) {
      const perHour = delta / span
      const left = (p.redLine - p.value) / perHour
      if (left > 0 && left <= 48) p.redIn = left < 1 ? 'less than an hour' : `about ${Math.round(left)} ${Math.round(left) === 1 ? 'hour' : 'hours'}`
    }
  }
}

function oldValue(n: NodeSnapshot, p: Problem): number | null {
  switch (p.kind) {
    case 'errors': return n.errorRate
    case 'throttled': return throttledUnits(n.tenants ?? [], 0).find((u) => u.name && p.headline.includes(`for ${u.name}`))?.throttled ?? n.throttled ?? 0
    case 'capacity': case 'cpu': case 'memory': return resourceUse(n)
    case 'oldest': return n.oldestMessageSeconds ?? 0
    case 'wait': if (p.queueName) return (n.queues ?? []).find((q) => q.name === p.queueName)?.backlog ?? 0
      return Math.max(0, ...(n.queues ?? []).map((q) => q.waitSeconds ?? 0))
    case 'count': return n.queueDepth ?? 0
    case 'slow': return n.latencyMs
    case 'deadLetters': return dlqCount(n)
    case 'instances': return n.instancesTotal - n.instancesHealthy
    default: return null
  }
}

/** The sentence for the trend, for the popup. */
export function trendText(p: Pick<Problem, 'trend' | 'redIn' | 'trendOver'>): string | null {
  const over = p.trendOver === 'recent' ? 'the last 30 minutes' : 'the last hour'
  if (p.trend === 'rising') return p.redIn ? `Rising over ${over}. At this pace it turns red in ${p.redIn}.` : `Rising over ${over}.`
  if (p.trend === 'falling') return `Falling over ${over}.`
  if (p.trend === 'steady') return `Steady over ${over}.`
  if (p.trend === 'new') return 'Started recently, so there is no trend yet.'
  return null
}

/** The sign's colour: green when all is well, amber while there is something to check or keep an eye on, red only for urgent attention. */
export type Tone = 'ok' | 'amber' | 'red'
export const toneOf = (problems: readonly Pick<Problem, 'attention'>[]): Tone => (problems.length === 0 ? 'ok' : problems.some((p) => p.attention === 1) ? 'red' : 'amber')

/** The line of a pillar's sign: "All systems go", or the worst problem with "+N more". */
export function pillarLine(problems: readonly Problem[]): { level: Tone; text: string } {
  if (problems.length === 0) return { level: 'ok', text: 'All systems go' }
  const [first] = problems
  return { level: toneOf(problems), text: `${first.headline}${problems.length > 1 ? ` +${problems.length - 1} more` : ''}` }
}

/** The words every entry point shares. */
export const EXECUTIVE_SUMMARY = 'Executive summary'
export const EXECUTIVE_PROMPT = 'Click here for executive summary'
