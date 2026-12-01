import * as THREE from 'three'
import { canvasTexture, roundRect } from '../buildings/mk'
import { GROUND } from './island'

const W = 1024
const H = 320
const FONT = 'ui-monospace, Menlo, monospace'

/** How bad the pillar is, as the sign shows it: green, amber (something to check), red (something is down or past its red line). */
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

/**
 * A highway-style digital sign over the road at an island's gate: on one post at the right of the road, high and narrow so it clears the pier and its board. It reads from both sides. Green says "All systems go",
 * amber or red says the worst problem of the pillar in plain words, and the last line always says where to click for the executive summary. The sign is a hit target: the page opens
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
    const span = 10.4
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 12, 8), steel)
    post.position.set(span / 2, 6, 0)
    post.castShadow = true
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 0.6, 0.5, 0.5), steel)
    beam.position.set(0, 11.7, 0)
    beam.castShadow = true
    const back = new THREE.Mesh(new THREE.BoxGeometry(8.9, 2.95, 0.3), new THREE.MeshStandardMaterial({ color: '#14181e', roughness: 0.7 }))
    back.position.set(0, 9.3, 0.1)
    back.castShadow = true
    const lit = new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false })
    const face = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 2.7), lit)
    face.position.set(0, 9.3, 0.28)
    // the same words on the back, for the islands whose gate faces away from the way the camera looks (the town is seen from every side)
    const rear = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 2.7), lit)
    rear.position.set(0, 9.3, -0.08)
    rear.rotation.y = Math.PI
    const hang = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.9, 0.2), steel)
    hang.position.set(0, 11.2, 0)
    this.object.add(post, beam, back, face, rear, hang)
    for (const part of [back, face, rear]) { part.userData.gantryIsland = islandId; this.hits.push(part) }
    this.object.position.set(x, GROUND, z)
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
    roundRect(ctx, 0, 0, W, H, 20)
    ctx.fill()
    ctx.strokeStyle = c
    ctx.globalAlpha = 0.5
    ctx.lineWidth = 4
    roundRect(ctx, 8, 8, W - 16, H - 16, 16)
    ctx.stroke()
    ctx.globalAlpha = 1
    ctx.fillStyle = c
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `700 34px ${FONT}`
    ctx.fillText(name.toUpperCase(), W / 2, 40, W - 70)
    const fit = fitLines(ctx, line.toUpperCase(), W - 80, [56, 48, 42, 36], 2)
    ctx.font = `800 ${fit.size}px ${FONT}`
    const mid = 148
    const gap = fit.size * 1.12
    fit.lines.forEach((t, i) => ctx.fillText(t, W / 2, mid + (i - (fit.lines.length - 1) / 2) * gap, W - 60))
    ctx.globalAlpha = 0.85
    ctx.font = `700 30px ${FONT}`
    ctx.fillText(prompt.toUpperCase(), W / 2, 277, W - 60)
    ctx.globalAlpha = 1
    this.tex.needsUpdate = true
  }
}
