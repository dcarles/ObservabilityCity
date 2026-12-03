import { test, expect } from '../support/test'

// The top bar, the island filter, the layer toggles, the inspector drawer, the legend card, Day/Dusk and the theme picker, on mini-town
// (islands aa Alpha, bb Beta, cc Gamma; hub-and-spoke; vendors ext.bureau (called from aa) and ext.mailer (from cc and bb)).

test.describe('the top bar', () => {
  test('has the controls, and panels start below it however many rows it wraps to', async ({ town, page }) => {
    await town.open()
    for (const id of ['#islands-button', '#layers-button', '#theme-button', '#lighting', '#legend-button', '#home', '#search-input', '#town-name'])
      await expect(page.locator(id)).toBeVisible()
    await expect(page.locator('#town-name')).toHaveText('Mini Town')
    const bar = (await page.locator('#topbar').boundingBox())!
    const panel = (await page.locator('#break-panel').boundingBox())!
    expect(panel.y).toBeGreaterThanOrEqual(bar.y + bar.height)
    for (const width of [960, 600]) {
      await page.setViewportSize({ width, height: 700 })
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
      expect(wide, `the page scrolls sideways at ${width}px`).toBe(false)
      const b = (await page.locator('#topbar').boundingBox())!
      expect(b.x + b.width).toBeLessThanOrEqual(width)
    }
  })

  test('Home frames the town again', async ({ town, page }) => {
    await town.open()
    await page.evaluate(() => (window as any).city.stage.focus((window as any).city.town.root.position, 20))
    await page.locator('#home').click()
    await town.step(3)
    expect(await page.evaluate(() => (window as any).city.stage.camera.position.length())).toBeGreaterThan(40)
  })
})

test.describe('the island filter', () => {
  test('the dropdown lists every island, with the whole town as the default', async ({ town, page }) => {
    await town.open()
    await expect(page.locator('#islands-button')).toContainText('All islands')
    await page.locator('#islands-button').click()
    await expect(page.locator('#islands-list [data-act="island"]')).toHaveCount(5) // three islands and the two third parties
    await expect(page.locator('#islands-list')).toContainText('Third parties')
    await expect(page.locator('#islands-list')).toContainText('Alpha')
    await expect(page.locator('#islands-list')).toContainText('Gamma')
  })

  test('picking an island shows only that island and the hub, and puts the choice in the address', async ({ town, page }) => {
    await town.open()
    await page.locator('#islands-button').click()
    await page.locator('#islands-list [data-id="aa"]').click()
    await page.waitForFunction(() => (window as any).city.seen.last.view.islands.join() === 'aa')
    await expect(page.locator('#islands-button')).toContainText('Alpha')
    expect(page.url()).toContain('islands=aa')
    const shown = await page.evaluate(() => (window as any).city.seen.last.groups.map((g: any) => g.id).sort())
    expect(shown.filter((g: string) => !['aa'].includes(g) && !g.startsWith('hub'))).toEqual([])
    // the list still has the others, marked as hidden, so they can be picked back
    await expect(page.locator('#islands-list [data-id="bb"]')).toContainText('hidden')
    // picking the second adds it; "All islands" clears the choice again
    await page.locator('#islands-list [data-id="cc"]').click()
    await page.waitForFunction(() => (window as any).city.seen.last.view.islands.join() === 'aa,cc')
    await expect(page.locator('#islands-button')).toContainText('2 of 5 islands')
    await page.locator('#islands-list [data-act="all-islands"]').click()
    await page.waitForFunction(() => (window as any).city.seen.last.view.islands.length === 0)
    expect(page.url()).not.toContain('islands=')
  })

  test('a third party can be chosen like an island, and shows even when nobody on screen calls it', async ({ town, page }) => {
    await town.open()
    await page.locator('#islands-button').click()
    await page.locator('#islands-list [data-id="bb"]').click()
    await page.waitForFunction(() => (window as any).city.seen.last.view.islands.join() === 'bb')
    // bb calls only the mailer, so the bureau is hidden and offered in the list
    expect(await page.evaluate(() => (window as any).city.seen.last.vendors.map((v: any) => v.node.id))).toEqual(['ext.mailer'])
    await expect(page.locator('#islands-list [data-id="ext.bureau"]')).toContainText('hidden')
    await page.locator('#islands-list [data-id="ext.bureau"]').click()
    await page.waitForFunction(() => (window as any).city.seen.last.view.islands.join() === 'bb,ext.bureau')
    expect(await page.evaluate(() => (window as any).city.seen.last.vendors.map((v: any) => v.node.id).sort())).toEqual(['ext.bureau', 'ext.mailer'])
    expect(page.url()).toContain('islands=bb,ext.bureau')
    await expect(page.locator('#islands-button')).toContainText('2 of 5 islands')
  })

  test('?islands= opens the page already filtered', async ({ town, page }) => {
    await town.open('&islands=bb')
    expect(await page.evaluate(() => (window as any).city.islands())).toEqual(['bb'])
    expect(await page.evaluate(() => (window as any).city.seen.last.groups.some((g: any) => g.id === 'aa'))).toBe(false)
    expect(await page.evaluate(() => (window as any).city.inspectIsland('aa'))).toBeNull()
    expect(await page.evaluate(() => (window as any).city.inspectIsland('bb'))).not.toBeNull()
  })

  test('the numbers count only what is on screen, and the third parties only while a caller is', async ({ town, page }) => {
    await town.open()
    const whole = await page.evaluate(() => ({ totals: (window as any).city.seen.last.totals, vendors: (window as any).city.seen.last.vendors.map((v: any) => v.node.id).sort() }))
    expect(whole.vendors).toEqual(['ext.bureau', 'ext.mailer'])
    await town.open('&islands=aa')
    const one = await page.evaluate(() => ({ totals: (window as any).city.seen.last.totals, vendors: (window as any).city.seen.last.vendors.map((v: any) => v.node.id) }))
    expect(one.vendors).toEqual(['ext.bureau'])
    expect(one.totals.requestsPerSecond).toBeLessThan(whole.totals.requestsPerSecond)
    // the chip says the same as the snapshot
    const chip = await page.locator('#chip-requests').getAttribute('title')
    expect(chip).toContain('only the islands on screen')
  })

  test('an island the town does not have is left out and said so, and the whole town comes back', async ({ town, page }) => {
    await town.open('&islands=zz')
    await expect(page.locator('#banner')).toContainText('zz')
    await page.waitForFunction(() => (window as any).city.islands().length === 0)
    await page.waitForFunction(() => (window as any).city.seen.last.groups.filter((g: any) => !g.isHub).length === 3)
    expect(page.url()).not.toContain('zz')
  })

  test('in a hub-and-spoke town a call to a hidden island ends at the hub plaza', async ({ town, page }) => {
    // Gamma's notify API calls Alpha's and Beta's APIs through the gateway; with only Gamma on screen those cars end at the plaza
    await town.open('&islands=cc')
    await town.step(3)
    const edge = await page.evaluate(() => (window as any).city.inspectEdge())
    expect(edge.mode).toBe('plaza')
    expect(edge.plazaRoutes.length).toBeGreaterThan(0)
    for (const r of edge.plazaRoutes) {
      expect(r.from).toBe('cc.notify-api')
      expect(r.to).toBe('hub.apim')
    }
    expect(edge.signposts.every((s: any) => s.lines.length === 0)).toBe(true)
  })

  test('and a call from a hidden island starts at the plaza, not at a building that is not there', async ({ town, page }) => {
    await town.open('&islands=aa')
    await town.step(3)
    const sources = await page.evaluate(() => {
      const c = (window as any).city
      const idOf = (b: any) => [...c.town.buildings].find(([, x]: any) => x === b)?.[0] ?? null
      return c.town.cars.routeList.filter((r: any) => r.dest.id === 'aa.orders-api').map((r: any) => idOf(r.source))
    })
    expect(sources.length).toBeGreaterThan(0)
    for (const id of sources) expect(String(id)).not.toMatch(/^(bb|cc)\./)
  })

  test('searching the list finds an island by a part of its name', async ({ town, page }) => {
    await town.open()
    await page.locator('#islands-button').click()
    await page.locator('#island-query').fill('gam')
    await expect(page.locator('#islands-list [data-act="island"]')).toHaveCount(1)
    await expect(page.locator('#islands-list [data-act="island"]')).toContainText('Gamma')
  })
})

test.describe('finding an island from the top bar', () => {
  test('shows it from its front, the side with its sign and pier, whichever side the camera was on', async ({ town, page }) => {
    await town.open()
    await page.evaluate(() => { const c = (window as any).city; c.stage.focus(c.town.islandFocusOf('cc').target, 90, true, 2.5) })
    await page.locator('#search-input').fill('Gamma')
    await page.locator('#search-results .hit').first().click()
    await town.step(2)
    const [side, front] = await page.evaluate(() => {
      const c = (window as any).city
      const s = c.stage
      return [Math.atan2(s.camera.position.x - s.controls.target.x, s.camera.position.z - s.controls.target.z), c.town.islandFocusOf('cc').azimuth as number]
    })
    expect(Math.abs(Math.atan2(Math.sin(side - front), Math.cos(side - front)))).toBeLessThan(0.05)
  })
})

test.describe('going to a building', () => {
  const stand = (page: import('@playwright/test').Page) => page.evaluate(() => { const c = (window as any).city; c.stage.focus(c.town.islandFocusOf('cc').target, 90, true, 2.5) })
  const offFront = (page: import('@playwright/test').Page) => page.evaluate(() => {
    const c = (window as any).city
    const s = c.stage
    const side = Math.atan2(s.camera.position.x - s.controls.target.x, s.camera.position.z - s.controls.target.z)
    const front = c.town.frontOf('aa.orders-api') as number
    return Math.abs(Math.atan2(Math.sin(side - front), Math.cos(side - front)))
  })

  test('search shows a building from its front (the side of its door), whichever side the camera was on', async ({ town, page }) => {
    await town.open()
    await stand(page)
    await page.locator('#search-input').fill('orders-api')
    await page.locator('#search-results .hit').first().click()
    await town.step(2)
    expect(await offFront(page)).toBeLessThan(0.05)
  })

  test('clicking a building shows it from its front too', async ({ town, page }) => {
    await town.open()
    // close up, on the far side from its door, so the click lands on it
    await page.evaluate(() => { const c = (window as any).city; c.stage.focus(c.town.focusOf('aa.orders-api').target, 22, true, c.town.frontOf('aa.orders-api') + Math.PI) })
    await town.step(4)
    const at = await page.evaluate(() => (window as any).city.screenOf('aa.orders-api') as { x: number; y: number })
    await page.mouse.click(at.x, at.y)
    await town.step(2)
    expect(await offFront(page)).toBeLessThan(0.05)
  })
})

test.describe('the layers', () => {
  test('all are on but Dependencies, and the button says nothing is off', async ({ town, page }) => {
    await town.open()
    await expect(page.locator('#layers-button')).toContainText(/^Layers\s/)
    await expect(page.locator('#layers-button')).not.toContainText('off')
    await page.locator('#layers-button').click()
    for (const l of ['traffic', 'messaging', 'databases', 'workers'])
      await expect(page.locator(`#layer-${l} input`)).toBeChecked()
    await expect(page.locator('#layer-dependencies input')).not.toBeChecked()
  })

  test('Traffic off stops the cars, and on again brings them back', async ({ town, page }) => {
    await town.open()
    await town.step(8)
    expect((await page.evaluate(() => (window as any).city.inspectLayers())).cars).toBeGreaterThan(0)
    await page.locator('#layers-button').click()
    await page.locator('#layer-traffic').click()
    await town.step(3)
    expect((await page.evaluate(() => (window as any).city.inspectLayers())).cars).toBe(0)
    await expect(page.locator('#layers-button')).toContainText('1 off')
    expect(page.url()).toContain('hide=traffic')
    await page.locator('#layer-traffic').click()
    await town.step(8)
    expect((await page.evaluate(() => (window as any).city.inspectLayers())).cars).toBeGreaterThan(0)
    expect(page.url()).not.toContain('hide=')
  })

  test('Databases off hides the stores, and they cannot be hovered or clicked', async ({ town, page }) => {
    await town.open()
    const before = await page.evaluate(() => (window as any).city.town.hitMeshes().length)
    await page.locator('#layers-button').click()
    await page.locator('#layer-databases').click()
    const layers = await page.evaluate(() => (window as any).city.inspectLayers())
    expect(layers.hiddenBuildings).toEqual(expect.arrayContaining(['aa.orders-db', 'bb.ledger-db', 'cc.notify-db', 'hub.customer-db']))
    expect(layers.hiddenBuildings).not.toContain('aa.orders-api')
    expect(await page.evaluate(() => (window as any).city.town.hitMeshes().length)).toBeLessThan(before)
  })

  test('Workers off hides the workers and nothing else', async ({ town, page }) => {
    await town.open()
    await page.locator('#layers-button').click()
    await page.locator('#layer-workers').click()
    const hidden = (await page.evaluate(() => (window as any).city.inspectLayers())).hiddenBuildings as string[]
    expect(hidden.sort()).toEqual(['aa.orders-worker', 'bb.ledger-worker', 'cc.notify-worker'])
  })

  test('Messaging off hides the boats and the harbours', async ({ town, page }) => {
    await town.open()
    await town.step(10)
    const on = await page.evaluate(() => (window as any).city.inspectLayers())
    expect(on.boatsDrawn).toBe(true)
    expect(on.harbours.every((h: boolean) => h)).toBe(true)
    await page.locator('#layers-button').click()
    await page.locator('#layer-messaging').click()
    await town.step(2)
    const off = await page.evaluate(() => (window as any).city.inspectLayers())
    expect(off.boatsDrawn).toBe(false)
    expect(off.boats).toBe(0)
    expect(off.harbours.some((h: boolean) => h)).toBe(false)
  })

  test('the layers in the address are the layers on the page', async ({ town, page }) => {
    await town.open('&hide=traffic,workers&show=dependencies')
    const layers = (await page.evaluate(() => (window as any).city.inspectLayers())).layers
    expect(layers).toEqual({ traffic: false, messaging: true, databases: true, workers: false, dependencies: true })
    await expect(page.locator('#layers-button')).toContainText('2 off')
    expect((await page.evaluate(() => (window as any).city.overlay())).visible).toBe(true)
  })

  test('layers keep working after the island filter changes the town', async ({ town, page }) => {
    await town.open('&hide=databases')
    await page.locator('#islands-button').click()
    await page.locator('#islands-list [data-id="aa"]').click()
    await page.waitForFunction(() => (window as any).city.seen.last.view.islands.join() === 'aa')
    await town.step(1)
    const hidden = (await page.evaluate(() => (window as any).city.inspectLayers())).hiddenBuildings as string[]
    expect(hidden).toContain('aa.orders-db')
  })
})

test.describe('the inspector drawer', () => {
  async function openByName(page: import('@playwright/test').Page, name: string) {
    // empty first, so typing the same words again still opens the list
    await page.locator('#search-input').fill('')
    await page.locator('#search-input').fill(name)
    await page.locator('#search-results .hit').first().click()
    await page.waitForFunction(() => (window as any).city.inspector().id !== null)
  }

  test('search opens it on the Overview of the system, with its numbers', async ({ town, page }) => {
    await town.open()
    await openByName(page, 'Orders API')
    expect(await page.evaluate(() => (window as any).city.inspector())).toEqual({ id: 'aa.orders-api', tab: 'overview' })
    await expect(page.locator('#inspector')).toBeVisible()
    await expect(page.locator('#inspector .head')).toContainText('Orders API')
    await expect(page.locator('#inspector .head')).toContainText('Alpha')
    await expect(page.locator('#inspector .rows')).toContainText('Requests')
    await expect(page.locator('#inspector .rows')).toContainText('Latency / SLA')
    await expect(page.locator('#inspector .fine')).toBeVisible()
  })

  test('says in words why a system is not healthy', async ({ town, page }) => {
    await town.open()
    await openByName(page, 'Orders API')
    await town.effect('aa.orders-api', 'Errors', 1)
    await town.until('aa.orders-api', (n) => n.errorRate > 0.05)
    await expect(page.locator('#inspector .why li').first()).toContainText(/Errors are at/)
    await expect(page.locator('#inspector .why li').first()).toContainText('past the')
  })

  test('says a system with no fresh data has none, and shows no numbers for it', async ({ town, page }) => {
    await town.open()
    await openByName(page, 'Notify API')
    await town.effect('cc.notify-api', 'Stale')
    await town.until('cc.notify-api', (n) => n.state === 'Stale')
    await expect(page.locator('#inspector .why li')).toContainText('No fresh data')
    await expect(page.locator('#inspector .rows')).toContainText('none fresh')
  })

  test('says which source is late, with how long ago it answered, and keeps the numbers of the sources that are fresh', async ({ town, page }) => {
    await town.open()
    // the live town keeps sending its own snapshots, so the late source is fed again until the drawer shows it (a snapshot arriving between the feed and the read would otherwise wipe it)
    const feedLate = () => page.evaluate(() => {
      const c = (window as any).city
      const s = structuredClone(c.seen.last)
      const n = s.groups.flatMap((g: any) => g.nodes).find((x: any) => x.id === 'cc.notify-api')
      n.sources = [
        { source: 'platform', ageSeconds: 240, fresh: false, signals: ['cpu', 'memory'] },
        { source: 'telemetry', ageSeconds: 8, fresh: true, signals: ['requests', 'errors', 'latency'] },
      ]
      n.absent = [...n.absent, 'cpu', 'memory']
      c.feed(s)
    })
    await feedLate()
    await openByName(page, 'Notify API')
    const rows = page.locator('#inspector .rows')
    // everything is read inside the loop: a snapshot from the server between two reads would wipe the fed one, and the next try feeds it again
    await expect(async () => {
      await feedLate()
      await expect(rows).toContainText('From platform', { timeout: 1000 })
      await expect(rows).toContainText('4m ago, late: no cpu, memory', { timeout: 1000 })
      await expect(rows).toContainText('From telemetry', { timeout: 1000 })
      await expect(rows).toContainText('Requests', { timeout: 1000 }) // what the fresh source says is still shown
      await expect(rows).not.toContainText('none fresh', { timeout: 1000 })
    }).toPass({ timeout: 15000 })
  })

  test('Links lists who it calls and who calls it, and a click opens that system', async ({ town, page }) => {
    await town.open()
    await openByName(page, 'Orders API')
    await page.locator('#inspector [data-tab="links"]').click()
    await expect(page.locator('#inspector .body')).toContainText('Calls')
    await expect(page.locator('#inspector .body')).toContainText('Orders DB')
    await expect(page.locator('#inspector .body')).toContainText('Called from outside')
    await expect(page.locator('#inspector .body')).toContainText('Mobile app')
    await expect(page.locator('#inspector .body')).toContainText('Credit bureau')
    await page.locator('#inspector .link[data-go="aa.orders-db"]').click()
    await page.waitForFunction(() => (window as any).city.inspector().id === 'aa.orders-db')
    await expect(page.locator('#inspector .head')).toContainText('Orders DB')
  })

  test('a link to a system the island filter hides says so and does not open', async ({ town, page }) => {
    await town.open('&islands=aa')
    await openByName(page, 'Orders API')
    await page.locator('#inspector [data-tab="links"]').click()
    const gateway = page.locator('#inspector .link.off')
    await expect(gateway.first()).toContainText('not on screen')
    await gateway.first().click()
    expect(await page.evaluate(() => (window as any).city.inspector().id)).toBe('aa.orders-api')
  })

  test('Logs has its four sections, fills the 5xx section when errors start, and reads again only on Refresh', async ({ town, page }) => {
    await town.open()
    await openByName(page, 'Orders API')
    await page.locator('#inspector [data-tab="logs"]').click()
    await expect(page.locator('#inspector [data-log-tab]')).toHaveText([/^5xx \d+$/, /^Slow \d+$/, /^Warnings and errors \d+$/, /^Exceptions \d+$/])
    await expect(page.locator('#inspector [data-section] .none, #inspector [data-section] .logs').first()).toBeVisible()
    await town.effect('aa.orders-api', 'Errors', 1)
    await town.until('aa.orders-api', (n) => n.errorRate > 0.05)
    // nothing is polled: the new errors show when the tab is read again
    await page.locator('#inspector [data-refresh-logs]').click()
    await page.locator('#inspector [data-log-tab="failed"]').click()
    await expect(page.locator('#inspector [data-section="failed"] .logs .log.error').first()).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('#inspector .log.error .count').first()).toContainText('×')
    await page.locator('#inspector [data-log-tab="exceptions"]').click()
    await expect(page.locator('#inspector [data-section="exceptions"] .logs .log').first()).toBeVisible()
  })

  test('a worker\'s Logs tab has only the warnings, errors and exceptions sections', async ({ town, page }) => {
    await town.open()
    await openByName(page, 'Orders worker')
    await page.locator('#inspector [data-tab="logs"]').click()
    await expect(page.locator('#inspector [data-log-tab]')).toHaveText([/^Warnings and errors \d+$/, /^Exceptions \d+$/])
  })

  test('Config lists each value with the file layer it comes from, and the file', async ({ town, page }) => {
    await town.open()
    await openByName(page, 'Orders API')
    await page.locator('#inspector [data-tab="config"]').click()
    await expect(page.locator('#inspector .body')).toContainText('aa.yaml')
    const role = page.locator('#inspector .cfg-row[data-key="role"]')
    await expect(role).toContainText('api')
    await expect(role.locator('.o')).toHaveText('this system')
    // a value nobody set comes from the defaults, and says so
    const origins = await page.locator('#inspector .cfg .o').allTextContents()
    expect(origins.some((o) => o === 'defaults.yaml' || o === 'built in' || o === 'pillar defaults')).toBe(true)
    // the ones the system sets itself are listed first
    expect(origins[0]).toBe('this system')
  })

  test('closes with the cross, with Escape, and with a click on the sea', async ({ town, page }) => {
    await town.open()
    await openByName(page, 'Orders API')
    await page.locator('#inspector-close').click()
    await expect(page.locator('#inspector')).toBeHidden()
    await openByName(page, 'Orders API')
    await page.keyboard.press('Escape')
    await expect(page.locator('#inspector')).toBeHidden()
    await openByName(page, 'Orders API')
    await page.mouse.click(4, 590)
    await expect(page.locator('#inspector')).toBeHidden()
    expect(await page.evaluate(() => (window as any).city.inspector().id)).toBeNull()
  })

  test('opening a system closes a service panel, and opening a service closes the drawer', async ({ town, page }) => {
    await town.open()
    await openByName(page, 'Orders API')
    await page.evaluate(() => (window as any).city.openService('aa/orders'))
    await expect(page.locator('#service-panel')).toBeVisible()
    await expect(page.locator('#inspector')).toBeHidden()
    await openByName(page, 'Orders API')
    await expect(page.locator('#service-panel')).toBeHidden()
    await expect(page.locator('#inspector')).toBeVisible()
  })

  test('closes by itself when the system leaves the town', async ({ town, page }) => {
    await town.open()
    await openByName(page, 'Orders API')
    await page.locator('#islands-button').click()
    await page.locator('#islands-list [data-id="bb"]').click()
    await page.waitForFunction(() => (window as any).city.inspector().id === null)
    await expect(page.locator('#inspector')).toBeHidden()
  })

  test('a state list click opens it too', async ({ town, page }) => {
    await town.open()
    await town.effect('cc.notify-api', 'Down')
    await town.until('cc.notify-api', (n) => n.state === 'Down')
    await page.locator('[data-list="Down"]').click()
    await page.locator('#state-list .hit').first().click()
    await page.waitForFunction(() => (window as any).city.inspector().id === 'cc.notify-api')
    await expect(page.locator('#inspector .why li')).toContainText('Down')
  })
})

test.describe('the legend', () => {
  test('is closed in automated runs, and the question mark opens and closes it', async ({ town, page }) => {
    await town.open()
    await expect(page.locator('#legend')).toBeHidden()
    await page.locator('#legend-button').click()
    await expect(page.locator('#legend')).toBeVisible()
    await expect(page.locator('#legend')).toContainText('Red beacon')
    await expect(page.locator('#legend')).toContainText('Dead letters')
    await page.locator('#legend-button').click()
    await expect(page.locator('#legend')).toBeHidden()
    await page.locator('#legend-button').click()
    await page.keyboard.press('Escape')
    await expect(page.locator('#legend')).toBeHidden()
  })

  test('has five tabs, opens on Problems, shows one tab at a time and starts on Problems again', async ({ town, page }) => {
    await town.open('&legend=1')
    const tabs = page.locator('#legend [role="tab"]')
    expect(await tabs.allTextContents()).toEqual([expect.stringContaining('Problems'), expect.stringContaining('Islands'), expect.stringContaining('Buildings'), expect.stringContaining('Traffic'), expect.stringContaining('Controls')])
    await expect(page.locator('#legend-tab-problems')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('#legend-panel-problems')).toBeVisible()
    await expect(page.locator('#legend-panel-buildings')).toBeHidden()
    await expect(page.locator('#legend [data-id="health-sign"]')).toBeVisible()
    await expect(page.locator('#legend [data-id="frozen"]')).toBeVisible()
    await page.locator('#legend-tab-islands').click()
    await expect(page.locator('#legend-panel-islands')).toBeVisible()
    await expect(page.locator('#legend-panel-problems')).toBeHidden()
    for (const id of ['island', 'hub', 'vendor', 'airport']) await expect(page.locator(`#legend [data-id="${id}"]`)).toBeVisible()
    await page.locator('#legend-tab-buildings').click()
    await expect(page.locator('#legend-panel-buildings')).toBeVisible()
    for (const id of ['api', 'gateway', 'broker', 'egress', 'asset-vault', 'vendor-building', 'terminal']) await expect(page.locator(`#legend [data-id="${id}"]`)).toBeVisible()
    await expect(page.locator('#legend-panel-buildings [data-id="hub"]')).toHaveCount(0)
    await page.locator('#legend-tab-traffic').click()
    await expect(page.locator('#legend [data-id="car"]')).toBeVisible()
    await page.locator('#legend-tab-controls').click()
    await expect(page.locator('#legend [data-id="wall"]')).toBeVisible()
    await expect(page.locator('#legend [data-id="chip-dlq"]')).toBeVisible()
    await page.locator('#legend-button').click()
    await page.locator('#legend-button').click()
    await expect(page.locator('#legend-tab-problems')).toHaveAttribute('aria-selected', 'true')
  })

  test('the arrow keys move between the tabs, and each tab fits the card without scrolling on a laptop screen', async ({ town, page }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    await town.open('&legend=1')
    await page.locator('#legend-tab-problems').focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('#legend-tab-islands')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('End')
    await expect(page.locator('#legend-tab-controls')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('#legend-tab-problems')).toHaveAttribute('aria-selected', 'true')
    for (const id of ['problems', 'islands', 'buildings', 'traffic', 'controls']) {
      await page.locator(`#legend-tab-${id}`).click()
      const fit = await page.locator(`#legend-panel-${id}`).evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }))
      expect(fit.scroll, id).toBeLessThanOrEqual(fit.client + 1)
    }
  })

  test('shows a picture for every entry, and the "more" fold opens', async ({ town, page }) => {
    await town.open('&legend=1')
    for (const id of ['problems', 'islands', 'buildings', 'traffic', 'controls']) {
      await page.locator(`#legend-tab-${id}`).click()
      const entries = page.locator(`#legend-panel-${id} .entry`)
      const n = await entries.count()
      expect(n, id).toBeGreaterThan(0)
      expect(await page.locator(`#legend-panel-${id} .entry .swatch:not(:has(svg, .emoji))`).count(), id).toBe(0)
    }
    await page.locator('#legend-tab-problems').click()
    const row = page.locator('#legend [data-id="frozen"] details')
    await expect(row).not.toHaveAttribute('open', '')
    await row.locator('summary').click()
    await expect(row).toContainText('45 seconds')
  })

  test('explains how traffic flows in a hub-and-spoke town: over the hub, never in the direct way', async ({ town, page }) => {
    await town.open('&legend=1')
    await page.locator('#legend-tab-traffic').click()
    for (const id of ['flow-hub', 'flow-outside-hub', 'flow-vendor-hub', 'flow-hidden-hub']) await expect(page.locator(`#legend [data-id="${id}"]`)).toBeVisible()
    await expect(page.locator('#legend [data-id="flow-direct"]')).toHaveCount(0)
    await expect(page.locator('#legend [data-id="signpost"]')).toHaveCount(0)
    await page.locator('#legend-tab-islands').click()
    await expect(page.locator('#legend [data-id="spoke"]')).toBeVisible()
    await expect(page.locator('#legend [data-id="ring-direct"]')).toHaveCount(0)
  })

  test('in a demo town shows the Break things row, and never shows the weather, which is not in use yet', async ({ town, page }) => {
    await town.open('&legend=1')
    await page.locator('#legend-tab-controls').click()
    await expect(page.locator('#legend [data-id="break"]')).toBeVisible()
    await page.locator('#legend-tab-problems').click()
    await expect(page.locator('#legend [data-id="weather"]')).toHaveCount(0)
    await expect(page.locator('#legend [data-id="hazard"]')).toContainText('on a car')
    await expect(page.locator('#legend [data-id="bubble"]')).toContainText('+N waiting')
    await expect(page.locator('#legend [data-id="health-sign"]')).toContainText('cloud provider')
    expect(await page.locator('#legend').innerText()).not.toMatch(/azure/i)
  })

  test('opens by itself on a first visit and not on the next', async ({ town, page }) => {
    await town.open('&legend=first')
    await expect(page.locator('#legend')).toBeVisible()
    await page.locator('#legend-close').click()
    await page.goto('/?test=1&quality=low&legend=first')
    await page.waitForFunction(() => (window as any).city?.seen.snapshots > 0)
    await expect(page.locator('#legend')).toBeHidden()
  })

  test('uses red only for failures', async ({ town, page }) => {
    await town.open('&legend=1')
    const red: string[] = []
    for (const id of ['problems', 'islands', 'buildings', 'traffic', 'controls']) {
      await page.locator(`#legend-tab-${id}`).click()
      red.push(...(await page.locator(`#legend-panel-${id} .swatch.red`).locator('xpath=..').locator('b').allTextContents()))
    }
    expect(red.sort()).toEqual(['Broken crates in a pen, a red beam and a count', 'Red beacon', 'Red exclamation mark above a building', 'Red flag on a car'])
  })
})

test.describe('Day and Dusk', () => {
  test('the button switches the light, and the choice is kept for the next visit', async ({ town, page }) => {
    await town.open()
    await expect(page.locator('#lighting')).toHaveText('Day')
    await page.locator('#lighting').click()
    await expect(page.locator('#lighting')).toHaveText('Dusk')
    await town.step(6)
    expect(await page.evaluate(() => (window as any).city.lighting())).toBe('dusk')
    expect(await page.evaluate(() => document.documentElement.dataset.lighting)).toBe('dusk')
    await page.goto('/?test=1&quality=low')
    await page.waitForFunction(() => (window as any).city?.seen.snapshots > 0)
    expect(await page.evaluate(() => (window as any).city.lighting())).toBe('dusk')
    // the address wins over what the browser remembers
    await page.goto('/?test=1&quality=low&light=day')
    await page.waitForFunction(() => (window as any).city?.seen.snapshots > 0)
    expect(await page.evaluate(() => (window as any).city.lighting())).toBe('day')
    await page.evaluate(() => localStorage.clear())
  })

  test('Dusk really changes the sky and the sea, and Day brings them back', async ({ town, page }) => {
    await town.open()
    const colours = () => page.evaluate(() => { const s = (window as any).city.stage; return { fog: s.scene.fog.color.getHexString(), exposure: s.renderer.toneMappingExposure } })
    const day = await colours()
    await page.locator('#lighting').click()
    await town.step(6)
    const dusk = await colours()
    expect(dusk.fog).not.toBe(day.fog)
    await page.locator('#lighting').click()
    await town.step(6)
    expect((await colours()).fog).toBe(day.fog)
    await page.evaluate(() => localStorage.clear())
  })
})

test.describe('the theme picker', () => {
  test('lists the themes and names the one in use', async ({ town, page }) => {
    await town.open()
    await expect(page.locator('#theme-button')).toContainText('Harbour town')
    await page.locator('#theme-button').click()
    await expect(page.locator('#theme-list .vb-row.sel')).toContainText('Harbour town')
    await page.locator('#theme-list .vb-row').first().click()
    expect(await page.evaluate(() => (window as any).city.themeId())).toBe('harbour-town')
  })

  test('a theme the page does not have is said so and the default is shown', async ({ town, page }) => {
    await town.open('&theme=nope')
    await expect(page.locator('#banner')).toContainText('no theme "nope"')
    expect(await page.evaluate(() => (window as any).city.themeId())).toBe('harbour-town')
  })
})

test.describe('island names', () => {
  test('from the air every island has its name over it, and close up the signs are gone', async ({ town, page }) => {
    await town.open()
    await page.evaluate(() => { const c = (window as any).city; c.stage.focus(c.stage.controls.target.clone(), 400, true) })
    await town.step(4)
    const far = await page.evaluate(() => { (window as any).city.step(0.2); return (window as any).city.islandLabels.names() })
    expect(far.map((n: any) => n.name).sort()).toEqual(expect.arrayContaining(['Alpha', 'Beta', 'Gamma']))
    await expect(page.locator('#island-labels')).toBeVisible()
    await page.evaluate(() => { const c = (window as any).city; c.stage.focus(c.stage.controls.target.clone(), 30, true) })
    await town.step(4)
    await expect(page.locator('#island-labels')).toBeHidden()
  })

  test('no sign covers an island or another sign, and the border of an island follows its worst building', async ({ town, page }) => {
    await town.open()
    await page.evaluate(() => { const c = (window as any).city; c.stage.focus(c.stage.controls.target.clone(), 400, true) })
    await town.step(4)
    const seen = await page.evaluate(() => {
      const c = (window as any).city
      c.step(0.2)
      const shown = c.islandLabels.names().filter((n: any) => n.shown)
      const boxes = shown.map((n: any) => { const r = document.querySelector(`#island-labels [data-id="${n.id}"]`)!.getBoundingClientRect(); return { id: n.id, x: r.x, y: r.y, w: r.width, h: r.height } })
      // each island's middle on the screen: no sign may sit over it
      const middles = c.town.islandLabels().map((l: any) => { const v = new c.THREE.Vector3(l.x, 0.6, l.z).project(c.stage.camera); return { id: l.id, x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight } })
      return { boxes, middles }
    })
    expect(seen.boxes.map((b: any) => b.id)).toEqual(expect.arrayContaining(['aa', 'bb', 'cc'])) // third parties outside the screen have no sign
    for (const b of seen.boxes) {
      for (const m of seen.middles) expect(m.x >= b.x && m.x <= b.x + b.w && m.y >= b.y && m.y <= b.y + b.h, `${b.id} sign covers the middle of ${m.id}`).toBe(false)
      for (const o of seen.boxes) if (o.id !== b.id) expect(b.x < o.x + o.w && o.x < b.x + b.w && b.y < o.y + o.h && o.y < b.y + b.h, `${b.id} and ${o.id} signs overlap`).toBe(false)
    }
    expect((await town.island('aa')).health).toBe('green')
    await town.effect('aa.orders-api', 'Down')
    await town.until('aa.orders-api', (n) => n.state === 'Down')
    await town.step(3)
    expect((await town.island('aa')).health).toBe('red')
    expect((await town.island('bb')).health).toBe('green')
  })

  test('each sign keeps its pillar\'s own colour on its outline', async ({ town, page }) => {
    await town.open()
    await page.evaluate(() => { const c = (window as any).city; c.stage.focus(c.stage.controls.target.clone(), 400, true) })
    await town.step(4)
    const signs = await page.evaluate(() => {
      const c = (window as any)
      c.city.step(0.2)
      return c.city.town.islandLabels().filter((l: any) => !l.vendor).map((l: any) => {
        const el = document.querySelector(`#island-labels [data-id="${l.id}"]`)!
        const want = new c.city.THREE.Color(l.color)
        return { id: l.id, got: getComputedStyle(el).borderTopColor.replace(/\s/g, ''), want: want.getStyle().replace(/\s/g, ''), colour: l.color }
      })
    })
    expect(signs.length).toBeGreaterThan(1)
    for (const s of signs) expect(s.got, `${s.id} sign`).toBe(s.want)
    expect(new Set(signs.map((s: any) => s.colour)).size).toBeGreaterThan(1) // the pillars differ, so the signs do
  })

  test('the ground under an island is told apart from the sea, by name', async ({ town, page }) => {
    await town.open()
    const spot = await page.evaluate(() => {
      const c = (window as any).city
      const l = c.town.islandLabels().find((x: any) => x.id === 'aa')
      const v = new c.THREE.Vector3(l.x, 0.55, l.z)
      c.stage.camera.updateMatrixWorld()
      v.project(c.stage.camera)
      return { x: ((v.x + 1) / 2) * window.innerWidth, y: ((1 - v.y) / 2) * window.innerHeight, found: c.town.islandAt(l.x, l.z)?.id }
    })
    expect(spot.found).toBe('aa')
    // the sea is no island
    expect(await page.evaluate(() => (window as any).city.town.islandAt(5000, 5000))).toBeNull()
  })
})

test.describe('the bar and the panels at Dusk', () => {
  const lum = (css: string) => { const [r, g, b] = css.match(/[\d.]+/g)!.slice(0, 3).map(Number); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const paint = (page: any, sel: string) => page.evaluate((s: string) => { const c = getComputedStyle(document.querySelector(s)!); return { bg: c.backgroundColor, fg: c.color } }, sel)

  test('the top bar, the drawer and the buttons are dark with light text', async ({ town, page }) => {
    await town.open('&light=dusk')
    for (const sel of ['#topbar', '#inspector', '#legend', '#search-input', '#home']) {
      const p = await paint(page, sel)
      expect(lum(p.bg), `${sel} background ${p.bg}`).toBeLessThan(90)
      expect(lum(p.fg), `${sel} text ${p.fg}`).toBeGreaterThan(170)
    }
    await town.open('&light=day')
    expect(lum((await paint(page, '#topbar')).bg)).toBeGreaterThan(200)
  })

  for (const width of [1440, 1920]) {
    test(`the top bar stays on one row at ${width} px wide`, async ({ town, page }) => {
      await page.setViewportSize({ width, height: 900 })
      await town.open('&light=dusk')
      const h = await page.evaluate(() => document.getElementById('topbar')!.getBoundingClientRect().height)
      expect(h).toBeLessThan(60)
      const rows = await page.evaluate(() => new Set([...document.querySelectorAll<HTMLElement>('#topbar button, #topbar input')].filter((e) => e.offsetParent !== null).map((e) => Math.round(e.getBoundingClientRect().top / 10))).size)
      expect(rows).toBe(1)
    })
  }
})

test.describe('the H key', () => {
  const pose = (page: import('@playwright/test').Page) => page.evaluate(() => { const c = (window as any).city; return [...c.stage.camera.position.toArray(), ...c.stage.controls.target.toArray()] })
  const away = (page: import('@playwright/test').Page) => page.evaluate(() => { const c = (window as any).city; c.stage.focus(c.town.islandFocusOf('cc').target, 40, true, 1) })

  test('frames the whole town again, the same view as the Home button', async ({ town, page }) => {
    await town.open()
    await away(page)
    await page.locator('#home').click()
    await town.step(4)
    const home = await pose(page)
    await away(page)
    await town.step(1)
    expect(await pose(page)).not.toEqual(home)
    await page.keyboard.press('h')
    await town.step(4)
    const after = await pose(page)
    for (let i = 0; i < 6; i++) expect(after[i]).toBeCloseTo(home[i], 1)
  })

  test('does nothing while typing in the search box', async ({ town, page }) => {
    await town.open()
    await away(page)
    await town.step(1)
    const before = await pose(page)
    await page.locator('#search-input').fill('h')
    await town.step(4)
    expect(await page.locator('#search-input').inputValue()).toBe('h')
    expect(await pose(page)).toEqual(before)
  })
})
