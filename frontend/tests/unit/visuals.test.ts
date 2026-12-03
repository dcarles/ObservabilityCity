import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { BUSY_MESSAGES, boatLoad, boatRate, MAX_FLOORS, MIN_BOAT_RATE, MAX_BOAT_RATE, carRate, MIN_CAR_RATE, beaconLevel, darkFloorsFor, floorsFor, formatAge, formatCount, formatRate, litFraction, speedFactor, spawnRate } from '../../src/visuals'
import type { Snapshot } from '../../src/types'

describe('floors', () => {
  it('follow the counted instances: 3 plans and 5 plans give 3 and 5 floors, and an uncounted system keeps one', () => {
    expect(floorsFor(3)).toBe(3)
    expect(floorsFor(5)).toBe(5)
    expect(floorsFor(0 || 1)).toBe(1)
  })


  it('gives one floor to each instance up to 20, and 21 or more look the same as 20', () => {
    const expected: Record<number, number> = { 1: 1, 2: 2, 3: 3, 4: 4, 8: 8, 9: 9, 15: 15, 16: 16, 20: 20, 21: 20, 65: 20, 500: 20 }
    for (const [instances, floors] of Object.entries(expected)) expect(floorsFor(Number(instances))).toBe(floors)
    expect(MAX_FLOORS).toBe(20)
  })

  it('never gives a building less than one floor, whatever the count', () => {
    for (const n of [0, -3, 0.4]) expect(floorsFor(n)).toBe(1)
  })

  it('darkens the share of unhealthy instances, at least one floor', () => {
    expect(darkFloorsFor(10, 10, 5)).toBe(0)
    expect(darkFloorsFor(10, 5, 4)).toBe(2)
    expect(darkFloorsFor(10, 9, 5)).toBe(1)
    expect(darkFloorsFor(10, 0, 5)).toBe(5)
    expect(darkFloorsFor(4, 3, 3)).toBe(1)
  })
})

describe('signals', () => {
  const base = { state: 'Healthy' as const, errorAmber: 0.01, errorRed: 0.05 }
  it('uses the system thresholds for the beacon', () => {
    expect(beaconLevel({ ...base, errorRate: 0.002 })).toBe('green')
    expect(beaconLevel({ ...base, errorRate: 0.02 })).toBe('amber')
    expect(beaconLevel({ ...base, errorRate: 0.2 })).toBe('red')
    expect(beaconLevel({ ...base, errorRate: 0, state: 'Stale' })).toBe('grey')
    // down is solid red whatever the error rate says
    expect(beaconLevel({ ...base, errorRate: 0, state: 'Down' })).toBe('red')
    expect(beaconLevel({ ...base, errorRate: 0.002, state: 'Down' })).toBe('red')
  })

  it('is amber for any system the server marks Degraded, even with every error number inside its line, and green only when it is healthy', () => {
    expect(beaconLevel({ ...base, errorRate: 0, state: 'Degraded' })).toBe('amber')
    expect(beaconLevel({ ...base, errorRate: 0, state: 'Healthy' })).toBe('green')
    expect(beaconLevel({ ...base, errorRate: 0.2, state: 'Degraded' })).toBe('red') // failing requests stay red
  })

  it('slows walkers as latency nears the SLA', () => {
    expect(speedFactor(100, 1000)).toBeGreaterThan(speedFactor(900, 1000))
    expect(speedFactor(5000, 1000)).toBe(0.25)
  })

  it('keeps lit windows between 10% and 100%', () => {
    expect(litFraction(0)).toBe(0.1)
    expect(litFraction(2)).toBe(1)
  })

  it('sends no cars to an idle building and grows slowly with traffic', () => {
    expect(spawnRate(0)).toBe(0)
    expect(spawnRate(1000)).toBeLessThan(spawnRate(100) * 4)
  })
})

describe('queue age', () => {
  it('reads as seconds, minutes or hours', () => {
    expect(formatAge(45)).toBe('45s')
    expect(formatAge(240)).toBe('4m')
    expect(formatAge(7200)).toBe('2.0h')
  })

  it('the calm fixture shows no dead letters and no late consumers', () => {
    const fx = JSON.parse(readFileSync(resolve(__dirname, '../../../shared-test-data/snapshots/calm.json'), 'utf8')) as Snapshot
    for (const n of fx.groups.flatMap((g) => g.nodes).filter((x) => x.kind === 'Worker')) {
      expect(n.deadLetters).toBe(0)
      expect(n.oldestMessageSeconds ?? 0).toBeLessThan(n.backlogAmber)
    }
  })
})

describe('golden snapshot from the backend', () => {
  const fixture = JSON.parse(readFileSync(resolve(__dirname, '../../../shared-test-data/snapshots/calm.json'), 'utf8')) as Snapshot

  it('has the shape the renderer expects', () => {
    expect(fixture.groups[0].isHub).toBe(true)
    for (const n of fixture.groups.flatMap((g) => g.nodes)) {
      expect(floorsFor(n.instancesTotal)).toBeGreaterThanOrEqual(1)
      expect(beaconLevel(n)).toBe('green')
      expect(litFraction(n.load)).toBeGreaterThan(0)
    }
  })
})

describe('cars leaving on a route', () => {
  it('never fall below one every 20 seconds for a link with a real share, however small', () => {
    expect(carRate(300, 0.001, 1, 0.4)).toBe(MIN_CAR_RATE)
    expect(carRate(2, 0.0001, 1, 0.4)).toBe(MIN_CAR_RATE)
  })

  it('follow the traffic above that, as before, and are not capped by the floor', () => {
    const busy = carRate(300, 0.8, 1, 0.4)
    expect(busy).toBeCloseTo(spawnRate(300) * 0.4 * 0.8, 9)
    expect(busy).toBeGreaterThan(MIN_CAR_RATE * 10)
    expect(carRate(300, 0.8, 1, 0.4)).toBeGreaterThan(carRate(300, 0.1, 1, 0.4))
  })

  it('send none when nothing is measured on the route, nothing arrives, or the cars are turned off', () => {
    expect(carRate(300, 0, 1, 0.4)).toBe(0)
    expect(carRate(0, 0.5, 1, 0.4)).toBe(0)
    expect(carRate(300, 0.5, 0, 0.4)).toBe(0)
  })

  it('shrink with the quality and town density settings, the floor too', () => {
    expect(carRate(300, 0.001, 0.5, 0.4)).toBeCloseTo(MIN_CAR_RATE * 0.5, 9)
  })
})

describe('boat rate', () => {
  it('sends no boats with no messages or no share', () => {
    expect(boatRate(0, 1)).toBe(0)
    expect(boatRate(10, 0)).toBe(0)
  })
  it('never sends fewer than one boat every 30 seconds on a lane with messages', () => {
    expect(boatRate(0.5, 0.01)).toBe(MIN_BOAT_RATE)
    expect(boatRate(300, 0.0001)).toBe(MIN_BOAT_RATE)
  })
  it('follows the messages above that, and is capped', () => {
    expect(boatRate(7, 1)).toBeGreaterThan(boatRate(7, 0.5))
    expect(boatRate(100, 1)).toBeGreaterThan(boatRate(10, 1))
    expect(boatRate(7, 1)).toBeGreaterThan(0.016 * Math.sqrt(7))
    expect(boatRate(100000, 1)).toBe(MAX_BOAT_RATE)
  })
  it('is never more than a quay can unload (a boat every few seconds), however busy', () => {
    expect(MAX_BOAT_RATE).toBeLessThanOrEqual(0.3)
    expect(boatRate(1800, 1)).toBe(MAX_BOAT_RATE)
  })
})

describe('boat load', () => {
  it('is 0 with no messages and 1 from the busy mark up', () => {
    expect(boatLoad(0)).toBe(0)
    expect(boatLoad(-3)).toBe(0)
    expect(boatLoad(BUSY_MESSAGES)).toBe(1)
    expect(boatLoad(BUSY_MESSAGES * 10)).toBe(1)
  })
  it('grows with the messages in between, so a busier lane always shows busier', () => {
    expect(boatLoad(10)).toBeGreaterThan(boatLoad(1))
    expect(boatLoad(100)).toBeGreaterThan(boatLoad(10))
    expect(boatLoad(1800)).toBeGreaterThan(boatLoad(100))
    expect(boatLoad(1800)).toBeLessThan(1)
  })
})

describe('a count of messages (dead letters) is a whole number, a rate keeps its decimals', () => {
  it('shows 2 and not 2.0, and thousands as k', () => {
    expect(formatCount(0)).toBe('0')
    expect(formatCount(2)).toBe('2')
    expect(formatCount(8)).toBe('8')
    expect(formatCount(11)).toBe('11')
    expect(formatCount(999)).toBe('999')
    expect(formatCount(1200)).toBe('1.2k')
  })

  it('leaves the rate formatter as it was', () => {
    expect(formatRate(2)).toBe('2.0')
    expect(formatRate(12)).toBe('12')
  })
})
