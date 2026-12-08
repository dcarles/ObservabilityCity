import { describe, expect, it } from 'vitest'
import { DEFAULT_LAYERS, layerParams, LAYERS, layersLabel, parseFocus, parseLayers, toggleLayer } from '../../src/layers'

describe('layers from the address', () => {
  it('shows every layer but the dependencies when the address says nothing', () => {
    expect(parseLayers('')).toEqual({ traffic: true, messaging: true, dependencies: false })
    expect(parseLayers('?env=prod&islands=aa')).toEqual(DEFAULT_LAYERS)
  })

  it('hides what ?hide= names', () => {
    expect(parseLayers('?hide=traffic,messaging')).toMatchObject({ traffic: false, messaging: false })
    expect(parseLayers('?hide=traffic&hide=messaging')).toMatchObject({ traffic: false, messaging: false })
  })

  it('shows the dependencies when ?show= names them', () => {
    expect(parseLayers('?show=dependencies').dependencies).toBe(true)
  })

  it('ignores names that are not layers, and does not mind case or spaces', () => {
    expect(parseLayers('?hide=cars,%20Traffic%20,')).toMatchObject({ traffic: false, messaging: true })
    expect(parseLayers('?hide=databases,workers')).toEqual(DEFAULT_LAYERS) // the old layers are gone: an old address shows everything
    expect(parseLayers('?hide=')).toEqual(DEFAULT_LAYERS)
  })

  it('gives the address parameters back, so the view can be shared', () => {
    expect(layerParams(DEFAULT_LAYERS)).toEqual({ hide: '', show: '' })
    const state = toggleLayer(toggleLayer(DEFAULT_LAYERS, 'messaging'), 'dependencies')
    expect(layerParams(state)).toEqual({ hide: 'messaging', show: 'dependencies' })
    expect(parseLayers(`?hide=${layerParams(state).hide}&show=${layerParams(state).show}`)).toEqual(state)
  })
})

describe('what a layer covers', () => {
  it('has a label and a hint for every layer', () => {
    expect(LAYERS.map((l) => l.id)).toEqual(['traffic', 'messaging', 'dependencies'])
    for (const l of LAYERS) { expect(l.label).not.toBe(''); expect(l.hint).not.toBe('') }
  })

  it('says how many layers are off on the button, not counting the dependencies that are off to begin with', () => {
    expect(layersLabel(DEFAULT_LAYERS)).toBe('Layers')
    expect(layersLabel(toggleLayer(DEFAULT_LAYERS, 'traffic'))).toBe('Layers · 1 off')
    expect(layersLabel(toggleLayer(toggleLayer(DEFAULT_LAYERS, 'traffic'), 'messaging'))).toBe('Layers · 2 off')
    expect(layersLabel(toggleLayer(DEFAULT_LAYERS, 'dependencies'))).toBe('Layers')
  })
})

describe('parseFocus', () => {
  it('reads the island or vendor from the address, and is empty without one', () => {
    expect(parseFocus('?focus=ldg')).toBe('ldg')
    expect(parseFocus('?env=prod&focus=ext.payco')).toBe('ext.payco')
    expect(parseFocus('')).toBe('')
  })
})
