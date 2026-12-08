import { describe, expect, it } from 'vitest'
import { litWindowCount } from '../../src/buildings/windowMaterial'

describe('litWindowCount', () => {
  it('rounds the share of the wall up: 45% of 8 windows is 4', () => {
    expect(litWindowCount(0.45, 8)).toBe(4)
    expect(litWindowCount(0.45, 4)).toBe(2)
    expect(litWindowCount(0.45, 5)).toBe(3)
  })

  it('lights nothing at 0 and everything at 1, and a sliver of a share lights one', () => {
    expect(litWindowCount(0, 4)).toBe(0)
    expect(litWindowCount(1, 4)).toBe(4)
    expect(litWindowCount(0.02, 4)).toBe(1)
  })

  it('does not round up on a share that is a whole number of windows but for float noise', () => {
    expect(litWindowCount(0.5000001, 4)).toBe(2)
    expect(litWindowCount(0.75, 4)).toBe(3)
  })
})
