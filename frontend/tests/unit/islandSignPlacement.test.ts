import { describe, expect, it } from 'vitest'
import { boxesTouch, coversIsland, placeSigns, type SignIsland } from '../../src/islandSignPlacement'

/** A round island of radius r at (cx, cy) on the screen, whose outer side points along `out`. */
function island(id: string, cx: number, cy: number, r: number, out: { x: number; y: number }, extra: Partial<SignIsland> = {}): SignIsland {
  const polygon = Array.from({ length: 24 }, (_, i) => ({ x: cx + Math.cos((i / 24) * Math.PI * 2) * r, y: cy + Math.sin((i / 24) * Math.PI * 2) * r }))
  return { id, polygon, centre: { x: cx, y: cy }, outward: out, full: { w: 120, h: 22 }, code: { w: 36, h: 22 }, vendor: false, ...extra }
}
const VIEW = { w: 1500, h: 1000 }
const box = (s: { x: number; y: number }, size: { w: number; h: number }) => ({ x: s.x - size.w / 2, y: s.y - size.h / 2, w: size.w, h: size.h })

describe('where an island name sign goes', () => {
  it('puts the full name on the outer side of its island, touching neither the island nor anything else', () => {
    const a = island('a', 700, 300, 40, { x: 0, y: -1 })
    const spots = placeSigns([a], VIEW)
    const s = spots.get('a')!
    expect(s.mode).toBe('full')
    expect(s.y).toBeLessThan(300 - 40) // above the island
    expect(coversIsland(box(s, a.full), a.polygon)).toBe(false)
  })

  it('on the bottom half the outer side is below the island', () => {
    const s = placeSigns([island('a', 700, 700, 40, { x: 0, y: 1 })], VIEW).get('a')!
    expect(s.y).toBeGreaterThan(700 + 40)
  })

  it('falls back to above the island when its outer side is taken by a neighbour', () => {
    const a = island('a', 700, 600, 40, { x: 0, y: 1 })
    const blocker = island('b', 700, 690, 40, { x: 0, y: 1 }) // sits right below a
    const spots = placeSigns([a, blocker], VIEW)
    const s = spots.get('a')!
    expect(s.mode).toBe('full')
    expect(s.y).toBeLessThan(600)
  })

  it('shrinks to the code when the full name does not fit, and swaps back to the name when there is room', () => {
    // two islands side by side, close: outer sides and above hold only a short sign
    const wide = (id: string, cx: number) => island(id, cx, 500, 30, { x: 0, y: -1 }, { full: { w: 400, h: 22 } })
    const crowded = placeSigns([wide('a', 600), wide('b', 900)], VIEW)
    expect([...crowded.values()].some((s) => s.mode === 'code')).toBe(true)
    const roomy = placeSigns([wide('a', 300), wide('b', 1100)], VIEW)
    expect([...roomy.values()].every((s) => s.mode === 'full')).toBe(true)
  })

  it('hides a sign that fits nowhere, and never covers another island or sign', () => {
    const many = Array.from({ length: 12 }, (_, i) => island(`i${i}`, 200 + (i % 4) * 70, 300 + Math.floor(i / 4) * 60, 30, { x: 0, y: -1 }, { vendor: i % 2 === 0 }))
    const spots = placeSigns(many, VIEW)
    const placed = [...spots].map(([id, s]) => ({ id, b: box(s, s.mode === 'code' ? many[0].code! : many[0].full) }))
    for (const p of placed) for (const o of many) if (o.id !== p.id) expect(coversIsland(p.b, o.polygon)).toBe(false)
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) expect(boxesTouch(placed[i].b, placed[j].b)).toBe(false)
    expect(spots.size).toBeLessThan(many.length) // some of the crowd stay hidden
  })

  it('gives a third party only its outer side, full name', () => {
    const v = island('v', 700, 300, 20, { x: 0, y: -1 }, { vendor: true, code: null })
    const blocker = island('b', 700, 250, 60, { x: 0, y: -1 })
    expect(placeSigns([v, blocker], VIEW).has('v')).toBe(false)
    expect(placeSigns([v], VIEW).get('v')?.mode).toBe('full')
  })

  it('keeps signs inside the screen', () => {
    const edge = island('a', 700, 20, 15, { x: 0, y: -1 })
    const s = placeSigns([edge], VIEW).get('a')
    if (s) expect(s.y - 11).toBeGreaterThanOrEqual(0)
  })
})
