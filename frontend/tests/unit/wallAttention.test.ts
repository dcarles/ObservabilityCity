import { describe, expect, it } from 'vitest'
import { attentionOf } from '../../src/wall/attention'
import type { NodeSnapshot } from '../../src/types'
import { healthyTown, withIncident, withState } from './wall.testutil'

describe('what needs looking at', () => {
  it('is nothing in a healthy town', () => {
    expect(attentionOf(healthyTown())).toEqual([])
  })

  it('puts incidents first, then systems that are down, then degraded, then no data', () => {
    let s = healthyTown()
    s = withState(s, 'ldg.ledger-db', 'Degraded', { errorRate: 0.03 })
    s = withState(s, 'ext.card-network', 'Stale')
    s = withState(s, 'pay.payments-api', 'Down')
    s = withIncident(s, 'fra', { id: 'inc-1', severity: 2, title: 'Screening is slow' })

    expect(attentionOf(s).map((a) => a.kind)).toEqual(['incident', 'down', 'degraded', 'stale'])
  })

  it('puts the worse incident first, then the system more others depend on first among those down', () => {
    let s = healthyTown()
    s = withIncident(s, 'ldg', { id: 'minor', severity: 4, title: 'Cloudy' })
    s = withIncident(s, 'pay', { id: 'major', severity: 1, title: 'Storm' })
    s = withState(s, 'ldg.statements-api', 'Down')
    s = withState(s, 'ldg.ledger-api', 'Down')

    expect(attentionOf(s).map((a) => a.subject)).toEqual(['major', 'minor', 'ldg.ledger-api', 'ldg.statements-api'])
  })

  it('sends the camera to the island for an incident and to the building for a system', () => {
    let s = withIncident(healthyTown(), 'pay', { id: 'i', severity: 2, title: 'Card network slow' })
    s = withState(s, 'ldg.ledger-api', 'Down')

    const [incident, down] = attentionOf(s)
    expect(incident.focus).toEqual({ kind: 'island', id: 'pay' })
    expect(down.focus).toEqual({ kind: 'building', id: 'ldg.ledger-api' })
  })

  it('gives each system trouble the big words and the line under them, and an incident neither', () => {
    let s = withIncident(healthyTown(), 'pay', { id: 'i', severity: 2, title: 'Card network slow' })
    s = withState(s, 'ldg.ledger-db', 'Degraded', { errorRate: 0.03, errorAmber: 0.01, errorRed: 0.05 })

    const [incident, db] = attentionOf(s)
    expect(incident.headline).toBeUndefined()
    expect(db.headline).toBe('Ledger DB is returning errors on 3% of requests')
    expect(db.detail).toContain('Error rate 3.0%')
    expect(db.detail).toMatch(/^Some of its requests are failing/)
  })

  it('says it in words: the severity, the island and the title; the system and why', () => {
    let s = withIncident(healthyTown(), 'pay', { id: 'i', severity: 2, title: 'Card network slow' })
    s = withState(s, 'ldg.ledger-api', 'Down')
    s = withState(s, 'ldg.ledger-db', 'Degraded', { errorRate: 0.03, errorAmber: 0.01, errorRed: 0.05 })

    const captions = attentionOf(s).map((a) => a.caption)
    expect(captions[0]).toBe('Sev 2 incident on Payments: Card network slow')
    expect(captions[1]).toBe('Ledger API is down')
    expect(captions[2]).toBe('Ledger DB is returning errors on 3% of requests')
  })

  it('counts a third party that is down, and says where it stands', () => {
    const s = withState(healthyTown(), 'ext.card-network', 'Down')

    const [a] = attentionOf(s)
    expect(a.focus).toEqual({ kind: 'building', id: 'ext.card-network' })
    expect(a.caption).toBe('Card network is down')
  })

  it('never calls a system with no data healthy', () => {
    const [a] = attentionOf(withState(healthyTown(), 'dat.ingest-db', 'Stale'))

    expect(a.kind).toBe('stale')
    expect(a.caption).toBe('Card network is not reporting'.replace('Card network', a.name))
  })

  it('keeps one key for one piece of trouble, and gives a system that gets worse a new one', () => {
    const degraded = attentionOf(withState(healthyTown(), 'ldg.ledger-api', 'Degraded'))[0]
    const down = attentionOf(withState(healthyTown(), 'ldg.ledger-api', 'Down'))[0]

    expect(degraded.subject).toBe(down.subject)
    expect(degraded.key).not.toBe(down.key)
    expect(attentionOf(withState(healthyTown(), 'ldg.ledger-api', 'Degraded'))[0].key).toBe(degraded.key)
  })

  describe('dead letters', () => {
    const dead = (count: number, queues: { name: string; deadLetters: number }[] = [{ name: 'q-orders', deadLetters: count }]) =>
      ({ deadLetters: count, queues: queues.map((q) => ({ name: q.name, backlog: 0, deadLetters: q.deadLetters })) }) as Partial<NodeSnapshot>

    it('is a stop for a healthy system with dead letters, after what is down and after what is degraded', () => {
      let s = healthyTown()
      s = withState(s, 'ldg.ledger-db', 'Degraded', { errorRate: 0.03 })
      s = withState(s, 'ldg.ledger-api', 'Healthy', dead(130))
      s = withState(s, 'pay.payments-api', 'Down')

      expect(attentionOf(s).map((a) => [a.kind, a.subject])).toEqual([['down', 'pay.payments-api'], ['degraded', 'ldg.ledger-db'], ['deadLetters', 'ldg.ledger-api:dead']])
    })

    it('names the count and says it is in a queue, or in how many queues', () => {
      let s = withState(healthyTown(), 'ldg.ledger-api', 'Healthy', dead(130, [{ name: 'q-small', deadLetters: 30 }, { name: 'q-orders', deadLetters: 100 }]))
      expect(attentionOf(s)[0].caption).toBe('Ledger API has 130 dead letters in 2 queues')
      expect(attentionOf(s)[0].detail).toContain('q-orders: 100')

      s = withState(healthyTown(), 'ldg.ledger-api', 'Healthy', dead(1))
      expect(attentionOf(s)[0].caption).toBe('Ledger API has 1 dead letter in a queue')
      expect(attentionOf(s)[0].detail).toMatch(/^Dead letters \(DLQ\) are messages that failed again and again/)
    })

    it('says the count even when the queues are not known', () => {
      const s = withState(healthyTown(), 'ldg.ledger-api', 'Healthy', { deadLetters: 7 })
      expect(attentionOf(s)[0].caption).toBe('Ledger API has 7 dead letters')
    })

    it('sends the camera to the building', () => {
      let s = withState(healthyTown(), 'ldg.ledger-api', 'Healthy', dead(5))
      s = withState(s, 'ldg.statements-api', 'Healthy', dead(50))
      const list = attentionOf(s)
      expect(list.map((a) => a.subject).sort()).toEqual(['ldg.ledger-api:dead', 'ldg.statements-api:dead'])
      expect(list.find((a) => a.subject === 'ldg.statements-api:dead')!.focus).toEqual({ kind: 'building', id: 'ldg.statements-api' })
    })

    it('is a stop of its own on a degraded system, so the dead letters are not lost behind another reason', () => {
      const s = withState(healthyTown(), 'ldg.ledger-api', 'Degraded', { errorRate: 0.03, ...dead(130) })
      expect(attentionOf(s).map((a) => [a.kind, a.caption])).toEqual([['degraded', 'Ledger API is failing 3% of requests'], ['deadLetters', 'Ledger API has 130 dead letters in a queue']])
    })

    it('leaves out a system whose dead letters nothing measures, and one with no fresh data', () => {
      let s = withState(healthyTown(), 'ldg.ledger-api', 'Healthy', { ...dead(9), absent: ['deadLetters'] } as never)
      expect(attentionOf(s)).toEqual([])
      s = withState(healthyTown(), 'ldg.ledger-api', 'Stale', dead(9))
      expect(attentionOf(s).map((a) => a.kind)).toEqual(['stale'])
    })
  })
})
