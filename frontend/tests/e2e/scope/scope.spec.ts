import { test, expect, type Page } from '@playwright/test'
import { API } from '../support/city'

// A live town whose environment has scope rules and an inventory source replaying a recorded response. The same checks run on two towns with the
// opposite conventions (scope-town-a: everything in the names; scope-town-b: tags, other resource types, derived telemetry names). The inspector says
// the same thing about both, which is the proof that the rules, not the program, know the conventions.

const B = process.env.E2E_SUITE === 'scopeb'
const town = B
  ? { subscription: 'Alpha Production', via: 'found by its tag', workspace: 'law-live-prod', workspaceVia: 'id', workspaceNote: 'its id is given, so nothing is looked up', apiRole: 'OrdersAPI', apiNote: 'derived from the environment template', apiResources: ['orders-api'], dbResources: 3, countedText: /3 instances/, apiLink: ['Console', /^https:\/\/console\.example\.test\/subscriptions\/[0-9a-f-]+\/apps\/orders-api$/], dbLink: ['Customer page', /^https:\/\/admin\.example\.test\/customers\/.+\?name=.+&env=prod$/] }
  : { subscription: 'al-prd-eu', via: 'found by its name', workspace: 'ws-prd-main', workspaceVia: 'name', workspaceNote: 'found by its name', apiRole: 'OrdersApi', apiNote: 'set on this system', apiResources: ['api-acme-al-ord-northeurope1x', 'plan-acme-al-ord-northeurope1x', 'plan-acme-al-ord-westeurope9z'], dbResources: 3, countedText: /1 instance.*2 instances|2 instances.*1 instance/, apiLink: ['Cloud portal', /^https:\/\/portal\.example\.test\/#@example\.test\/resource\/subscriptions\/.+\/sites\/api-acme-al-ord-northeurope1x$/], dbLink: ['Cloud portal', /^https:\/\/portal\.example\.test\/#@example\.test\/resource\/subscriptions\/.+\/databaseaccounts\/[0-9a-f]{32}-al-ord$/] }

async function openConfig(page: Page, name: string): Promise<void> {
  await page.goto('/?test=1&quality=low')
  await page.waitForFunction(() => (window as any).city?.seen.snapshots > 0)
  await page.locator('#search-input').fill(name)
  await page.locator('#search-results .hit').first().click()
  await page.locator('#inspector [data-tab="config"]').click()
}

test.describe(`a live town with scope rules (${B ? 'tags and derived names' : 'names'})`, () => {
  test('the server places an API: its subscription, workspace, telemetry role and resources', async ({ request }) => {
    // the inventory is read on the first poll, so give it a moment
    await expect.poll(async () => (await (await request.get(`${API}/api/systems/aa.orders-api`)).json()).scope?.inventoryState, { timeout: 15_000 }).toBe('read')
    const scope = (await (await request.get(`${API}/api/systems/aa.orders-api`)).json()).scope
    expect(scope.subscription).toBe(town.subscription)
    expect(scope.workspace).toBe(town.workspace)
    expect(scope.workspaceVia).toBe(town.workspaceVia)
    expect(scope.telemetryRole).toBe(town.apiRole)
    expect(scope.resources.map((r: any) => r.name)).toEqual(town.apiResources)
    expect(scope.problems).toEqual([])
  })

  test('the Config tab says where the system lives, and how each value was found', async ({ page }) => {
    await openConfig(page, 'Orders API')
    await expect(page.locator('#inspector .scope-title')).toHaveText('Where it lives')
    await expect(page.locator('#inspector .scope-status')).toHaveCount(0) // the inventory has been read
    const sub = page.locator('#inspector .cfg-row[data-key="account"]')
    await expect(sub).toContainText(town.subscription)
    await expect(sub.locator('.o')).toHaveText(town.via)
    const workspace = page.locator('#inspector .cfg-row[data-key="telemetry store"]')
    await expect(workspace).toContainText(town.workspace)
    await expect(workspace.locator('.o')).toHaveText(town.workspaceNote) // by name in one town, by an id given outright in the other
    const role = page.locator('#inspector .cfg-row[data-key="telemetry role"]')
    await expect(role).toContainText(town.apiRole)
    await expect(role.locator('.o')).toHaveText(town.apiNote)
    for (const name of town.apiResources) await expect(page.locator(`#inspector .cfg-row[data-resource="${name}"]`)).toBeVisible()
  })

  test('a tenant database lists its tenants by their friendly names', async ({ page }) => {
    await openConfig(page, 'Orders DB')
    const rows = page.locator('#inspector .cfg-row[data-resource]')
    await expect(rows).toHaveCount(town.dbResources)
    const text = (await rows.allTextContents()).join(' ')
    for (const customer of ['Acme Bank', 'Borealis Credit Union', 'Cygnus Finance']) expect(text).toContain(customer)
  })

  test('the Tags tab shows the tags the provider keeps: shared ones once, then each resource', async ({ page, request }) => {
    test.skip(B, 'only the recorded inventory of town A carries tags on the databases')
    await expect.poll(async () => (await (await request.get(`${API}/api/systems/aa.orders-db`)).json()).scope?.inventoryState, { timeout: 15_000 }).toBe('read')
    const scope = (await (await request.get(`${API}/api/systems/aa.orders-db`)).json()).scope
    expect(scope.resources.map((r: any) => r.tags?.team)).toEqual(['Payments', 'Payments', 'Payments'])
    await openConfig(page, 'Orders DB')
    await page.locator('#inspector [data-tab="tags"]').click()
    await expect(page.locator('#inspector .scope-title').first()).toHaveText('On all 3 resources')
    await expect(page.locator('#inspector .cfg-row[data-tag="team"]')).toHaveCount(1)
    await expect(page.locator('#inspector .tag-res')).toHaveCount(3)
    await expect(page.locator('#inspector .tag-res[data-resource$="-al-ord"] .cfg-row[data-tag="tenant"]')).toHaveCount(3)
    await expect(page.locator('#inspector .tag-res').first()).toContainText('Acme Bank')
  })

  test('a system whose resources carry no tags has no Tags tab', async ({ page }) => {
    test.skip(B, 'town B has its own tags')
    await openConfig(page, 'Orders API')
    await expect(page.locator('#inspector [data-tab="tags"]')).toHaveCount(0)
  })

  // The environment's link rules turn each resource into addresses; the program only shows them (it never opens or fetches one).
  test('the server sends the links the rules make for each resource', async ({ request }) => {
    await expect.poll(async () => (await (await request.get(`${API}/api/systems/aa.orders-api`)).json()).scope?.inventoryState, { timeout: 15_000 }).toBe('read')
    const scope = (await (await request.get(`${API}/api/systems/aa.orders-api`)).json()).scope
    const links = scope.resources.flatMap((r: any) => r.links ?? [])
    expect(links.length).toBeGreaterThan(0)
    for (const l of links) expect(l.url).toMatch(/^https:\/\//)
  })

  test('the Config tab puts a link on each resource row, opening in a new tab without access to this page', async ({ page }) => {
    await openConfig(page, 'Orders API')
    const link = page.locator(`#inspector .cfg-row.res[data-resource="${town.apiResources[0]}"] a.out`)
    await expect(link).toHaveText(`${town.apiLink[0]} ↗`)
    await expect(link).toHaveAttribute('href', town.apiLink[1] as RegExp)
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', /noopener/)
    await expect(link).toHaveAttribute('rel', /noreferrer/)
  })

  test('each tenant database account has its own link', async ({ page }) => {
    await openConfig(page, 'Orders DB')
    const links = page.locator('#inspector .cfg-row.res a.out')
    await expect(links).toHaveCount(town.dbResources)
    const hrefs = await links.evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).getAttribute('href')!))
    expect(new Set(hrefs).size).toBe(town.dbResources)
    for (const h of hrefs) expect(h).toMatch(town.dbLink[1] as RegExp)
  })

  test('search finds a system by its service code and shows the code, while the building keeps its plain name', async ({ page }) => {
    await page.goto('/?test=1&quality=low')
    await page.waitForFunction(() => (window as any).city?.seen.snapshots > 0)
    const node = await page.evaluate(() => (window as any).city.seen.last.groups.flatMap((g: any) => g.nodes).find((n: any) => n.id === 'aa.orders-api'))
    expect(node.name).toBe('Orders API')
    // the town without a serviceCode has no code to find or show
    expect(node.serviceCode).toBe(B ? null : 'ord')
    if (B) return
    await page.locator('#search-input').fill('ord')
    const hit = page.locator('#search-results .hit').first()
    await expect(hit).toContainText('Orders API')
    await expect(hit).toContainText('ord')
    await hit.click()
    await expect(page.locator('#inspector .head')).toContainText('Orders API')
  })

  test('the Overview tab says where to open the system, and puts the link of each tenant database on its tenant row', async ({ page }) => {
    await page.goto('/?test=1&quality=low')
    await page.waitForFunction(() => (window as any).city?.seen.snapshots > 0)
    await page.locator('#search-input').fill('Orders API')
    await page.locator('#search-results .hit').first().click()
    await expect(page.locator('#inspector h4', { hasText: 'Open in' })).toBeVisible()
    await expect(page.locator('#inspector .row.open-in a.out').first()).toHaveAttribute('href', town.apiLink[1] as RegExp)
    await page.locator('#search-input').fill('Orders DB')
    await page.locator('#search-results .hit').first().click()
    // a tenant database's link sits on its Tenants row, or under Open in when that tenant has no row; either way there is one for each
    const rows = page.locator('#inspector .tenant-link a.out, #inspector .row.open-in a.out')
    await expect(rows).toHaveCount(town.dbResources)
    for (const h of await rows.evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).getAttribute('href')!))) expect(h).toMatch(town.dbLink[1] as RegExp)
  })

  // Nobody listed these tenants. The accounts' tag names them, so they stand in the yard as customers under those names, not as unknown "?" pods.
  test('tenants nobody listed are shown under the name the accounts are tagged with', async ({ page }) => {
    test.skip(B, 'town B has no tenant database in its pillar file')
    await page.goto('/?test=1&quality=low')
    await page.waitForFunction(() => (window as any).city?.seen.snapshots > 0)
    await expect.poll(async () => page.evaluate(() => (window as any).city.seen.last.tenants.map((t: any) => t.name).sort()), { timeout: 20_000 })
      .toEqual(['Acme Bank', 'Borealis Credit Union', 'Cygnus Finance'])
    expect(await page.evaluate(() => (window as any).city.seen.last.tenants.every((t: any) => t.kind === 'Customer'))).toBe(true)
    await page.locator('#search-input').fill('Orders DB')
    await page.locator('#search-results .hit').first().click()
    // the "Open in" rows follow the tenant rows, so they are left out
    const list = page.locator('#inspector h4', { hasText: 'Tenants' }).locator('~ .row:not(.open-in)')
    await expect(list).toHaveCount(3)
    const text = (await list.allTextContents()).join(' ')
    for (const customer of ['Acme Bank', 'Borealis Credit Union', 'Cygnus Finance']) expect(text).toContain(customer)
    expect(text).not.toContain('unknown')
  })

  // Long resource names and types used to squeeze the tenant text to one letter wide. The rows wrap instead, at the drawer's width and at a narrow one.
  for (const width of [1280, 520]) {
    test(`resource rows wrap inside the drawer and keep the tenant readable (${width}px wide)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await openConfig(page, 'Orders DB')
      const rows = page.locator('#inspector .cfg-row.res')
      await expect(rows).toHaveCount(town.dbResources)
      const widths = await rows.locator('.v').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width))
      for (const w of widths) expect(w).toBeGreaterThan(60)
      const overflow = await page.locator('#inspector').evaluate((el) => {
        const box = el.getBoundingClientRect()
        const wide = [...el.querySelectorAll('.cfg-row.res *')].filter((c) => c.getBoundingClientRect().right > box.right + 1).length
        return { sideways: el.scrollWidth - el.clientWidth, wide }
      })
      expect(overflow.sideways).toBeLessThanOrEqual(1)
      expect(overflow.wide).toBe(0)
    })
  }

  test('a system of the other pillar is placed in its own subscription', async ({ page }) => {
    await openConfig(page, 'Ledger API')
    await expect(page.locator('#inspector .cfg-row[data-key="account"]')).toContainText(B ? 'Beta Production' : 'be-prd-eu')
  })

  // Phase 2, slice 3: the floors come from the counted instances, and the two conventions count the same town (plan workers; container replicas).
  test('the server reports the counted instances of each system, and none for what has no count', async ({ request }) => {
    await expect.poll(async () => (await (await request.get(`${API}/api/systems/aa.orders-api`)).json()).scope?.inventoryState, { timeout: 15_000 }).toBe('read')
    await expect.poll(async () => {
      const snap = await (await request.get(`${API}/api/snapshot/latest`)).json()
      return Object.fromEntries(snap.groups.flatMap((g: any) => g.nodes).map((n: any) => [n.id, `${n.state}:${n.instancesHealthy}/${n.instancesTotal}`]))
    }, { timeout: 15_000 }).toMatchObject({
      'aa.orders-api': 'Degraded:3/3', 'aa.orders-worker': 'Healthy:3/3', 'bb.ledger-api': 'Healthy:5/5', 'bb.ledger-worker': 'Healthy:5/5', // the API's 2% errors are past the amber line (slice 4)
      'aa.orders-db': 'Degraded:0/0', // an account has no instances to count (slice 5: a tenant at 95% of its capacity makes it amber)
    })
  })

  test('a building has as many floors as its counted instances ask for, and the plaque says so', async ({ page }) => {
    await page.goto('/?test=1&quality=low')
    await page.waitForFunction(() => (window as any).city?.seen.snapshots > 0)
    await page.waitForFunction(() => (window as any).city.inspect('aa.orders-api')?.state === 'Degraded')
    await page.evaluate(() => (window as any).city.step(2))
    const orders = await page.evaluate(() => (window as any).city.inspect('aa.orders-api'))
    const ledger = await page.evaluate(() => (window as any).city.inspect('bb.ledger-api'))
    expect(orders.floors).toBe(3)
    expect(orders.plaque).toBe('3/3 healthy')
    expect(ledger.floors).toBe(5)
    expect(ledger.plaque).toBe('5/5 healthy')
  })

  test('the Config tab adds the instances up and shows what each resource counts', async ({ page }) => {
    await openConfig(page, 'Orders API')
    await expect(page.locator('#inspector .cfg-row[data-key="instances"] .v')).toHaveText('3')
    const counted = page.locator('#inspector .cfg-row[data-resource]', { hasText: /\d+ instances?/ })
    expect((await counted.allTextContents()).join(' ')).toMatch(town.countedText)
  })

  // Phase 2, slice 4: request rate, errors and latency come from a recorded workspace answer, each town with its own query. A system with too few calls
  // is quiet. Both towns show the same numbers because the query, not the program, knows where they live.
  test('the server reads rate, errors and latency from the workspace, and calls a system with too few calls quiet', async ({ request }) => {
    await expect.poll(async () => {
      const snap = await (await request.get(`${API}/api/snapshot/latest`)).json()
      const n = snap.groups.flatMap((g: any) => g.nodes).find((x: any) => x.id === 'aa.orders-api')
      return n.requestsPerSecond
    }, { timeout: 15_000 }).toBe(10)
    const snap = await (await request.get(`${API}/api/snapshot/latest`)).json()
    const nodes = Object.fromEntries(snap.groups.flatMap((g: any) => g.nodes).map((n: any) => [n.id, n]))

    expect(nodes['aa.orders-api']).toMatchObject({ state: 'Degraded', errorRate: 0.02, latencyMs: 120, quiet: false, instancesTotal: 3 })
    expect(nodes['aa.orders-worker']).toMatchObject({ state: 'Healthy', requestsPerSecond: 2, latencyMs: 400, quiet: false })
    expect(nodes['hub.apim']).toMatchObject({ state: 'Healthy', requestsPerSecond: 20, quiet: false })
    // four calls, every one an error and slow: past every line if it counted, so it is quiet and healthy
    expect(nodes['bb.ledger-api']).toMatchObject({ state: 'Healthy', quiet: true, errorRate: 0, latencyMs: 0, instancesTotal: 5 })
    expect(nodes['bb.ledger-api'].requestsPerSecond).toBeCloseTo(4 / 300, 6)
    // no row at all: no calls in the window
    expect(nodes['bb.ledger-worker']).toMatchObject({ state: 'Healthy', quiet: true, requestsPerSecond: 0 })
    // a database has no span metrics, so it is never quiet (slice 5: its state comes from the platform metrics)
    expect(nodes['aa.orders-db']).toMatchObject({ state: 'Degraded', quiet: false })
  })

  test('the inspector shows the real numbers of a busy system and says quiet for a quiet one', async ({ page }) => {
    await openOverview(page, 'Orders API')
    await expect(page.locator('#inspector .row', { hasText: 'Errors' })).toContainText('2.00%')
    await expect(page.locator('#inspector .row', { hasText: 'Latency / SLA' })).toContainText('120 ms')

    await openOverview(page, 'Ledger API')
    await expect(page.locator('#inspector .row', { hasText: 'Errors' })).toContainText('quiet: too few calls to judge')
    await expect(page.locator('#inspector .row', { hasText: 'Latency / SLA' })).toContainText('quiet: too few calls to judge')
    await expect(page.locator('#inspector .row', { hasText: 'Requests' })).toContainText('0.0/s')
  })

  test('the Config tab shows the minimum calls and where it came from', async ({ page }) => {
    await openConfig(page, 'Orders API')
    const row = page.locator('#inspector .cfg-row[data-key="minCalls"]')
    await expect(row.locator('.v')).toHaveText('20')
    await expect(row.locator('.o')).toContainText('defaults.yaml')
  })

  test('the building of a quiet system says so and stays green; the busy one with errors is amber', async ({ page }) => {
    await page.goto('/?test=1&quality=low')
    await page.waitForFunction(() => (window as any).city?.seen.snapshots > 0)
    await page.waitForFunction(() => (window as any).city.inspect('aa.orders-api')?.state === 'Degraded')
    await page.evaluate(() => (window as any).city.step(2))
    const busy = await page.evaluate(() => (window as any).city.inspect('aa.orders-api'))
    const quiet = await page.evaluate(() => (window as any).city.inspect('bb.ledger-api'))
    expect(busy).toMatchObject({ beacon: 'amber', quiet: false })
    expect(quiet).toMatchObject({ state: 'Healthy', beacon: 'green', quiet: true })
  })

  // Phase 2, slice 5: CPU, memory, capacity used and throttling come from recorded platform metrics, each town with its own metric entries (percentages of
  // plans and request units over provisioned throughput; cores and bytes over limits and a normalised consumption metric). Both show the same lights.
  test('the server reads CPU and memory of the plans and capacity and throttling of the accounts, the busiest resource deciding', async ({ request }) => {
    await expect.poll(async () => {
      const snap = await (await request.get(`${API}/api/snapshot/latest`)).json()
      return snap.groups.flatMap((g: any) => g.nodes).find((x: any) => x.id === 'aa.orders-api').cpu
    }, { timeout: 15_000 }).not.toBeUndefined()
    const snap = await (await request.get(`${API}/api/snapshot/latest`)).json()
    const nodes = Object.fromEntries(snap.groups.flatMap((g: any) => g.nodes).map((n: any) => [n.id, n]))

    expect(nodes['aa.orders-api'].cpu).toBeCloseTo(0.64, 6) // the western plan, not the northern one at 42%
    expect(nodes['aa.orders-api'].memory).toBeCloseTo(0.71, 6)
    expect(nodes['bb.ledger-api'].cpu).toBeCloseTo(0.4, 6)
    expect(nodes['bb.ledger-api'].memory).toBeCloseTo(0.52, 6)
    expect(nodes['aa.orders-db']).toMatchObject({ state: 'Degraded' })
    expect(nodes['aa.orders-db'].utilisation).toBeCloseTo(0.95, 6) // Borealis uses 95% of its provisioned throughput
    expect(nodes['aa.orders-db'].throttled).toBeCloseTo(0.1, 6) // and a tenth of its requests are turned away
    expect(nodes['bb.ledger-db'].utilisation).toBeCloseTo(0.5, 6)
    expect(nodes['bb.ledger-db'].throttled).toBe(0)
    expect(nodes['bb.ledger-db'].state).toBe('Healthy')
    // the databases and plans are not asked for each other's signals
    expect(nodes['aa.orders-api'].utilisation ?? null).toBeNull()
    expect(nodes['aa.orders-db'].cpu ?? null).toBeNull()
  })

  test('the inspector shows the plan and the account with their tones', async ({ page }) => {
    await openOverview(page, 'Orders API')
    await expect(page.locator('#inspector .row', { hasText: 'CPU' })).toContainText('64%')
    await expect(page.locator('#inspector .row', { hasText: 'Memory' })).toContainText('71%')

    await openOverview(page, 'Orders DB')
    await expect(page.locator('#inspector .row', { hasText: 'Capacity used' })).toContainText('95%')
    await expect(page.locator('#inspector .row', { has: page.getByText('Throttled', { exact: true }) })).toContainText('10.0%')
  })

  test('the beacon of a throttled account is red and a calm plan is green', async ({ page }) => {
    await page.goto('/?test=1&quality=low')
    await page.waitForFunction(() => (window as any).city?.seen.snapshots > 0)
    await page.waitForFunction(() => (window as any).city.inspect('aa.orders-db')?.state === 'Degraded')
    await page.evaluate(() => (window as any).city.step(2))
    const db = await page.evaluate(() => (window as any).city.inspect('aa.orders-db'))
    const ledger = await page.evaluate(() => (window as any).city.inspect('bb.ledger-api'))
    expect(db).toMatchObject({ beacon: 'red' })
    expect(ledger).toMatchObject({ beacon: 'green', quiet: true })
  })
})

async function openOverview(page: Page, name: string): Promise<void> {
  await page.goto('/?test=1&quality=low')
  await page.waitForFunction(() => (window as any).city?.seen.snapshots > 0)
  await page.locator('#search-input').fill(name)
  await page.locator('#search-results .hit').first().click()
  await page.locator('#inspector [data-tab="overview"]').click()
}
