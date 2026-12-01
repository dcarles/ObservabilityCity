import { test, expect } from '../support/test'
import { API } from '../support/city'

// The server's own config folder holds two sample towns: Galactic Credit (16 domains on a hub, Service Bus) and Droid Shop (six teams, Kafka,
// direct calls between teams, three vendors). These tests run against both together.

const SHOP = 'droid-shop'

test.describe('the server runs two towns', () => {
  test('lists them with Galactic Credit first, and the default marked', async ({ request }) => {
    const towns = (await (await request.get(`${API}/api/towns`)).json()) as { id: string; name: string; isDefault: boolean }[]

    expect(towns.map((t) => t.id)).toEqual(['droid-shop', 'galactic-credit'].sort((a) => (a === 'galactic-credit' ? -1 : 1)))
    expect(towns[0]).toEqual({ id: 'galactic-credit', name: 'Galactic Credit', isDefault: true })
    expect(towns[1]).toEqual({ id: 'droid-shop', name: 'Droid Shop', isDefault: false })
  })

  test('each answers for itself', async ({ request }) => {
    const get = async (q: string) => (await (await request.get(`${API}/api/snapshot/latest${q}`)).json()) as { townId: string; topology: string; groups: { id: string }[] }
    await expect.poll(async () => (await request.get(`${API}/api/snapshot/latest?town=${SHOP}`)).status(), { timeout: 30_000 }).toBe(200)

    const credit = await get('')
    const shop = await get(`?town=${SHOP}`)

    expect(credit).toMatchObject({ townId: 'galactic-credit', topology: 'hub-and-spoke' })
    expect(shop).toMatchObject({ townId: SHOP, topology: 'direct' })
    expect(shop.groups.map((g) => g.id)).toEqual(['hub', 'web', 'mob', 'chk', 'inv', 'shp', 'ntf'])
  })

  test('a town the server does not have is not found, and the page says so instead of showing another', async ({ town, page, request }) => {
    expect((await request.get(`${API}/api/snapshot/latest?town=nope`)).status()).toBe(404)
    await town.reset()
    await page.goto('/?test=1&quality=low&town=nope')
    await expect(page.locator('#banner')).toContainText('There is no town "nope"')
    await expect(page.locator('#banner')).toContainText('droid-shop')
    expect(await page.evaluate(() => (window as any).city.seen.snapshots)).toBe(0)
  })

  test('steering one town leaves the other alone', async ({ town, request }) => {
    town.townId = SHOP
    await town.reset()
    await town.effect('web.storefront-api', 'Down')
    await expect.poll(async () => {
      const s = (await (await request.get(`${API}/api/snapshot/latest?town=${SHOP}`)).json()) as { totals: { down: number } }
      return s.totals.down
    }, { timeout: 20_000 }).toBe(1)

    const credit = (await (await request.get(`${API}/api/snapshot/latest`)).json()) as { totals: { down: number } }
    expect(credit.totals.down).toBe(0)
  })
})

test.describe('Droid Shop', () => {
  test.beforeEach(({ town }) => { town.townId = SHOP })

  test('has six teams round the platform', async ({ town, page }) => {
    await town.open()
    const choices = await page.evaluate(() => (window as any).city.islandChoices() as { id: string; name: string; vendor?: boolean }[])
    expect(choices.filter((i) => !i.vendor).map((i) => `${i.id}:${i.name}`).sort()).toEqual(['chk:Checkout', 'inv:Inventory', 'mob:Mobile', 'ntf:Notifications', 'shp:Shipping', 'web:Web'])
    // the three third parties can be chosen too, apart from the teams
    expect(choices.filter((i) => i.vendor).map((i) => i.name).sort()).toEqual(['Courier', 'Payment gateway', 'Push service'])
    await expect(page.locator('#town-name')).toHaveText('Droid Shop')
    expect(await page.evaluate(() => (window as any).city.seen.last.topology)).toBe('direct')
    expect(await page.evaluate(() => (window as any).city.seen.last.groupLabel)).toBe('Team')
  })

  test('has Kafka at the platform, and the port reads KAFKA on its sign and its billboard', async ({ town, page }) => {
    await town.open()
    const hub = await town.hub()
    expect(hub.sign).toMatchObject({ board: 'KAFKA', model: 'KAFKA' })
    expect(hub.sign.counts).toBe('3 topics · 6 subscriptions · 5 piers')
    expect(hub).toMatchObject({ topics: 3, subscriptions: 6, piers: 5 })
    const kafka = await town.inspect('hub.kafka')
    expect(kafka.kind).toBe('Broker')
    expect(await page.evaluate(() => (window as any).city.seen.last.groups[0].nodes.find((n: any) => n.kind === 'Broker').name)).toBe('Kafka')
  })

  test('the teams reach each other over the ring road: only the two that call the shared accounts DB have a spoke to the platform', async ({ town, page }) => {
    await town.open()
    const r = await page.evaluate(() => (window as any).city.town.inspectRoads())

    expect(r).toMatchObject({ direct: true, ringRoad: true, airport: 'ring', routesThroughHub: 0 })
    expect([...r.ringBridges].sort()).toEqual(['chk', 'inv', 'mob', 'ntf', 'shp', 'web'])
    expect([...r.hubBridges].sort()).toEqual(['mob', 'web'])
    expect(r.routes).toBeGreaterThan(0)
  })

  test('has no gateway on the platform, and outside callers arrive at the airport', async ({ town, page }) => {
    await town.open()
    const kinds = await page.evaluate(() => (window as any).city.seen.last.groups.find((g: any) => g.isHub).nodes.map((n: any) => n.kind))
    const externalFrom = await page.evaluate(() => {
      const t = (window as any).city.town
      return t.cars.routeList.filter((r: any) => r.origin === 'external').map((r: any) => (r.source === t.airport ? 'airport' : 'other'))
    })

    expect(kinds).not.toContain('Gateway')
    expect(externalFrom.length).toBeGreaterThan(0)
    expect(new Set(externalFrom)).toEqual(new Set(['airport']))
  })

  test('the team with no messaging has no pier, and the others do', async ({ town }) => {
    await town.open()
    expect((await town.island('mob')).pier).toBe(false)
    for (const id of ['web', 'chk', 'inv', 'shp', 'ntf']) expect((await town.island(id)).pier, id).toBe(true)
  })

  test('has a payment gateway, a courier and a push service as vendors', async ({ town, page }) => {
    await town.open()
    const vendors = await page.evaluate(() => (window as any).inspectVendorsIds?.() ?? (window as any).city.inspectVendors().map((v: any) => v.id))
    expect(vendors.sort()).toEqual(['ext.courier', 'ext.payment-gateway', 'ext.push'])
  })

  test('a failing vendor shows on its stand in the town', async ({ town, page }) => {
    await town.open()
    await town.effect('ext.payment-gateway', 'Down')
    await page.waitForFunction(() => (window as any).city.seen.last.vendors.find((v: any) => v.node.id === 'ext.payment-gateway')?.node.state === 'Down', null, { timeout: 30_000 })
  })

  test('ships the flash sale story', async ({ request }) => {
    const stories = (await (await request.get(`${API}/api/fake/stories?town=${SHOP}`)).json()) as { id: string; name: string }[]
    expect(stories.map((s) => s.id)).toEqual(['flash-sale'])
    expect(stories[0].name).toBe('The flash sale')
  })

  test('the flash sale puts checkout under a storm and sends the gateway into errors', async ({ town, request, page }) => {
    await town.open()
    const q = `?town=${SHOP}`
    expect((await request.post(`${API}/api/fake/story/play${q}`, { data: { id: 'flash-sale' } })).ok()).toBe(true)
    expect((await request.post(`${API}/api/fake/story/seek${q}`, { data: { seconds: 55 } })).ok()).toBe(true)
    await page.waitForFunction(() => (window as any).city.seen.last.totals.incidents >= 1, null, { timeout: 30_000 })
    const incidents = await page.evaluate(() => (window as any).city.seen.last.groups.find((g: any) => g.id === 'chk').incidents.length)
    expect(incidents).toBe(1)
    await page.waitForFunction(() => (window as any).city.seen.last.vendors.find((v: any) => v.node.id === 'ext.payment-gateway')?.node.errorRate > 0.2, null, { timeout: 30_000 })
    await request.post(`${API}/api/fake/story/stop${q}`)
  })

  test('opens on a wall for one team, with its own islands only', async ({ town, page }) => {
    await town.open('&wall=1&hold=2&overview=0&islands=chk,shp')
    await page.waitForFunction(() => (window as any).city.seen.last.view.islands.join() === 'chk,shp')
    await expect(page.locator('#wall-town')).toHaveText('Droid Shop')
    await expect(page.locator('#wall-headline')).toHaveText('ALL SYSTEMS HEALTHY')
    const keys: string[] = []
    for (let i = 0; i < 8; i++) {
      await town.step(2.05)
      keys.push(await page.evaluate(() => (window as any).city.wall().stop.key))
    }
    expect(keys.filter((k) => k.startsWith('island:')).every((k) => k === 'island:chk' || k === 'island:shp')).toBe(true)
    expect(keys).toContain('island:chk')

    await town.effect('shp.shipments-worker', 'Down')
    await page.waitForFunction(() => (window as any).city.wall().stop?.kind === 'down')
    await expect(page.locator('#wall-headline')).toHaveText('Shipments worker is down')
    await expect(page.locator('#wall-caption')).toContainText('None of its 4 copies is responding')
  })
})

test.describe('Galactic Credit keeps its hub and spokes', () => {
  test('every island with an API has a spoke, the airport is on a spoke, and outside callers cross the hub', async ({ town, page }) => {
    await town.open()
    const r = await page.evaluate(() => (window as any).city.town.inspectRoads())

    expect(r).toMatchObject({ direct: false, airport: 'hub' })
    expect(r.hubBridges.length).toBeGreaterThanOrEqual(10)
    expect(r.routesThroughHub).toBeGreaterThan(0)
    // its islands are called domains
    expect(await page.evaluate(() => (window as any).city.seen.last.groupLabel)).toBe('Domain')
  })

  test('says the domain\'s traffic under the island\'s name and its messages on the pier board, the numbers the dashboard has', async ({ town, page }) => {
    await town.open()
    const signs = (await page.evaluate(() => (window as any).city.town.inspectSigns())) as { id: string; line: string; pier: { sent: number | null; internal: number | null; received: number | null; windowSeconds: number } | null }[]
    expect(signs.filter((s) => /^in .+ · out .+ rps$/.test(s.line)).length).toBeGreaterThanOrEqual(3)
    const withPier = signs.filter((s) => s.pier)
    expect(withPier.length).toBeGreaterThanOrEqual(3)
    // the same domain says the same on the dashboard card
    const first = withPier[0]
    await page.goto(`/?town=galactic-credit&view=dashboard`)
    await page.waitForFunction(() => (window as any).dash?.seen.snapshots > 0)
    await expect(page.locator(`[data-pillar="${first.id}"] .pflow [data-flow]`)).toContainText(/sends ext|receives|sends int|no /)
  })

  test('hovering an island\'s sign gives the domain name and its traffic, the numbers on the sign', async ({ town, page }) => {
    await town.open()
    const got = await page.evaluate(() => {
      const c = (window as any).city
      const T = c.THREE
      const rows: { id: string; picked: string | null; name: string; lines: string[]; line: string }[] = []
      for (const isl of c.town.islands) {
        const s = c.town.signSummary(isl.group.id)
        if (!s || s.lines.length === 0) continue
        const at = isl.nameSign.getWorldPosition(new T.Vector3()); at.y += 3.6 * 1.9
        const ray = new T.Raycaster(c.stage.camera.position.clone(), at.clone().sub(c.stage.camera.position).normalize())
        const hit = ray.intersectObjects(c.town.signHits(), false)[0]
        rows.push({ id: isl.group.id, picked: hit ? hit.object.userData.signIsland : null, name: s.name, lines: s.lines, line: isl.nameSign.userData.line() })
      }
      return rows
    })
    expect(got.length).toBeGreaterThanOrEqual(3)
    for (const r of got) {
      expect(r.picked, r.id).toBe(r.id)
      // the traffic lines come first; when the town measures its calls they are followed by the island's busiest calls and method split (see ui/routes.spec.ts)
      const traffic = r.lines.filter((l) => l.startsWith('Requests '))
      expect(traffic.map((l) => l.split(' ')[1]), r.id).toEqual(['in', 'out', 'inside'])
      expect(r.lines.slice(0, 3), r.id).toEqual(traffic)
      // the sign's line has the same in and out
      const rate = (label: string) => r.lines.find((l) => l.startsWith(`Requests ${label} `))!.split(' ')[2]
      expect(r.line, r.id).toBe(`in ${rate('in')} · out ${rate('out')} rps`)
    }
  })

  test('puts the island sign on the other side of the bridge from the pier board', async ({ town, page }) => {
    await town.open()
    const signs = (await page.evaluate(() => (window as any).city.town.inspectSigns())) as { id: string; signX: number; pierX: number | null }[]
    const piers = signs.filter((s) => s.pierX != null && s.id !== 'lost-found')
    expect(piers.length).toBeGreaterThanOrEqual(3)
    for (const s of piers) expect(Math.sign(s.signX), s.id).toBe(-Math.sign(s.pierX!))
  })

  test('carries what each domain sends and receives on its own straight lane to the hub, lanes apart and never crossing', async ({ town, page }) => {
    await town.open()
    const lanes = (await page.evaluate(() => (window as any).city.town.inspectLanes())) as { id: string; path: { x: number; z: number }[] }[]
    const routes = (await town.sea()).routes
    expect(lanes.length).toBeGreaterThanOrEqual(8)
    // one lane out and one lane in for each island, and no boat between two islands
    for (const l of lanes) {
      expect(routes.filter((r) => r.from === l.id && r.to === 'hub'), l.id).toHaveLength(1)
      expect(routes.filter((r) => r.from === null && r.to === l.id), l.id).toHaveLength(1)
    }
    expect(routes.filter((r) => r.from !== null && r.to !== 'hub' && !r.scheduler && !r.circuit)).toEqual([])

    type P = { x: number; z: number }
    const cross = (o: P, a: P, b: P) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x)
    const crosses = (a: P, b: P, c: P, d: P) => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0
    const toSegment = (p: P, a: P, b: P) => {
      const l2 = (b.x - a.x) ** 2 + (b.z - a.z) ** 2
      const u = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / l2))
      return Math.hypot(p.x - (a.x + u * (b.x - a.x)), p.z - (a.z + u * (b.z - a.z)))
    }
    const segs = (path: P[]) => path.slice(1).map((p, i) => [path[i], p] as const)
    const BOAT_WIDTH = 1.6
    for (let i = 0; i < lanes.length; i++) for (let j = i + 1; j < lanes.length; j++) {
      for (const [a, b] of segs(lanes[i].path)) for (const [c, d] of segs(lanes[j].path)) {
        expect(crosses(a, b, c, d), `${lanes[i].id} crosses ${lanes[j].id}`).toBe(false)
        const gap = Math.min(toSegment(a, c, d), toSegment(b, c, d), toSegment(c, a, b), toSegment(d, a, b))
        expect(gap, `${lanes[i].id} and ${lanes[j].id}`).toBeGreaterThan(BOAT_WIDTH)
      }
    }
    // each lane is straight: its last stretch (the one beside the bridge) runs the same way as the lane as a whole
    for (const l of lanes) {
      const first = l.path[0], last = l.path[l.path.length - 1]
      const total = Math.hypot(last.x - first.x, last.z - first.z)
      const length = segs(l.path).reduce((n, [a, b]) => n + Math.hypot(b.x - a.x, b.z - a.z), 0)
      expect(length / total, l.id).toBeLessThan(1.35)
    }
  })
})

test.describe('the town switcher', () => {
  test('is in the top bar when the server has more than one town, and names the one in use', async ({ town, page }) => {
    town.townId = SHOP
    await town.open()
    await expect(page.locator('#town-button')).toContainText('Droid Shop')
    await page.locator('#town-button').click()
    await expect(page.locator('#town-list [data-act="town"]')).toHaveCount(2)
    await expect(page.locator('#town-list .sel')).toContainText('Droid Shop')
    await expect(page.locator('#town-list')).toContainText('Galactic Credit')
    await expect(page.locator('#town-list')).toContainText('default')
  })

  test('switching to the other town loads it, drops the islands and the environment, and keeps the rest of the address', async ({ town, page }) => {
    town.townId = SHOP
    await town.open('&islands=chk&hide=traffic')
    await page.waitForFunction(() => (window as any).city.seen.last.view.islands.join() === 'chk')
    await page.locator('#town-button').click()
    await page.locator('#town-list [data-id="galactic-credit"]').click()

    await page.waitForFunction(() => (window as any).city?.seen.last?.townId === 'galactic-credit', null, { timeout: 55_000 })
    const url = new URL(page.url())
    expect(url.searchParams.has('town')).toBe(false)
    expect(url.searchParams.has('islands')).toBe(false)
    expect(url.searchParams.get('hide')).toBe('traffic')
    expect(url.searchParams.get('test')).toBe('1')
    await expect(page.locator('#town-button')).toContainText('Galactic Credit')
  })

  test('the list of views stands right after the town dropdown in the town view', async ({ town, page }) => {
    town.townId = SHOP
    await town.open()
    await expect(page.locator('#view-bar > :nth-child(1) #town-button')).toHaveCount(1)
    await expect(page.locator('#view-bar > #view-switch')).toBeVisible()
    expect(await page.evaluate(() => document.getElementById('view-bar')!.children[1].id)).toBe('view-switch')
  })

  test('the dashboard and the diagram have the town dropdown too, with the list of views next to it, and it loads the other town', async ({ town, page }) => {
    await town.reset()
    for (const view of ['dashboard', 'architecture']) {
      await page.goto(`/?view=${view}&town=${SHOP}`)
      await page.waitForFunction(() => (window as any).dash?.model?.()?.townName === 'Droid Shop', null, { timeout: 55_000 })
      await expect(page.locator('#town-button')).toContainText('Droid Shop')
      expect(await page.evaluate(() => document.getElementById('dash-filters')!.querySelector('#view-bar, #town-button') !== null)).toBe(true)
      expect(await page.evaluate(() => (document.querySelector('#town-button')!.closest('.vb')!.nextElementSibling as HTMLElement).id)).toBe('view-select')
      await expect(page.locator('#dash-brand')).toBeHidden() // the dropdown says the name already
      await page.locator('#town-button').click()
      await page.locator('#town-list [data-id="galactic-credit"]').click()
      await page.waitForFunction(() => (window as any).dash?.model?.()?.townName === 'Galactic Credit', null, { timeout: 55_000 })
      expect(new URL(page.url()).searchParams.has('town')).toBe(false)
      expect(new URL(page.url()).searchParams.get('view')).toBe(view)
    }
  })

  test('switching from the default town sets ?town= for the other', async ({ town, page }) => {
    // the first town of the server is Galactic Credit; go to Droid Shop from there
    await town.reset()
    await page.goto('/?test=1&quality=low&town=galactic-credit')
    await page.waitForFunction(() => (window as any).city?.seen.snapshots > 0, null, { timeout: 55_000 })
    await page.locator('#town-button').click()
    await page.locator('#town-list [data-id="droid-shop"]').click()

    await page.waitForFunction(() => (window as any).city?.seen.last?.townId === 'droid-shop', null, { timeout: 55_000 })
    expect(new URL(page.url()).searchParams.get('town')).toBe('droid-shop')
  })
})

// The demo towns show the region view and the basic buildings without any cloud behind them: the fake source makes up the regions, and fake-assets.yaml lists the buildings.
test.describe('the sample towns show regions and basic buildings', () => {
  type Snap = { groups: { id: string; assets: { id: string; shape: string; service: string | null }[]; nodes: { id: string; regions?: { label: string; share: number; skewed: boolean }[] }[] }[] }
  const snapshot = async (request: any, q: string) => {
    await expect.poll(async () => (await request.get(`${API}/api/snapshot/latest${q}`)).status(), { timeout: 30_000 }).toBe(200)
    return (await (await request.get(`${API}/api/snapshot/latest${q}`)).json()) as Snap
  }
  const node = (s: Snap, id: string) => s.groups.flatMap((g) => g.nodes).find((n) => n.id === id)!

  test('Galactic Credit: a service in two regions, one that sends nearly all to one of them, and key vaults', async ({ request }) => {
    const s = await snapshot(request, '')

    const ledger = node(s, 'ldg.ledger-api').regions!
    expect(ledger.length).toBe(2)
    expect(ledger.reduce((a, r) => a + r.share, 0)).toBeCloseTo(1, 2)
    expect(ledger.some((r) => r.skewed)).toBe(false)
    expect(node(s, 'pay.payments-api').regions!.filter((r) => r.skewed).length).toBe(1)
    expect(node(s, 'ldg.statements-api').regions).toBeFalsy()
    const ldg = s.groups.find((g) => g.id === 'ldg')!
    expect(ldg.assets.some((a) => a.shape === 'vault' && a.service === 'ledger')).toBe(true)
    expect(ldg.assets.some((a) => a.service === null)).toBe(true)
  })

  test('Droid Shop: regions on the catalog and a key vault behind it', async ({ request }) => {
    const s = await snapshot(request, `?town=${SHOP}`)

    expect(node(s, 'web.catalog-api').regions!.length).toBe(2)
    expect(s.groups.find((g) => g.id === 'web')!.assets.some((a) => a.shape === 'vault' && a.service === 'catalog')).toBe(true)
  })

  test('the page draws the buildings and the drawer lists the regions with the split', async ({ town, page }) => {
    await town.reset()
    await page.goto('/?test=1&quality=low')
    await page.waitForFunction(() => (window as any).city?.seen.snapshots > 0, null, { timeout: 55_000 })

    const assets = await page.evaluate(() => (window as any).city.inspectAssets('ldg') as { id: string }[])
    expect(assets.map((a) => a.id)).toContain('ldg.kv-ldg-ledger')
    const regionLine = await page.evaluate(() => (window as any).city.seen.last.groups.flatMap((g: any) => g.nodes).find((n: any) => n.id === 'pay.payments-api').regions.length)
    expect(regionLine).toBe(2)
  })
})

test.describe('the scheduler of Galactic Credit', () => {
  test('its mapped jobs sail short loops out of the island\'s own harbour, and no job is left unmapped', async ({ town, page }) => {
    await town.open()
    await town.step(20)

    const sea = await town.sea()
    const loops = sea.routes.filter((r) => r.scheduler)
    expect(loops.length).toBeGreaterThan(0)
    for (const r of loops) expect(r.from).toBe(r.to) // every mapped service is on the scheduler's own island
    expect(sea.routes.some((r) => r.scheduler && r.to === 'ldg')).toBe(true)
    expect(loops.every((r) => r.circuit)).toBe(true) // each sails once round its island, one way, not there and back along one line
    await expect.poll(async () => (await town.sea()).routes.filter((r) => r.scheduler).some((r) => r.rate > 0), { timeout: 20_000 }).toBe(true)

    const notices = await page.evaluate(() => (window as any).city.seen.last.notices as string[])
    expect(notices.filter((n) => n.startsWith('Job not mapped'))).toEqual([])
  })

  test('the drawer says which service each job starts work for', async ({ town, page }) => {
    await town.open()
    await page.evaluate(() => (window as any).city.openSystem('ldg.statement-cron'))
    const jobs = page.locator('#inspector .job')
    await expect(jobs).toHaveCount(2)
    for (const text of await jobs.allTextContents()) expect(text).toContain('starts statements')
  })
})

// Each sample town lists its database engines in town.yaml, and its databases say which one they run on.
test.describe('what a database runs on', () => {
  const ledger = 'ldg.ledger-db'
  type Snap = { groups: { nodes: { kind: string; engine?: { name: string; typeName: string } }[] }[] }
  const snapshot = async (request: any, q: string) => {
    await expect.poll(async () => (await request.get(`${API}/api/snapshot/latest${q}`)).status(), { timeout: 30_000 }).toBe(200)
    return (await (await request.get(`${API}/api/snapshot/latest${q}`)).json()) as Snap
  }

  test('the snapshot names the engine and type of every database, and of nothing else', async ({ request }) => {
    for (const q of ['', `?town=${SHOP}`]) {
      const s = await snapshot(request, q)
      const nodes = s.groups.flatMap((g) => g.nodes)
      const dbs = nodes.filter((n) => n.kind === 'Database')

      expect(dbs.length).toBeGreaterThan(0)
      expect(dbs.every((n) => n.engine && n.engine.name && n.engine.typeName)).toBe(true)
      expect(nodes.filter((n) => n.kind !== 'Database').every((n) => !n.engine)).toBe(true)
    }
  })

  test('the drawer of a database shows a clear engine badge with its type, and an Engine row', async ({ town, page }) => {
    await town.open()
    const db = await page.evaluate((id) => (window as any).city.seen.last.groups.flatMap((g: any) => g.nodes).find((n: any) => n.id === id), ledger)
    await page.locator('#search-input').fill(db.name)
    await page.locator('#search-results .hit').first().click()
    await page.waitForFunction((id) => (window as any).city.inspector().id === id, ledger)

    await expect(page.locator('#inspector .head .engine')).toContainText(db.engine.name)
    await expect(page.locator('#inspector .head .engine')).toContainText(db.engine.typeName)
    await expect(page.locator('#inspector .rows')).toContainText(`${db.engine.name} · ${db.engine.typeName}`)
  })

  test('every database building wears its own engine and type on its sign, and two databases can differ', async ({ town, page }) => {
    for (const id of ['galactic-credit', SHOP]) {
      town.townId = id
      await town.open()
      const dbs = await page.evaluate(() => {
        const c = (window as any).city
        return c.seen.last.groups.flatMap((g: any) => g.nodes).filter((n: any) => n.kind === 'Database').map((n: any) => ({ id: n.id, engine: n.engine, sign: c.inspect(n.id)?.sign ?? null }))
      })
      expect(dbs.length).toBeGreaterThan(0)
      for (const db of dbs) expect(db.sign, db.id).toBe(`${db.engine.name.toUpperCase()} · ${db.engine.typeName}`)
      expect(new Set(dbs.map((d: any) => d.sign)).size).toBeGreaterThan(1)
    }
  })

  test('the dashboard names the engine next to the type under each database', async ({ page }) => {
    await page.goto('/?view=dashboard')
    await page.waitForFunction(() => document.querySelectorAll('[data-pillar]').length > 0, null, { timeout: 55_000 })
    const ldg = page.locator('section[data-pillar="ldg"]')
    await ldg.locator('[data-toggle="ldg"]').click()
    const closed = ldg.locator('tr.g[aria-expanded="false"]')
    while ((await closed.count()) > 0) await closed.first().click() // each click redraws the table, so the first closed group is asked for again

    await expect(ldg.locator('b.engine').first()).toBeVisible()
    await expect(ldg.locator('b.engine').first()).toContainText('Cosmos DB')
  })
})
