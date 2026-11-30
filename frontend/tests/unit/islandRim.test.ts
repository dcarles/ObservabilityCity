import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildIslandBody, makeOutline, setIslandRim } from '../../src/scene/island'

const rims = (body: THREE.Object3D): string[] => {
  const out: string[] = []
  body.traverse((o) => { if (o.name === 'health-rim') out.push(((o as THREE.Mesh).material as THREE.MeshBasicMaterial).color.getHexString()) })
  return out
}

describe('the health border of an island', () => {
  it('is only on islands that ask for it', () => {
    const outline = makeOutline(1, 20, 14)
    expect(rims(buildIslandBody(outline))).toEqual([])
    expect(rims(buildIslandBody(outline, true)).length).toBe(2) // the band and its glow
  })

  it('takes green, amber or red, deeper ones by day, and paints the band and the glow together', () => {
    const body = buildIslandBody(makeOutline(1, 20, 14), true)
    setIslandRim(body, 'red', false)
    expect(new Set(rims(body))).toEqual(new Set(['ff3d3d']))
    setIslandRim(body, 'amber', false)
    expect(new Set(rims(body))).toEqual(new Set(['ffb830']))
    setIslandRim(body, 'green', true)
    expect(new Set(rims(body))).toEqual(new Set(['2bff6e']))
    setIslandRim(body, 'red', true)
    expect(new Set(rims(body))).toEqual(new Set(['e01818']))
  })
})
