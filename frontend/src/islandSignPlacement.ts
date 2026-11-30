// Where each island's name sign goes on the screen. A sign never covers another island or another sign: it goes on the outer side of its island
// (away from the hub, where there is open sea), else above it, and when the full name does not fit it shrinks to the island's short code; when
// nothing fits it stays hidden until the camera is close enough for it to. Pure geometry, so it is tested without a renderer.

export interface Pt { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }

export interface SignIsland {
  id: string
  /** The coast as seen on the screen, in pixels. */
  polygon: readonly Pt[]
  /** The island's middle on the screen. */
  centre: Pt
  /** Which way is outwards (away from the hub) on the screen, as a unit vector. */
  outward: Pt
  /** The size of the sign with the full name, and with the short code (null when the island has none). */
  full: { w: number; h: number }
  code: { w: number; h: number } | null
  /** A third party's island only ever tries its outer side. */
  vendor: boolean
}

export interface SignSpot { mode: 'full' | 'code'; /** The middle of the sign, in pixels. */ x: number; y: number }

const GAP = 3

function inBox(p: Pt, b: Box): boolean {
  return p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h
}

function inPolygon(p: Pt, poly: readonly Pt[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

export function boxesTouch(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/** True when the island's ground lies under any part of the box. */
export function coversIsland(box: Box, polygon: readonly Pt[]): boolean {
  if (polygon.some((p) => inBox(p, box))) return true
  const corners = [{ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y }, { x: box.x, y: box.y + box.h }, { x: box.x + box.w, y: box.y + box.h }, { x: box.x + box.w / 2, y: box.y + box.h / 2 }]
  return corners.some((c) => inPolygon(c, polygon))
}

/** The point of the coast that lies furthest along the direction `d`. */
function extreme(polygon: readonly Pt[], d: Pt): Pt {
  let best = polygon[0], top = -Infinity
  for (const p of polygon) { const v = p.x * d.x + p.y * d.y; if (v > top) { top = v; best = p } }
  return best
}

/** A box of the given size that touches the coast on the side of `d` and reaches away from the island along `d`. */
function beside(isl: SignIsland, size: { w: number; h: number }, d: Pt): Box {
  const edge = extreme(isl.polygon, d)
  const reach = Math.abs(d.x) * size.w / 2 + Math.abs(d.y) * size.h / 2 + GAP
  const cx = edge.x + d.x * reach, cy = edge.y + d.y * reach
  return { x: cx - size.w / 2, y: cy - size.h / 2, w: size.w, h: size.h }
}

/**
 * Chooses a spot for every island's sign, in the order given (the earlier ones choose first). `viewport` keeps signs inside the screen; an island
 * that is itself off screen gets none.
 */
export function placeSigns(islands: readonly SignIsland[], viewport: { w: number; h: number }): Map<string, SignSpot> {
  const spots = new Map<string, SignSpot>()
  const taken: Box[] = []
  const up: Pt = { x: 0, y: -1 }
  for (const isl of islands) {
    const tries: { mode: 'full' | 'code'; size: { w: number; h: number }; d: Pt }[] = [{ mode: 'full', size: isl.full, d: isl.outward }]
    if (!isl.vendor) {
      tries.push({ mode: 'full', size: isl.full, d: up })
      if (isl.code) tries.push({ mode: 'code', size: isl.code, d: isl.outward }, { mode: 'code', size: isl.code, d: up })
    }
    for (const t of tries) {
      const box = beside(isl, t.size, t.d)
      if (box.x < 0 || box.y < 0 || box.x + box.w > viewport.w || box.y + box.h > viewport.h) continue
      if (taken.some((o) => boxesTouch(o, box))) continue
      if (islands.some((o) => o !== isl && coversIsland(box, o.polygon))) continue
      taken.push(box)
      spots.set(isl.id, { mode: t.mode, x: box.x + box.w / 2, y: box.y + box.h / 2 })
      break
    }
  }
  return spots
}
