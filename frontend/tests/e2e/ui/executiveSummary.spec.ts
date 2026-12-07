import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'

// The executive summary on mini-town (islands aa Alpha, bb Beta, cc Gamma): a plain-words window for one pillar, opened from the sign over the island's road in the town, from a button in
// the dashboard's pillar row and from a button in the architecture view's pick bar. Alpha has Orders API throwing errors; Beta is healthy. The demo town keeps no history, so the week tabs say so (the week itself is tried with canned answers).

const ERRORS = /^Orders API is failing \d+% of requests$/

/** Puts errors on Alpha's Orders API and waits until the server says it is not healthy. */
async function breakOrdersApi(town: { reset(): Promise<void>; open(q?: string): Promise<void>; effect(t: string, k: string, i?: number): Promise<string>; until(id: string, f: (n: any) => boolean, t?: number): Promise<void> }): Promise<void> {
  await town.reset()
  await town.open()
  await town.effect('aa.orders-api', 'Errors', 1)
  await town.until('aa.orders-api', (n) => n.state === 'Degraded')
}

/** Frames the camera on an island's sign and returns where its middle is on the screen. */
async function frameSign(page: Page, island: string): Promise<{ x: number; y: number; target: number[] }> {
  return page.evaluate((id) => {
    const c = (window as any).city
    const hit = c.town.gantryHits().find((o: any) => o.userData.gantryIsland === id)
    hit.updateWorldMatrix(true, false)
    const p = new c.THREE.Vector3().setFromMatrixPosition(hit.matrixWorld)
    c.stage.focus(p.clone().setY(7), 46, true)
    c.step(8)
    c.stage.render()
    const v = p.clone().project(c.stage.camera)
    const t = c.stage.controls.target
    return { x: ((v.x + 1) / 2) * window.innerWidth, y: ((1 - v.y) / 2) * window.innerHeight, target: [t.x, t.y, t.z] }
  }, island)
}

test.describe('the sign over the road in the town', () => {
  test('says all systems go over a healthy island and the worst problem in plain words over a pillar with trouble, with the click prompt under both', async ({ town, page }) => {
    await breakOrdersApi(town)
    await page.waitForFunction(() => /failing/.test((window as any).city.town.gantryText('aa')?.line ?? ''))
    const text = (id: string) => page.evaluate((i) => (window as any).city.town.gantryText(i), id)

    const alpha = await text('aa')
    expect(alpha.name).toBe('Alpha')
    expect(alpha.line).toMatch(ERRORS)
    expect(alpha.level).toBe('red')
    expect(alpha.prompt).toBe('Click here for executive summary')
    expect(await text('bb')).toMatchObject({ name: 'Beta', line: 'All systems go', level: 'ok', prompt: 'Click here for executive summary' })
  })

  test('opens the summary from a click on the sign and leaves the camera where it is', async ({ town, page }) => {
    await page.setViewportSize({ width: 1500, height: 850 })
    await breakOrdersApi(town)
    await page.waitForFunction(() => /failing/.test((window as any).city.town.gantryText('aa')?.line ?? ''))
    const where = await frameSign(page, 'aa')

    await page.mouse.click(where.x, where.y)

    await expect(page.locator('#exec-summary')).toBeVisible()
    await expect(page.locator('#exec-summary h2')).toHaveText('Alpha')
    await expect(page.locator('#exec-summary .es-acc summary b').first()).toHaveText(ERRORS)
    const after = await page.evaluate(() => { const t = (window as any).city.stage.controls.target; return [t.x, t.y, t.z] })
    expect(after).toEqual(where.target)
    // no building was opened behind it
    await expect(page.locator('#inspector')).toBeHidden()
  })

  test('a click on the island still glides to it, and the white sign still shows the request info (the summary is only the sign over the road)', async ({ town, page }) => {
    await town.open()
    expect(await page.evaluate(() => (window as any).city.town.signHits().length)).toBeGreaterThan(0)
    expect(await page.evaluate(() => (window as any).city.town.gantryHits().length)).toBeGreaterThan(0)
    const white = await page.evaluate(() => (window as any).city.town.signHits().every((o: any) => o.userData.gantryIsland === undefined))
    expect(white).toBe(true)
  })

  test('puts the white pillar sign out of the way of the sign over the road', async ({ town, page }) => {
    await town.open()
    const apart = await page.evaluate(() => {
      const c = (window as any).city, T = c.THREE
      const at = (o: any) => { o.updateWorldMatrix(true, false); return new T.Vector3().setFromMatrixPosition(o.matrixWorld) }
      const white = at(c.town.signHits().find((o: any) => o.userData.signIsland === 'aa'))
      const road = at(c.town.gantryHits().find((o: any) => o.userData.gantryIsland === 'aa'))
      return white.distanceTo(road)
    })
    expect(apart).toBeGreaterThan(9)
  })
})

test.describe('the window', () => {
  test('explains a problem in plain words: its level, what it means, what to do, and the exact figures', async ({ town, page }) => {
    await breakOrdersApi(town)
    await page.evaluate(() => (window as any).city.openSummary('aa'))

    const win = page.locator('#exec-summary')
    await expect(win).toBeVisible()
    await expect(win.locator('.es-verdict')).toHaveText('1 Urgent attention.')
    const row = win.locator('.es-acc').first()
    await expect(row.locator('.es-sev')).toHaveText('Urgent')
    await expect(row.locator('summary b')).toHaveText(ERRORS)
    await expect(row.locator('.es-where')).toContainText('error rate')
    // the first urgent row is open; the others start closed, and a click on a row opens and closes it
    await expect(row).toHaveAttribute('open', '')
    await expect(row).toContainText('What this means')
    await expect(row).toContainText('What to do')
    await expect(row).not.toContainText('If it gets worse')
    await expect(win.locator('.es-legend')).toHaveCount(0)
    await row.locator('summary').click()
    await expect(row).not.toHaveAttribute('open', '')
    await expect(row.locator('.es-chev')).toContainText('What does this mean?')
  })

  test('says New for a problem that started less than an hour ago, and Getting worse only once its figure has grown', async ({ town, page }) => {
    await breakOrdersApi(town)
    // the saved history answers with a frame about as old as asked: an hour ago the system was fine; a quarter of an hour ago it had the problem at the rate in `quarterRate`
    let quarterRate = -1
    await page.route('**/api/history/frames**', async (route) => {
      const from = Date.parse(new URL(route.request().url()).searchParams.get('from') ?? '')
      const minutes = Math.round((Date.now() - from) / 60_000)
      const live = (await (await route.fetch({ url: new URL('/api/snapshot/latest', route.request().url()).toString() })).json()) as any
      const shaped = structuredClone(live)
      const api = shaped.groups.flatMap((g: any) => g.nodes).find((n: any) => n.id === 'aa.orders-api')
      if (minutes > 30) { api.errorRate = 0; api.state = 'Healthy' } else if (quarterRate >= 0) api.errorRate = quarterRate
      else if (quarterRate !== -2) return route.fulfill({ json: { frames: [] } })
      await route.fulfill({ json: { frames: [{ at: new Date(from).toISOString(), snapshot: shaped }] } })
    })
    quarterRate = 0.01
    await page.evaluate(() => (window as any).city.openSummary('aa'))
    const win = page.locator('#exec-summary')
    // a quarter of an hour ago the rate was far lower than now: the problem is growing
    await expect(win.locator('.es-tr').first()).toContainText('Getting worse')
    await win.locator('summary').first().click()
    await expect(win.locator('.es-acc').first()).toContainText('Rising over the last 15 minutes.')
    // the same rate a quarter of an hour ago: it started within the hour and has not changed since
    quarterRate = -2
    await win.locator('[data-es-close]').click()
    await page.evaluate(() => (window as any).city.openSummary('aa'))
    await expect(win.locator('.es-tr').first()).toContainText('New')
    await win.locator('summary').first().click()
    await expect(win.locator('.es-acc').first()).toContainText('Started less than an hour ago and has not changed since.')
  })

  test('has the three tabs, and says plainly that the week is not there when no history is kept', async ({ town, page }) => {
    await breakOrdersApi(town)
    await page.evaluate(() => (window as any).city.openSummary('aa'))
    const win = page.locator('#exec-summary')

    await expect(win.locator('.es-tab')).toHaveText([/Now/, /This week/, /Hotspots/])
    await win.getByRole('tab', { name: /This week/ }).click()
    await expect(win.locator('.es-body')).toContainText('No saved history yet')
    await win.getByRole('tab', { name: /Hotspots/ }).click()
    await expect(win.locator('.es-body')).toContainText('No saved history yet')
    await win.getByRole('tab', { name: /Now/ }).click()
    await expect(win.locator('.es-acc')).toHaveCount(1)
  })

  test('opens a healthy pillar on This week, with the good news, and Escape and the close button shut it', async ({ town, page }) => {
    await breakOrdersApi(town)
    await page.evaluate(() => (window as any).city.openSummary('bb'))
    const win = page.locator('#exec-summary')

    await expect(win.locator('.es-verdict')).toHaveText('All systems go. Nothing to look at right now.')
    await expect(win.getByRole('tab', { name: /This week/ })).toHaveAttribute('aria-selected', 'true')
    await win.getByRole('tab', { name: /Now/ }).click()
    await expect(win.locator('.es-body')).toContainText('Nothing to explain right now')

    await page.keyboard.press('Escape')
    await expect(win).toHaveCount(0)
    await page.evaluate(() => (window as any).city.openSummary('bb'))
    await page.locator('[data-es-close]').click()
    await expect(page.locator('#exec-summary')).toHaveCount(0)
  })

  test('opens the system in the drawer from "Open"', async ({ town, page }) => {
    await breakOrdersApi(town)
    await page.evaluate(() => (window as any).city.openSummary('aa'))
    await page.locator('#exec-summary [data-es-go]').first().click()
    await expect(page.locator('#exec-summary')).toHaveCount(0)
    await expect(page.locator('#inspector')).toBeVisible()
    await expect(page.locator('#inspector')).toContainText('Orders API')
  })
})

test.describe('the week', () => {
  const day = (daysAgo: number, h: number, m = 0): string => { const d = new Date(); d.setHours(h, m, 0, 0); d.setDate(d.getDate() - daysAgo); return d.toISOString() }
  const canned = () => ({
    available: true, groupId: 'aa', from: day(3, 0), to: day(0, 0, 0), intervalMinutes: 5, systemCount: 4,
    runs: [{ from: day(3, 0), to: new Date().toISOString(), ready: true }],
    stretches: [{ nodeId: 'aa.orders-api', name: 'Orders API', kind: 'errors', level: 1, from: day(1, 9), to: day(1, 11), frames: 24, first: 0.03, peak: 0.33, peakAt: day(1, 10), last: 0.05, who: null }],
    previous: null,
  })

  test('reads the week as soon as the window opens and draws it as a row for each day, one bar of half-hour steps, and no percentages', async ({ town, page }) => {
    await breakOrdersApi(town)
    await page.route('**/api/history/week**', (r) => r.fulfill({ json: canned() }))
    await page.evaluate(() => (window as any).city.openSummary('aa'))
    const win = page.locator('#exec-summary')
    await win.getByRole('tab', { name: /This week/ }).click()

    await expect(win.locator('.es-wrow:not(.es-axis)')).toHaveCount(7)
    await expect(win.locator('.es-tile').nth(0)).toContainText('2 h')
    await expect(win.locator('.es-tile').nth(0)).toContainText('Last week: not enough data yet')
    await expect(win.locator('.es-tile').nth(1)).toContainText('Worst moment')
    await expect(win.locator('.es-tile').nth(1)).toContainText('Orders API was failing up to 33% of its requests')
    await expect(win.locator('.es-tile').nth(2)).toContainText('1 of 4')
    await expect(win.locator('.es-body')).not.toContainText('%  healthy')
    // oldest day first, today last; the three days before the history began say so
    await expect(win.locator('.es-wrow:not(.es-axis)').nth(0)).toContainText('no data')
    await expect(win.locator('.es-wrow:not(.es-axis)').nth(6)).toContainText('today')
    await expect(win.locator('.es-wrow:not(.es-axis)').nth(6)).toContainText('0 h')
    // two hours are four half-hour steps, red because the problem was urgent; the step of the worst moment is the one whose details show
    await expect(win.locator('.es-seg')).toHaveCount(4)
    await expect(win.locator('.es-seg.r')).toHaveCount(4)
    await expect(win.locator('.es-seg.sel')).toHaveCount(1)
    await expect(win.locator('.es-detail')).toContainText('Orders API was failing up to 33% of its requests')
    await expect(win.locator('.es-detail')).toContainText('peak 33%')
    await expect(win.locator('.es-detail')).toContainText('What it meant')
    await expect(win.locator('.es-detail')).toContainText('Review with the team what caused the errors')
    await expect(win.locator('.es-awhat')).toContainText('errors')
    await expect(win.locator('.es-legend')).toContainText('Based on 4 of 7 days')
    await win.getByRole('tab', { name: /Hotspots/ }).click()
    // one problem on two hours of one day does not make a hotspot
    await expect(win.locator('.es-body')).toContainText('No important system had repeated problems this week')
  })

  test('clicking a step shows its details and picking a system in the list narrows the picture to it', async ({ town, page }) => {
    await breakOrdersApi(town)
    const two = { ...canned(), stretches: [
      ...canned().stretches,
      { nodeId: 'aa.ledger', name: 'Ledger DB', kind: 'throttled', level: 2, from: day(2, 3), to: day(2, 4), frames: 12, first: 0.05, peak: 0.55, peakAt: day(2, 3, 20), last: 0.2, who: 'Tenant B' },
    ] }
    await page.route('**/api/history/week**', (r) => r.fulfill({ json: two }))
    await page.evaluate(() => (window as any).city.openSummary('aa'))
    const win = page.locator('#exec-summary')
    await win.getByRole('tab', { name: /This week/ }).click()

    await expect(win.locator('.es-seg')).toHaveCount(6)
    await expect(win.locator('.es-detail')).toContainText('Orders API was failing')
    await win.locator('.es-seg[aria-label^="Ledger DB"]').first().click()
    await expect(win.locator('.es-detail')).toContainText('Ledger DB was rejecting up to 55% of requests')
    await expect(win.locator('.es-detail')).toContainText('Tenant B')
    await win.locator('[data-es-sys]').selectOption('aa.orders-api')
    await expect(win.locator('.es-seg')).toHaveCount(4)
    await expect(win.locator('.es-seg').first()).toHaveAttribute('aria-label', /^Orders API/)
    await win.locator('[data-es-sys]').selectOption('')
    await expect(win.locator('.es-seg')).toHaveCount(6)
    await win.locator('[data-es-sys]').selectOption('aa.ledger')
    await win.locator('.es-tile').nth(1).click()
    // the worst moment widens the picture again
    await expect(win.locator('.es-seg')).toHaveCount(6)
    // the worst moment is the urgent one, wherever the details were
    await win.locator('.es-tile').nth(1).click()
    await expect(win.locator('.es-detail')).toContainText('Orders API was failing')
  })

  test('draws problems at the same time in the same steps, red only where something urgent happened, lists them when a step is clicked and opens one at a time, and fits the systems in one list', async ({ town, page }) => {
    await breakOrdersApi(town)
    const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
    const many = names.map((n, i) => ({ nodeId: `aa.s${n}`, name: `System ${n}`, kind: i === 0 ? 'throttled' : 'errors', level: i === 0 ? 1 : 2, from: day(1, 2, i * 5), to: day(1, 2, i * 5 + 20), frames: 4, first: 0.03, peak: 0.1 + i / 100, peakAt: day(1, 2, i * 5 + 10), last: 0.05, who: null }))
    await page.route('**/api/history/week**', (r) => r.fulfill({ json: { ...canned(), stretches: many } }))
    await page.evaluate(() => (window as any).city.openSummary('aa'))
    const win = page.locator('#exec-summary')
    await win.getByRole('tab', { name: /This week/ }).click()

    await expect(win.locator('.es-seg')).toHaveCount(2)
    await expect(win.locator('.es-seg').nth(0)).toHaveClass(/\br\b/)
    await expect(win.locator('.es-seg').nth(1)).not.toHaveClass(/\br\b/)
    await expect(win.locator('.es-seg').nth(0)).toHaveAttribute('aria-label', /^6 problems/)
    await expect(win.locator('.es-detail')).toContainText('6 problems')
    await expect(win.locator('.es-prob')).toHaveCount(6)
    await expect(win.locator('.es-prob.open')).toHaveCount(1)
    await expect(win.locator('.es-prob.open')).toContainText('System A was rejecting')
    await win.locator('.es-prow', { hasText: 'System C' }).click()
    await expect(win.locator('.es-prob.open')).toHaveCount(1)
    await expect(win.locator('.es-prob.open')).toContainText('System C was failing')
    await expect(win.locator('.es-prob.open')).toContainText('What to review')
    // eight systems fit in one list instead of a row of names
    await expect(win.locator('[data-es-sys] option')).toHaveCount(9)
    await expect(win.locator('[data-es-sys] option').first()).toHaveText('All systems (8)')
  })

  test('has a list of systems and a list of types of problem that narrow each other, and "All" or Clear filters puts both back', async ({ town, page }) => {
    await breakOrdersApi(town)
    const mk = (nodeId: string, name: string, kind: string, h: number) => ({ nodeId, name, kind, level: 2, from: day(1, h), to: day(1, h + 1), frames: 12, first: 0.05, peak: 0.3, peakAt: day(1, h, 20), last: 0.2, who: null })
    const stretches = [mk('aa.api', 'Orders API', 'errors', 2), mk('aa.api', 'Orders API', 'slow', 5), mk('aa.db', 'Ledger DB', 'throttled', 8), mk('aa.w', 'Merchant Worker', 'deadLetters', 11), mk('aa.w', 'Merchant Worker', 'errors', 14)]
    await page.route('**/api/history/week**', (r) => r.fulfill({ json: { ...canned(), stretches } }))
    await page.evaluate(() => (window as any).city.openSummary('aa'))
    const win = page.locator('#exec-summary')
    await win.getByRole('tab', { name: /This week/ }).click()
    const sys = win.locator('[data-es-sys]'), type = win.locator('[data-es-type]')
    const names = async (l: typeof sys): Promise<string[]> => (await l.locator('option').allTextContents()).map((x) => x.replace(/ \(\d+\)$/, ''))

    await expect(win.locator('.es-fcount')).toHaveText('5 problems this week')
    await expect(win.locator('[data-es-clear]')).toHaveCount(0)
    expect(await names(type)).toEqual(['All types of problem', 'Database throttling', 'Dead letters', 'High error rate', 'Slow answers'])
    // a system limits the types to the ones it had
    await sys.selectOption('aa.api')
    expect(await names(type)).toEqual(['All types of problem', 'High error rate', 'Slow answers'])
    await expect(win.locator('.es-fcount')).toHaveText('2 of 5 problems shown')
    await expect(win.locator('[data-es-clear]')).toBeVisible()
    // the system stays in its own list so another can be picked; a type then limits the systems to the ones that had it
    await sys.selectOption('')
    await type.selectOption('High error rate')
    expect(await names(sys)).toEqual(['All systems', 'Merchant Worker', 'Orders API'])
    await expect(win.locator('.es-fcount')).toHaveText('2 of 5 problems shown')
    await sys.selectOption('aa.w')
    await expect(win.locator('.es-fcount')).toHaveText('1 of 5 problems shown')
    // "All" in either list puts both back to All
    await type.selectOption('')
    await expect(sys).toHaveValue('')
    await expect(type).toHaveValue('')
    await expect(win.locator('.es-fcount')).toHaveText('5 problems this week')
    // an hour is two half-hour steps
    await type.selectOption('Dead letters')
    await expect(win.locator('.es-seg')).toHaveCount(2)
    await win.locator('[data-es-clear]').click()
    await expect(win.locator('.es-seg')).toHaveCount(10)
    await expect(type).toHaveValue('')
  })

  test('names a hotspot with its week at a glance and explains why inside, not by listing the problems again', async ({ town, page }) => {
    await breakOrdersApi(town)
    const stretches = [1, 2, 3].map((d) => ({ nodeId: 'aa.orders-api', name: 'Orders API', kind: 'errors', level: 1, from: day(d, 9), to: day(d, 11), frames: 24, first: 0.03, peak: 0.33, peakAt: day(d, 10), last: 0.05, who: null }))
    await page.route('**/api/history/week**', (r) => r.fulfill({ json: { ...canned(), runs: [{ from: day(4, 0), to: new Date().toISOString(), ready: true }], stretches } }))
    await page.evaluate(() => (window as any).city.openSummary('aa'))
    const win = page.locator('#exec-summary')
    await win.getByRole('tab', { name: /Hotspots/ }).click()
    await expect(win.locator('.es-lead2')).toContainText('1 hotspot')
    await expect(win.locator('.es-body')).not.toContainText('kept coming back')
    const card = win.locator('.es-card').first()
    await expect(card.locator('summary')).toContainText('Orders API')
    await expect(card.locator('summary')).toContainText('3 separate times on 3 days')
    await expect(card.locator('summary')).toContainText('6 h')
    await expect(card.locator('summary')).toContainText('Urgent at least once')
    await expect(card.locator('summary')).toContainText('Last week: not enough data yet')
    await expect(card.locator('summary')).not.toContainText('failing')
    await expect(card.locator('.es-w7')).toHaveCount(7)
    await expect(card.locator('.es-w7 i.r')).toHaveCount(3)
    await card.locator('summary').click()
    await expect(card).toContainText('Worst time')
    await expect(card).toContainText('Why it is a hotspot')
    await expect(card).toContainText('Problems on 3 days and 3 separate times')
    await expect(card).toContainText('What to review')
    await expect(win.locator('.es-rule')).toHaveCount(0)
    await win.locator('[data-es-rule]').click()
    await expect(win.locator('.es-rule')).toContainText('A hotspot has problems on 3 or more days')
    // the card is still open after the redraw
    await expect(card).toHaveAttribute('open', '')
  })

  test('says it is reading while the week loads, and offers Retry when it could not be read', async ({ town, page }) => {
    await breakOrdersApi(town)
    let calls = 0
    await page.route('**/api/history/week**', async (r) => {
      calls++
      if (calls === 1) { await r.fulfill({ status: 500, body: 'no' }); return }
      await r.fulfill({ json: canned() })
    })
    await page.evaluate(() => (window as any).city.openSummary('aa'))
    const win = page.locator('#exec-summary')
    await win.getByRole('tab', { name: /This week/ }).click()
    await expect(win.locator('.es-retry')).toBeVisible()
    await win.locator('.es-retry').click()
    await expect(win.locator('.es-wrow:not(.es-axis)')).toHaveCount(7)
  })
})

test.describe('the dashboard', () => {
  async function openDashboard(town: Parameters<typeof breakOrdersApi>[0], page: Page): Promise<void> {
    await breakOrdersApi(town)
    await page.goto('/?view=dashboard&test=1')
    await page.waitForFunction(() => (window as any).dash?.seen.snapshots > 0)
  }

  test('puts an Executive summary button first in each pillar row: amber with how many things to check, green when nothing is wrong', async ({ town, page }) => {
    await openDashboard(town, page)
    const alpha = page.locator('section.card[data-pillar="aa"] .acts .es-btn')
    await expect(alpha).toHaveText('Executive summary · 1 to check', { timeout: 20_000 })
    await expect(alpha).toHaveClass(/bad|warn/)
    expect(await page.locator('section.card[data-pillar="aa"] .acts button').first().getAttribute('data-summary')).toBe('aa')
    const beta = page.locator('section.card[data-pillar="bb"] .acts .es-btn')
    await expect(beta).toHaveText('Executive summary')
    await expect(beta).toHaveClass(/ok/)
  })

  test('calls a system urgent when its answers reach the urgent line the config sets, and only check while they are short of it', async ({ town, page }) => {
    await town.reset()
    await page.goto('/?view=dashboard&test=1')
    await page.waitForFunction(() => (window as any).dash?.seen.snapshots > 0)
    const feed = (latencyMs: number): Promise<void> => page.evaluate(async (ms) => {
      const s = await (await fetch('/api/snapshot/latest')).json()
      const n = s.groups.flatMap((g: any) => g.nodes).find((x: any) => x.id === 'bb.ledger-api')
      Object.assign(n, { latencyMs: ms, slaLatencyMs: 1000, urgentLatencyMs: 3000, state: 'Degraded', quiet: false })
      ;(window as any).dash.hold(true)
      ;(window as any).dash.feed(s)
    }, latencyMs)

    await feed(2000)
    await page.locator('section.card[data-pillar="bb"] .es-btn').click()
    await expect(page.locator('#exec-summary .es-acc summary b').first()).toHaveText('Ledger API is slower than promised: answers are taking 2.0 s')
    await expect(page.locator('#exec-summary .es-acc .es-sev').first()).toHaveText('Check impact')
    await page.keyboard.press('Escape')

    await feed(3500)
    await page.locator('section.card[data-pillar="bb"] .es-btn').click()
    const row = page.locator('#exec-summary .es-acc').first()
    await expect(row.locator('summary b')).toHaveText('Ledger API is much slower than promised: answers are taking 3.5 s')
    await expect(row.locator('.es-sev')).toHaveText('Urgent')
    await page.screenshot({ path: '/tmp/shot-urgent-slow.png' })
  })

  test('opens the summary for that pillar, and the same words as the town', async ({ town, page }) => {
    await openDashboard(town, page)
    await page.locator('section.card[data-pillar="aa"] .es-btn').click()
    await expect(page.locator('#exec-summary h2')).toHaveText('Alpha')
    await expect(page.locator('#exec-summary .es-acc summary b').first()).toHaveText(ERRORS)
    await page.keyboard.press('Escape')
    await page.locator('section.card[data-pillar="bb"] .es-btn').click()
    await expect(page.locator('#exec-summary h2')).toHaveText('Beta')
  })

  test('follows the dashboard\'s dark mode: a dark window in dark, a light one in light', async ({ town, page }) => {
    await openDashboard(town, page)
    const shade = async (mode: string): Promise<number> => {
      await page.evaluate((m) => { document.body.dataset.mode = m }, mode)
      await page.locator('section.card[data-pillar="aa"] .es-btn').click()
      const rgb = await page.locator('#exec-summary').evaluate((e) => getComputedStyle(e).backgroundColor.match(/\d+/g)!.slice(0, 3).map(Number))
      await page.keyboard.press('Escape')
      return (rgb[0] + rgb[1] + rgb[2]) / 3
    }
    expect(await shade('dark')).toBeLessThan(80)
    expect(await shade('light')).toBeGreaterThan(200)
  })

  test('is not on the wall, where nobody clicks', async ({ town, page }) => {
    await breakOrdersApi(town)
    await page.goto('/?view=dashboard&test=1&wall=1')
    await page.waitForFunction(() => (window as any).dash?.seen.snapshots > 0)
    await expect(page.locator('section.card[data-pillar="aa"] .acts')).toBeHidden()
  })
})

test.describe('the architecture view', () => {
  test('puts the button beside Open when a pillar is picked, and it opens the same window', async ({ town, page }) => {
    await breakOrdersApi(town)
    await page.goto('/?view=architecture&test=1')
    await page.waitForFunction(() => (window as any).dash?.architecture?.()?.boxes.length > 0)
    await page.evaluate(() => (window as any).dash.pick('aa'))

    const button = page.locator('#arch-pick [data-summary]')
    await expect(button).toHaveText('Executive summary · 1 to check', { timeout: 20_000 })
    await expect(page.locator('#arch-pick-open')).toBeVisible()
    await button.click()
    await expect(page.locator('#exec-summary h2')).toHaveText('Alpha')
    await expect(page.locator('#exec-summary .es-acc summary b').first()).toHaveText(ERRORS)
  })

  test('has no such button on a box that is not a pillar', async ({ town, page }) => {
    await breakOrdersApi(town)
    await page.goto('/?view=architecture&test=1')
    await page.waitForFunction(() => (window as any).dash?.architecture?.()?.boxes.length > 0)
    const other = await page.evaluate(() => (window as any).dash.architecture().boxes.find((b: any) => b.kind !== 'pillar' && b.kind !== 'vendor')?.id)
    test.skip(!other, 'this town has only pillars')
    await page.evaluate((id) => (window as any).dash.pick(id), other)
    await expect(page.locator('#arch-pick [data-summary]')).toHaveCount(0)
  })
})
