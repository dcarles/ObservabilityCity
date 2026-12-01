// What needs looking at on the wall: incidents first, then the problems of the executive summary in its one order (see executive/problems.ts). Pure: a snapshot in, a list out.

import type { GroupSnapshot, NodeSnapshot, Snapshot } from '../types'
import { problemsOf, type ProblemKind } from '../executive/problems'
import { formatCount } from '../visuals'

export type AttentionKind = 'incident' | 'down' | 'deadLetters' | 'degraded' | 'stale'

/** Where the camera goes: an island (the hub is 'hub'), one building, or the whole town. */
export interface Focus {
  kind: 'island' | 'building' | 'home'
  id: string
}

export interface Attention {
  /** Unique and stable while the trouble lasts: kind and the id of what it is about. */
  key: string
  /** What the trouble is about: an incident id or a system id (with ":dead" for its dead letters, which are a stop of their own). Stays the same when a degraded system goes down. */
  subject: string
  kind: AttentionKind
  focus: Focus
  /** What the caption says. */
  caption: string
  /** The name of the thing, for notes such as "Payments API is healthy again". */
  name: string
  /** The big words for a system's trouble, in plain words with the figure ("Orders API is failing 33% of requests"); absent for an incident. */
  headline?: string
  /** The line under it: what it means and the exact figures. */
  detail?: string
}

/** How bad each kind is, worst first. Dead letters come after degraded: nothing is down, but that work has not been done. */
export const RANK: Record<AttentionKind, number> = { incident: 0, down: 1, degraded: 2, deadLetters: 3, stale: 4 }

const KIND_OF: Record<ProblemKind, AttentionKind> = {
  down: 'down', missing: 'stale', nodata: 'stale', deadLetters: 'deadLetters',
  instances: 'degraded', errors: 'degraded', throttled: 'degraded', capacity: 'degraded', cpu: 'degraded', memory: 'degraded', wait: 'degraded', oldest: 'degraded', count: 'degraded', slow: 'degraded', job: 'degraded', other: 'degraded',
}

/** What the wall goes through: incidents first, then the problems of the executive summary in its order (down, red over amber, what most others depend on, getting worse, how far past its line). Pure: a snapshot in, a list out. */
export function attentionOf(s: Snapshot): Attention[] {
  const items: Attention[] = []
  const groups: Pick<GroupSnapshot, 'id' | 'displayName' | 'incidents' | 'nodes'>[] = s.groups
  // incidents first, the most severe (1 is the worst) first
  const incidents = groups.flatMap((g) => g.incidents.map((inc) => ({ g, inc }))).sort((a, b) => a.inc.severity - b.inc.severity)
  for (const { g, inc } of incidents) {
    items.push({
      key: `incident:${inc.id}`, subject: inc.id, kind: 'incident', focus: { kind: 'island', id: g.id }, name: g.displayName,
      caption: `Sev ${inc.severity} incident on ${g.displayName}: ${inc.title}`,
    })
  }
  for (const p of problemsOf(s)) {
    const kind = KIND_OF[p.kind]
    items.push({
      key: `${kind}:${p.nodeId}`, subject: kind === 'deadLetters' ? `${p.nodeId}:dead` : p.nodeId, kind, focus: { kind: 'building', id: p.nodeId }, name: p.name,
      caption: p.headline, headline: p.headline, detail: `${p.meaning} ${p.figures.charAt(0).toUpperCase()}${p.figures.slice(1)}.`,
    })
  }
  return items
}

/** "has 130 dead letters in q-orders", naming the queue with the most (and how many more queues have some). */
export function deadLettersText(n: Pick<NodeSnapshot, 'queues'>, total: number): string {
  const queues = (n.queues ?? []).filter((q) => (q.deadLetters ?? 0) > 0).sort((a, b) => (b.deadLetters ?? 0) - (a.deadLetters ?? 0) || a.name.localeCompare(b.name))
  const words = `${formatCount(total)} dead letter${total === 1 ? '' : 's'}`
  if (queues.length === 0) return `has ${words}`
  const more = queues.length - 1
  return `has ${words} in ${queues[0].name}${more > 0 ? ` and ${more} more queue${more === 1 ? '' : 's'}` : ''}`
}
