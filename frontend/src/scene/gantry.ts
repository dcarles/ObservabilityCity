import * as THREE from 'three'
import { canvasTexture, roundRect } from '../buildings/mk'
import { GROUND } from './island'

const W = 1280
const H = 400
const FONT = 'ui-monospace, Menlo, monospace'
/** The size of the click line at the bottom of the board, in canvas pixels (the board is 400 high). */
export const PROMPT_SIZE = 58

/** How the pillar stands, as the sign shows it: green (all fine), amber (something to check or keep an eye on), red (urgent attention only). */
export type SignLevel = 'ok' | 'amber' | 'red'

/** Cuts a sentence into at most `lines` lines that fit `width`, shrinking the type until it does; the last line ends with "…" if it still does not fit. */
export function fitLines(ctx: Pick<CanvasRenderingContext2D, 'measureText' | 'font'>, text: string, width: number, sizes: readonly number[], lines: number, weight = 800): { size: number; lines: string[] } {
  let best: { size: number; lines: string[] } = { size: sizes[sizes.length - 1], lines: [text] }
  for (const size of sizes) {
    ctx.font = `${weight} ${size}px ${FONT}`
    const words = text.split(/\s+/)
    const out: string[] = []
    let line = ''
    for (const w of words) {
      const next = line ? `${line} ${w}` : w
      if (ctx.measureText(next).width <= width || !line) line = next
      else { out.push(line); line = w }
    }
    if (line) out.push(line)
    best = { size, lines: out }
    if (out.length <= lines) return best
  }
  // still too long at the smallest size: keep the lines that fit and end the last with an ellipsis
  const kept = best.lines.slice(0, lines)
  kept[lines - 1] = `${kept[lines - 1].replace(/\s+\S*$/, '')}…`
  return { size: best.size, lines: kept }
}

/** How much bigger than the usual sign the one over an island's road should be, from how far away the camera stands to see the whole island (world units): a big island is framed from further away, so its sign would look small. Islands framed from 80 or less keep the usual size; it grows with the distance and stops at 1.8 times (from 144), so a big sign never hides the buildings behind it. */
export function signScale(framingDistance: number): number {
  return Math.min(1.8, Math.max(1, framingDistance / 80))
}

/**
 * A highway-style digital sign over the road at an island's gate: on one thick post at the right of the road, large enough to read from the usual camera distance and high enough to clear the pier and its board. It reads from both sides. Green says "All systems go",
 * amber (check or keep an eye) or red (urgent attention only) says the worst problem of the pillar in plain words, and the last line always says where to click for the executive summary. The sign is a hit target: the page opens
 * the summary from a click on it, and the camera stays where it is.
 */
export class Gantry {
  readonly object = new THREE.Group()
  /** The parts a click can land on; each carries `userData.gantryIsland`. */
  readonly hits: THREE.Object3D[] = []
  private readonly tex: THREE.CanvasTexture
  private key = ''
  private text: { name: string; line: string; prompt: string; level: SignLevel } = { name: '', line: '', prompt: '', level: 'ok' }

  constructor(x: number, z: number, islandId: string) {
    this.tex = canvasTexture(W, H, () => {})
    const steel = new THREE.MeshStandardMaterial({ color: '#7b828c', flatShading: true, roughness: 0.8 })
    const span = 16.2
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 13.4, 10), steel)
    post.position.set(span / 2, 6.7, 0)
    post.castShadow = true
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 0.9, 0.8, 0.8), steel)
    beam.position.set(0, 12.9, 0)
    beam.castShadow = true
    const back = new THREE.Mesh(new THREE.BoxGeometry(13.9, 4.45, 0.4), new THREE.MeshStandardMaterial({ color: '#14181e', roughness: 0.7 }))
    back.position.set(0, 10.1, 0.1)
    back.castShadow = true
    const lit = new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false })
    const face = new THREE.Mesh(new THREE.PlaneGeometry(13.5, 4.22), lit)
    face.position.set(0, 10.1, 0.42)
    // the same words on the back, for the islands whose gate faces away from the way the camera looks (the town is seen from every side)
    const rear = new THREE.Mesh(new THREE.PlaneGeometry(13.5, 4.22), lit)
    rear.position.set(0, 10.1, -0.22)
    rear.rotation.y = Math.PI
    const hang = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.6, 0.3), steel)
    hang.position.set(0, 12.3, 0)
    this.object.add(post, beam, back, face, rear, hang)
    for (const part of [back, face, rear]) { part.userData.gantryIsland = islandId; this.hits.push(part) }
    this.object.position.set(x, GROUND, z)
  }

  /** Makes the whole sign (board, words, post) bigger for an island that is framed from far away. */
  fit(framingDistance: number): void {
    const k = Math.round(signScale(framingDistance) * 20) / 20
    if (k !== this.object.scale.x) this.object.scale.setScalar(k)
  }

  /** What the sign says, for tests (a test page draws no pixels a test can read). */
  read(): { name: string; line: string; prompt: string; level: SignLevel } {
    return this.text
  }

  /** What the sign says now: the pillar's name, the line (the worst problem or "All systems go") and the prompt. Redrawn only when the words or the colour change. */
  set(name: string, line: string, prompt: string, level: SignLevel): void {
    const key = [name, line, prompt, level].join('|')
    if (key === this.key) return
    this.key = key
    this.text = { name, line, prompt, level }
    const c = level === 'ok' ? '#5be08c' : level === 'red' ? '#ff6b6b' : '#ffb534'
    const ctx = (this.tex.image as HTMLCanvasElement).getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = '#10141a'
    roundRect(ctx, 0, 0, W, H, 24)
    ctx.fill()
    ctx.strokeStyle = c
    ctx.globalAlpha = 0.55
    ctx.lineWidth = 6
    roundRect(ctx, 10, 10, W - 20, H - 20, 18)
    ctx.stroke()
    ctx.globalAlpha = 1
    // no name line: the island's own sign says whose it is, so the sentence gets the board above a band of its own for the prompt, in the colour of the worst level
    ctx.fillStyle = c
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const fit = fitLines(ctx, line.toUpperCase(), W - 100, [96, 84, 74, 64, 56], 3)
    ctx.font = `800 ${fit.size}px ${FONT}`
    const mid = 146
    const gap = fit.size * 1.1
    fit.lines.forEach((t, i) => ctx.fillText(t, W / 2, mid + (i - (fit.lines.length - 1) / 2) * gap, W - 80))
    ctx.globalAlpha = 0.45
    ctx.fillRect(60, 298, W - 120, 3)
    ctx.globalAlpha = 1
    // the click line is as big as the board allows (it is what a person has to find from far away)
    ctx.font = `800 ${PROMPT_SIZE}px ${FONT}`
    ctx.fillText(prompt.toUpperCase(), W / 2, 346, W - 80)
    this.tex.needsUpdate = true
  }
}
