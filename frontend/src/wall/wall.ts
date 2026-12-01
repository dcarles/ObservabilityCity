// Wall mode, put together: the director decides, the strip shows, and this moves the camera.

import type * as THREE from 'three'
import type { ConnectionState } from '../connection'
import type { Snapshot } from '../types'
import type { Focus } from './attention'
import { WallDirector, type Stop } from './director'
import { stripModel } from './stripModel'
import { WallStrip } from './strip'

/** Where the town's camera stands to look at something. */
/** `azimuth` (radians round the target) is the side to look from: an island's or a building's front. Without it the camera keeps the side it is on. `tall` marks a building taller than the camera was first set for: on the wall it is stood back and lifted above the status strip, as an island is. */
export interface TownPlace { target: THREE.Vector3; distance: number; azimuth?: number; tall?: boolean }

/** What the wall moves: the town's camera, or the dashboard's scroll position. `P` says where it can go. */
export interface WallCamera<P = TownPlace> {
  /** Where the camera should stand to look at this, or null when it is not on screen. */
  focusOf(focus: Focus): P | null
  /** Moves the camera. `cut` jumps there at once; otherwise it glides. */
  go(place: P, cut: boolean): void
  home(cut: boolean): void
  /** Keeps a building's name board up while the camera is on it (null for none). */
  select(id: string | null): void
}

const clock = (fraction: number): string => {
  const minutes = Math.floor(fraction * 24 * 60)
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

export class WallMode<P = TownPlace> {
  readonly director: WallDirector
  readonly strip = new WallStrip()
  private snap: Snapshot | null = null
  private connection: ConnectionState = 'connecting'

  constructor(hold: number, private readonly camera: WallCamera<P>, overview = 0, overviewIsland = 0) {
    this.director = new WallDirector(hold, undefined, overview, overviewIsland)
  }

  /** The timings to run with from now on: set before each snapshot, from the address and the town's own defaults. */
  setTimings(t: { hold: number; overview: number; overviewIsland: number }): void {
    this.director.configure(t.hold, t.overview, t.overviewIsland)
  }

  onSnapshot(s: Snapshot, now: number): void {
    this.snap = s
    const stop = this.director.update(s, now)
    this.draw(now) // before the camera moves: where an island fits on the screen depends on how tall the strip is with this caption
    if (stop) this.show(stop)
  }

  tick(now: number): void {
    const stop = this.director.tick(now)
    this.draw(now)
    if (stop) this.show(stop)
  }

  setConnection(state: ConnectionState): void {
    this.connection = state
    this.strip.setConnection(state)
  }

  private show(stop: Stop): void {
    this.camera.select(stop.focus.kind === 'building' ? stop.focus.id : null)
    if (stop.focus.kind === 'home') { this.camera.home(stop.cut); return }
    const f = this.camera.focusOf(stop.focus)
    // a place that is not on screen (an island the view left out) is skipped by going home, never left half-way
    if (f) this.camera.go(f, stop.cut)
    else this.camera.home(stop.cut)
  }

  private draw(now: number): void {
    const s = this.snap
    if (!s) return
    this.strip.render({
      model: stripModel(s),
      townName: s.townName,
      environmentName: s.environmentName,
      caption: this.director.current?.headline ? this.director.current.detail ?? '' : this.director.current?.caption ?? '',
      headline: this.director.current?.headline,
      note: this.director.note?.text ?? null,
      clock: clock(s.dayFraction),
    })
    this.strip.setPulse(this.director.pulsing(now))
    this.strip.setConnection(this.connection)
  }

  /** What the wall is doing, for tests. */
  status() {
    return {
      mode: this.director.mode,
      stop: this.director.current ? { key: this.director.current.key, kind: this.director.current.kind, caption: this.director.current.caption, headline: this.director.current.headline ?? null, cut: this.director.current.cut } : null,
      note: this.director.note?.text ?? null,
      cuts: this.director.cuts,
      strip: this.strip.read(),
    }
  }
}
