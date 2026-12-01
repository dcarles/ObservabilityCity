// Name signs for the islands, seen from the air. From far away the buildings are too small to tell which island is which, so each island gets its name
// beside it, on the side with open sea (see islandSignPlacement). Close up the signs fade out. Plain DOM over the canvas, so the text stays sharp at any size.

import * as THREE from 'three'
import type { IslandLabel } from './scene/town'
import { placeSigns, type SignIsland } from './islandSignPlacement'

/** The camera's distance from what it looks at, up to which no sign shows, and the distance from which every sign is fully shown. */
export const LABELS_FROM = 110
export const LABELS_FULL = 190

/** How visible the signs are from this far away: 0 when close, 1 from the air, in between a fade. */
export function labelOpacity(distance: number): number {
  return Math.min(1, Math.max(0, (distance - LABELS_FROM) / (LABELS_FULL - LABELS_FROM)))
}

export class IslandLabels {
  private readonly el: HTMLElement
  private readonly tags = new Map<string, { tag: HTMLElement; full: { w: number; h: number }; code: { w: number; h: number } | null; wall: boolean }>()
  private readonly v = new THREE.Vector3()
  private shown: { id: string; name: string; mode: 'full' | 'code' | 'hidden' }[] = []

  constructor(host: HTMLElement = document.body) {
    this.el = document.createElement('div')
    this.el.id = 'island-labels'
    this.el.setAttribute('aria-hidden', 'true')
    host.appendChild(this.el)
  }

  private screen(x: number, z: number, camera: THREE.Camera, width: number, height: number): { x: number; y: number; behind: boolean } {
    this.v.set(x, 0.6, z).project(camera)
    return { x: ((this.v.x + 1) / 2) * width, y: ((1 - this.v.y) / 2) * height, behind: this.v.z >= 1 }
  }

  /** The sign's tag, made once, with the size of its name and of its code as they take on screen. */
  private tagOf(l: IslandLabel): { tag: HTMLElement; full: { w: number; h: number }; code: { w: number; h: number } | null; wall: boolean } {
    const wall = document.body.classList.contains('wall')
    let t = this.tags.get(l.id)
    if (t && t.wall === wall) return t
    const tag = t?.tag ?? document.createElement('div')
    if (!t) {
      tag.className = `island-label${l.vendor ? ' vendor' : ''}`
      tag.dataset.id = l.id
      tag.style.borderColor = l.color // each pillar's own colour; a third party's is neutral
      this.el.appendChild(tag)
    }
    tag.style.visibility = 'hidden'
    tag.style.display = ''
    tag.textContent = l.name
    const full = { w: tag.offsetWidth, h: tag.offsetHeight }
    let code: { w: number; h: number } | null = null
    if (l.code) { tag.textContent = l.code; code = { w: tag.offsetWidth, h: tag.offsetHeight } }
    tag.textContent = l.name
    t = { tag, full, code, wall }
    this.tags.set(l.id, t)
    return t
  }

  /** Puts each sign by its island for this frame. `distance` is how far the camera is from its target. */
  update(labels: readonly IslandLabel[], camera: THREE.Camera, distance: number, width: number, height: number): void {
    const opacity = labelOpacity(distance)
    this.el.style.opacity = String(opacity)
    this.el.hidden = opacity === 0
    if (opacity === 0) return
    const ids = new Set(labels.map((l) => l.id))
    for (const [id, t] of this.tags) if (!ids.has(id)) { t.tag.remove(); this.tags.delete(id) }

    const islands: SignIsland[] = []
    for (const l of labels) {
      const t = this.tagOf(l)
      const c = this.screen(l.x, l.z, camera, width, height)
      const out = this.screen(l.x + l.outX * 10, l.z + l.outZ * 10, camera, width, height)
      const dx = out.x - c.x, dy = out.y - c.y
      const len = Math.hypot(dx, dy) || 1
      const polygon = l.coast.map((p) => this.screen(p.x, p.z, camera, width, height))
      if (c.behind) continue
      islands.push({ id: l.id, polygon, centre: c, outward: { x: dx / len, y: dy / len }, full: t.full, code: t.code, vendor: l.vendor })
    }
    const spots = placeSigns(islands, { w: width, h: height })
    this.shown = []
    for (const l of labels) {
      const t = this.tags.get(l.id)!
      const spot = spots.get(l.id)
      this.shown.push({ id: l.id, name: l.name, mode: spot ? spot.mode : 'hidden' })
      if (!spot) { t.tag.style.display = 'none'; continue }
      t.tag.style.display = ''
      t.tag.style.visibility = ''
      t.tag.textContent = spot.mode === 'code' ? l.code! : l.name
      t.tag.style.transform = `translate(-50%, -50%) translate(${spot.x}px, ${spot.y}px)`
    }
  }

  /** The names on screen right now, with whether each is shown in full, as its code, or not at all. For tests. */
  names(): { id: string; name: string; shown: boolean; mode: 'full' | 'code' | 'hidden' }[] {
    return this.shown.map((s) => ({ id: s.id, name: s.name, shown: s.mode !== 'hidden' && !this.el.hidden, mode: s.mode }))
  }
}
