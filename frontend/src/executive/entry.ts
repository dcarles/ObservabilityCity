// The way in to the executive summary from the dashboard and the architecture view: one button for each pillar, amber or red when something is wrong and green when nothing is.
// The town has its own way in (the sign over the island's road, scene/gantry.ts), which says the same through pillarLine().

import type { Snapshot } from '../types'
import { escapeHtml } from '../picker'
import { problemsOf, EXECUTIVE_SUMMARY, type Tone } from './problems'

export interface EntryState {
  level: Tone
  /** How many problems the pillar has now. */
  count: number
}

/** The state of every pillar of a snapshot, by the pillar's id. */
export function entryStates(s: Snapshot): Map<string, EntryState> {
  const out = new Map<string, EntryState>()
  for (const g of s.groups) out.set(g.id, { level: 'ok', count: 0 })
  for (const p of problemsOf(s)) {
    if (p.groupId == null) continue
    const e = out.get(p.groupId)
    if (!e) continue
    e.count++
    if (p.attention === 1) e.level = 'red'
    else if (e.level === 'ok') e.level = 'amber' // red only for urgent attention
  }
  return out
}

/** The button: its colour says how things stand, its words say how many things to check. `cls` is the page's own button class. */
export function entryButtonHtml(pillarId: string, state: EntryState | undefined, cls: string): string {
  const tone = !state || state.level === 'ok' ? 'ok' : state.level === 'amber' ? 'warn' : 'bad'
  const label = state && state.count > 0 ? `${EXECUTIVE_SUMMARY} · ${state.count} to check` : EXECUTIVE_SUMMARY
  return `<button class="${cls} es-btn ${tone}" data-summary="${escapeHtml(pillarId)}" title="What is wrong here in plain words, how serious it is, and how the week went">${escapeHtml(label)}</button>`
}
