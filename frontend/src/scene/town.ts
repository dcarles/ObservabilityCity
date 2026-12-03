import type { ArenaSource, Block } from '../events/arena'
import * as THREE from 'three'
import { trafficSplit } from '../trafficSplit'
import { Building, type BuildingStatus } from '../buildings/building'
import { box, canvasTexture, cyl, flat, group, roundRect } from '../buildings/mk'
import { kit } from '../assets/kit'
import type { GroupSnapshot, NodeSnapshot, PillarFlowSnapshot, Snapshot } from '../types'
import { palette } from '../themes/active'
import { blockPad, bench, bridge, crates, fountain, junction, lamp, pier, prop, ring, roadBetween, ROAD_W, serviceLane, street, streetX } from './props'
import { buildIslandBody, setIslandRim, GROUND, makeOutline, scatterNature, type Outline, type Rect } from './island'
import { layoutWithHubRoom } from './hubRoom'
import { CURB, DOCK_X, HUB_PLOT, LANE_Z, PAD_D, PAD_W, coastScan, coastScanZ, hubBenches, hubFree, laneStart, padX, placeHubBuildings, placeHubClusters, planIsland, rectsTouch, rowEdge, type HubCluster, type Placed, type Plan } from './plan'
import { hashString } from './random'
import { boatLoad, boatRate, clamp, formatRate } from '../visuals'
import { CarSystem, type Route } from './cars'
import { groupCallWords } from '../routesModel'
import { BoatSystem, type BoatRoute } from './boats'
import { archCount, clearArches, deckAt } from './arches'
import { consumersOf, HarbourStatus, messagingOf, pierLines, type Messaging } from './harbour'
import { connectorsOf, portSummary, type Connectors, type PortSummary } from './links'
import { findLane, harbourCircuit, harbourLoop, OUTER_PAD, padLand, type SeaMap } from './sea'
import { schedulerRate } from './scheduler'
import { coastPoint, laneLength, layoutDifferences, layoutKey, layoutParts, parkProps, wrapText } from './townHelpers'
import { vendorCallersOf, vendorShare } from './vendorRing'

// kept importable from here, where they used to be
export { vendorCallersOf, vendorShare, wrapText }

import { mergeStatic } from './merge'
import { bayTo } from './bay'
import { islandSign } from './sign'
import { flowsOf } from '../dashboard/flows'
import { pillarTraffic } from '../trafficFlow'
import { buildingFraming, islandFraming } from './tallFraming'
import { backBridgeClear, groupVendors, hubGeometry, loopArc, placeVendorsOnRing, ringRoadRadius, wrapAngle, type Disc, type HubGeometry, type VendorSpec } from './layout'
import { Weather, type SkyStatus } from './weather'
import { Airport, type AirportStatus } from './airport'
import { inboundMix } from '../inbound'
import { VendorIsland, VENDOR_COLOR } from './vendors'
import { DependencyOverlay } from './overlay'
import { ServiceSign, summariseService, type ServiceSummary } from './service'
import { AssetBuilding, summariseAsset, type AssetSummary } from './assets'
import type { TenantView } from '../tenants'
import { DEFAULT_LAYERS, buildingShown, type LayerState } from '../layers'
import { edgeLinks, edgeMode, signLines, type EdgeMode } from '../edgeTraffic'
import { Signpost } from './signpost'
import { Gantry } from './gantry'
import { problemsOf, pillarLine, EXECUTIVE_PROMPT, type Problem } from '../executive/problems'
import { eventsByNode } from '../healthEvents'
import { portCountsLine, portSignText } from '../portSign'
import { brokerSea, combinedGateways, type GatewayTotal } from '../hubSystems'
import { isAbsent } from '../signals'
import { regionLine, splitLine, validChoice, withRegion, WORST, type RegionChoice } from '../regions'

const QUAY = 9

/** Where an island's road leaves the hub: the direction it lies in and the point on the hub's coast. */
interface Port {
  angle: number
  coast: THREE.Vector3
}

/** Where an island meets its bridge: the gate house on the island and the hub end of the bridge. */
interface Gate {
  /** False for an island with no bridge: its gate point exists, but nothing is built there and no car crosses it. */
  bridged: boolean
  island: Island
  plan: Plan
  gate: THREE.Vector3
  coast: THREE.Vector3
  angle: number
  /** True for an island with a bridge from its back gate to the ring road: how cars reach it in a town whose islands call each other directly. */
  ringed: boolean
  /** Direction of the island from the hub's centre, where its bridge meets the ring road. */
  ringAngle: number
}

interface Island {
  group: GroupSnapshot
  root: THREE.Group
  outline: Outline
  buildings: Map<string, Building>
  /** Null for an island with no messaging: it has no pier. */
  harbour: HarbourStatus | null
  links: Connectors
  /** Ids of the workers that consume a topic. */
  consumers: Set<string>
  messaging: Messaging
  /** What the pillar sends to the other pillars and receives from them, as the broker reports it; null when nothing measures it. The boats of its hub lanes follow it. */
  flow: PillarFlowSnapshot | null
  /** The island's sign by the gate: its name and, under it, the pillar's traffic. */
  nameSign: THREE.Group
  /** The digital sign over the road at the gate: the pillar's worst problem in plain words, and where to click for the executive summary. */
  gantry: Gantry
  /** What the sign says when hovered: the pillar's traffic in words (empty when nothing is reported). */
  trafficWords: string[]
  weather: Weather
  /** Island-local z of the back gate, where the road to a third party's bridge leaves. Null for an island with no third party to reach. */
  backGateZ: number | null
  /** The sign and hedge of every service pad, by the pad's key. */
  services: Map<string, ServiceSign>
  /** The signpost to hidden islands, for a town whose islands call each other directly. Null where the island has no link to a hidden island. */
  signpost: Signpost | null
  /** The resources that stand as basic buildings, by id. */
  assets: Map<string, AssetBuilding>
  /** Ids of the systems standing on the island. */
  nodeIds: Set<string>
}

/** An island's road to one third party: out of its back gate, over its bridge to the ring road, round the loop and down the vendor's spur. */
interface VendorLink {
  group: number
  vendor: VendorIsland
  /** The building on the vendor's island the calls go to (a vendor island may hold several). */
  to: string
  /** Ids of the systems on that island that call the vendor. */
  callers: string[]
  /** How many islands have a road to this vendor. The vendor's traffic is shared between them. */
  of: number
  /** Direction of the island and of the vendor from the hub, where each one's road meets the ring road. */
  islandAngle: number
  vendorAngle: number
}

/**
 * Builds the town from the first snapshot (the hub in the middle, one island per group on a ring) and then
 * only updates it. Layout is deterministic: the same registry gives the same town every time.
 */
/** An island by name, for the signs seen from the air and the label under the pointer. */
/** An island as a place for a scripted event to play on, and where it stands in the world. */
export interface EventSite {
  source: ArenaSource
  origin: THREE.Vector3
  yaw: number
}

/** The health of an island: the worst beacon of its buildings (a plain loop, it runs every frame). */
function levelOf(buildings: ReadonlyMap<string, Building>): 'green' | 'amber' | 'red' {
  let worst: 'green' | 'amber' | 'red' = 'green'
  for (const b of buildings.values()) {
    const l = b.beaconLevel
    if (l === 'red') return 'red'
    if (l === 'amber') worst = 'amber'
  }
  return worst
}

export interface IslandLabel {
  id: string; name: string; color: string; vendor: boolean; x: number; z: number
  /** The short code a crowded sign shows instead of the name: the pillar's id. A third party has none. */
  code: string | null
  /** Points along the coast, in the world (x, z), and the direction away from the hub (a unit vector in x, z). */
  coast: { x: number; z: number }[]
  outX: number; outZ: number
}

/** Half the length of the piece of ring road in front of a bridge that joins it, in world units: a little more than the bridge's own road is wide. */
const JUNCTION_HALF = 3.6

export class Town {
  readonly root = new THREE.Group()
  readonly cars = new CarSystem()
  readonly boats = new BoatSystem()
  readonly buildings = new Map<string, Building>()
  readonly islands: Island[] = []
  hubOutline!: Outline
  /** Size of the hub for this town. It grows with the number of islands. */
  private hubGeo: HubGeometry = hubGeometry(0)
  private hubDecor = new THREE.Group()
  /** The resource buildings on the hub island (shared monitoring and the like), by id, and the clusters they stand in. */
  private hubAssets = new Map<string, AssetBuilding>()
  private hubClusters: HubCluster[] = []
  /** Where each hub building's street leaves the plaza's ring road, and for a further one where its street meets a road (see placeHubBuildings). */
  private hubExits = new Map<Building, { exit: number; front: THREE.Vector3 | null }>()
  /** Extent used to frame the camera. */
  readonly bounds = new THREE.Box3()
  /** Points along every coast, for working out how far back the camera must stand to show the whole town. */
  readonly extent: THREE.Vector3[] = []
  private snapshotId = ''
  /** The parts of the layout this town was built from, to say what differs when it has to be built again. */
  private layout: Map<string, string> = new Map()
  /** The hub's message broker by name (Service Bus, Kafka, ...), for the port's board. */
  private brokerName: string | null = null
  private brokerCount = 0
  private gateways: GatewayTotal | null = null
  private port: PortSummary = { topics: 0, subscriptions: 0, piers: 0 }
  /** The islands that have a sea lane for boats, and how many car routes cross each one's bridge. */
  private readonly boatLanes = new Set<string>()
  private readonly hubLanePaths: { id: string; path: THREE.Vector3[] }[] = []
  private seaMap: SeaMap = { land: [] }
  private harbourPoints = new Map<string, THREE.Vector3>()
  private internalDocks = new Map<string, { start: THREE.Vector3; end: THREE.Vector3 }>()
  /** The middle of each piece of the ring road, for tests. */
  private ringMiddles: THREE.Vector3[] = []
  private boatRouteEnds: { from: string | null; to: string; scheduler: boolean; circuit: boolean; rate: () => number }[] = []
  private readonly crossings = new Map<string, number>()
  private hubWeather: Weather | null = null
  /** Third parties on their own small islands, by vendor id. */
  readonly vendors = new Map<string, VendorIsland>()
  airport: Airport | null = null
  readonly overlay = new DependencyOverlay()
  /** The road a taxi takes from the airport terminal to the plaza, in world coordinates; null when the airport has no bridge. */
  private airportPath: THREE.Vector3[] | null = null
  /** The angle on the plaza's ring road where that road joins it. */
  private airportJoin = 0
  /** Cars from the ring road through the airport: the ring road's landing, then the side road inside the island. Null where the airport has no back gate. */
  private airportBack: { landing: THREE.Vector3; angle: number; path: THREE.Vector3[] } | null = null
  /** Town systems that services of third parties' islands were seen calling through the gateway, by system id: the ids of the calling buildings. */
  private vendorCallers = new Map<string, string[]>()
  /** The direction of each vendor island from the hub, where its spur meets the ring road, by vendor island id. */
  private readonly vendorAngles = new Map<string, number>()
  /** True for a town whose islands call each other directly: they reach each other, the airport and the third parties over the outer ring road. */
  private direct = false
  /** Radius of the outer ring road; 0 when there is none. */
  private loopR = 0
  /** The direction of the airport from the hub's centre, where its bridge meets the ring road (direct towns). */
  private airportAngle = 0
  /** Systems an outside caller declares a call to: they are reached from outside even when they are not marked external. */
  private outsideReach = new Set<string>()
  /** How many bridges reach each third party. */
  private readonly vendorBridges = new Map<string, number>()
  /** The tenant filter the buildings and cars follow. */
  private tenantView: TenantView | null = null
  /** Which layers are drawn. */
  private layers: LayerState = DEFAULT_LAYERS
  /** How traffic to and from islands the filter hides is shown, and which systems have such traffic. */
  private edge: { mode: EdgeMode; out: Set<string>; in: Set<string> } = { mode: 'plaza', out: new Set(), in: new Set() }

  constructor() {
    this.root.add(this.cars.object, this.boats.object, this.overlay.object)
  }

  /** True once the layout matches this snapshot's groups and nodes. */
  matches(s: Snapshot): boolean {
    return this.snapshotId === layoutKey(s)
  }

  /** Why this snapshot does not match the town: the parts of the layout that differ, for the console. */
  differences(s: Snapshot): string[] {
    return this.layout.size === 0 ? ['no town built yet'] : layoutDifferences(this.layout, layoutParts(s))
  }

  /** Forget the layout, so the next snapshot builds the town again. Used after a build that failed half way. */
  invalidate(): void {
    this.snapshotId = ''
    this.layout = new Map()
  }

  private labelCache: IslandLabel[] | null = null

  build(s: Snapshot): void {
    this.snapshotId = ''
    this.hitCache = {}
    this.labelCache = null
    const hub = s.groups.find((g) => g.isHub)
    const pillars = s.groups.filter((g) => !g.isHub)
    const routes: Route[] = []
    const boatRoutes: BoatRoute[] = []

    // Islands stand round the hub in registry order, `ringCapacity` to a ring and the rest in a staggered second ring, with the airport
    // in the second ring's northernmost place. The hub grows with their number, so every spoke road has room where it leaves the plaza.
    this.direct = s.topology !== 'hub-and-spoke'
    const direct = this.direct
    // services of a third party's island that call town systems come in by the airport, so it gets a back gate to the ring road and a side road to it
    this.vendorCallers = vendorCallersOf(s)
    const airport = new Airport(!direct && this.vendorCallers.size > 0)
    const plans = pillars.map((g) => planIsland(g))
    // a town whose broker reports what each pillar sends and receives sails its boats between each island and the hub, one lane out and one lane in beside the bridge
    const hubLanes = pillars.some((g) => g.flow != null)
    // the hub grows until the further buildings of a kind (a second broker, a second gateway) and the clusters of resource buildings it holds have a place of their own
    const layout = layoutWithHubRoom(plans.map((p) => ({ rx: p.rx, rz: p.rz })), s.ringCapacity, { rx: airport.rx, rz: airport.rz }, hub?.assets ?? [], (hub?.nodes ?? []).map((n) => n.kind), hubLanes)
    this.hubGeo = layout.hub
    const airportPlace = layout.airport!
    // pillars first, then the airport: one entry for everything that has a spoke to the hub
    const places = [...layout.islands, airportPlace]
    const angles = places.map((i) => i.angle)
    const ports = places.map((i) => i.portAngle)
    const dirOf = (a: number) => new THREE.Vector3(Math.sin(a), 0, -Math.cos(a))

    // ── Third parties are planned first: the islands need to know which of them get a back gate ──
    this.vendors.clear()
    this.vendorBridges.clear()
    this.boatLanes.clear()
    this.hubLanePaths.length = 0
    clearArches()
    this.ringMiddles = []
    this.crossings.clear()
    const connectors = pillars.map((g) => connectorsOf(g))
    this.port = portSummary(s.groups)
    const links = edgeLinks(s)
    this.edge = { mode: edgeMode(s), out: new Set(links.filter((l) => !l.incoming).map((l) => l.nodeId)), in: new Set(links.filter((l) => l.incoming).map((l) => l.nodeId)) }
    this.airport = null
    this.airportPath = null
    this.airportBack = null
    this.vendorAngles.clear()
    const centres = places.map((l) => dirOf(l.angle).multiplyScalar(l.radius))
    const discs: Disc[] = pillars.map((g, i) => ({ id: g.id, x: centres[i].x, z: centres[i].z, r: Math.max(plans[i].rx, plans[i].rz) * 0.95 + 3 }))
    const airportDisc: Disc = { id: 'airport', x: centres[pillars.length].x, z: centres[pillars.length].z, r: Math.max(airport.rx, airport.rz) * 0.95 + 3 }
    const groupOfNode = new Map(s.groups.flatMap((g) => g.nodes.map((n) => [n.id, g.id] as const)))
    // a vendor with several services is one island: its buildings share the island id the snapshot gives them
    const vendorGroups = groupVendors(s.vendors)
    const vendorIslands = vendorGroups.map((g) => new VendorIsland(g.id, g.name, g.members.map((m) => m.node)))
    const order = pillars.map((g) => g.id)
    const callerIslands = (calledBy: string[]) => [...new Set(calledBy.map((id) => groupOfNode.get(id)).filter((g): g is string => !!g && g !== 'hub' && order.includes(g)))]
    // a direct town always has the ring road: it is how islands, the airport and the third parties reach each other
    const loopR = direct || vendorIslands.length > 0 ? ringRoadRadius([...discs, airportDisc]) : 0
    this.loopR = loopR
    const specs: VendorSpec[] = vendorGroups.map((g, i) => ({
      id: g.id,
      callerAngles: callerIslands(g.calledBy).map((g) => angles[order.indexOf(g)]),
      front: vendorIslands[i].gateZ,
    }))
    const spots = placeVendorsOnRing(loopR, specs)
    // an island that calls a third party gets a back gate and a bridge to the ring road, unless a neighbour stands in the way
    const bridgedIslands = new Set<string>()
    for (const v of vendorGroups) {
      for (const g of callerIslands(v.calledBy)) {
        const i = order.indexOf(g)
        if (bridgedIslands.has(g)) continue
        const back = coastScan(makeOutline(hashString(g), plans[i].rx, plans[i].rz, 0.06), '-z') - 0.7
        if (backBridgeClear(discs[i], back, [...discs, airportDisc], loopR)) bridgedIslands.add(g)
      }
    }
    // in a direct town every island with a call to or from another island, an API or an outside caller has one too
    if (direct) {
      pillars.forEach((g, i) => {
        if (!connectors[i].ring || bridgedIslands.has(g.id)) return
        const back = coastScan(makeOutline(hashString(g.id), plans[i].rx, plans[i].rz, 0.06), '-z') - 0.7
        if (backBridgeClear(discs[i], back, [...discs, airportDisc], loopR)) bridgedIslands.add(g.id)
      })
    }

    // ── Hub ────────────────────────────────────────────────────────────────
    const hubRoot = new THREE.Group()
    this.hubOutline = makeOutline(hashString('hub'), this.hubGeo.rx, this.hubGeo.rz, 0.05)
    hubRoot.add(buildIslandBody(this.hubOutline))
    this.hubWeather = new Weather('hub', this.hubGeo.rx, this.hubGeo.rz, new THREE.Vector3(0, 0, 2))
    hubRoot.add(this.hubWeather.object)
    const hubCoasts = ports.map((a) => coastPoint(this.hubOutline, dirOf(a), 0.9))
    // a spoke road from the plaza only for an island that has a bridge (and for the airport, which always has one)
    // (a direct town's airport is on the ring road, not on a spoke)
    const hubPorts = ports.map((a, i) => ({ angle: a, coast: hubCoasts[i] })).filter((_p, i) => (i === pillars.length && !direct) || (i < pillars.length && connectors[i].bridge))
    const hubBuildings = this.buildHub(hubRoot, hub, hubPorts, ports)
    this.root.add(hubRoot)
    this.expandBounds(this.hubOutline, new THREE.Vector3(), 0)
    // the port's board names the broker only when there is one: with several, each broker building has its own name sign and the board keeps the neutral words
    const brokers = hubBuildings.filter((b) => b.kind === 'Broker')
    this.brokerName = brokers.length === 1 ? brokers[0].node?.name ?? null : null
    this.brokerCount = brokers.length

    // ── Islands ──────────────────────────────────────────────────────────────
    const bridgeDecor = new THREE.Group()
    this.root.add(bridgeDecor)
    const gates: Gate[] = []
    pillars.forEach((g, index) => {
      const plan = plans[index]
      const center = centres[index].clone()
      const island = this.buildIsland(g, plan, center, bridgedIslands.has(g.id), connectors[index], this.edge.mode === 'signpost' && links.some((l) => g.nodes.some((n) => n.id === l.nodeId)))
      this.islands.push(island)
      this.root.add(island.root)
      this.expandBounds(island.outline, center, island.root.rotation.y, 12)

      const gate = island.root.localToWorld(new THREE.Vector3(0, GROUND, coastScan(island.outline, 'z') - 0.7))
      if (connectors[index].bridge) {
        bridgeDecor.add(bridge({ from: hubCoasts[index].clone().setY(0), to: gate.clone().setY(0) }))
      }
      gates.push({ bridged: connectors[index].bridge, island, plan, gate, coast: hubCoasts[index].clone().setY(GROUND), angle: ports[index], ringed: bridgedIslands.has(g.id), ringAngle: angles[index] })
    })

    // ── The ring road outside every island, a bridge to it from each calling island's back gate, and the third parties on spurs beyond it ──
    this.root.updateMatrixWorld(true)
    const vendorLinks: VendorLink[] = []
    const backGate = (id: string) => {
      const isl = this.islands[order.indexOf(id)]
      return isl.root.localToWorld(new THREE.Vector3(0, GROUND, isl.backGateZ!))
    }
    const loopPoint = (a: number) => dirOf(a).multiplyScalar(loopR)
    const landed = new Set<string>() // islands whose bridge to the ring road is already built
    const junctions: { angle: number; far: THREE.Vector3 }[] = [] // where a bridge joins the ring road: its angle, and the bridge's far end
    spots.forEach((spot, i) => {
      const vi = vendorIslands[i]
      const group = vendorGroups[i]
      this.vendorAngles.set(group.id, spot.angle)
      vi.root.position.set(spot.x, 0, spot.z)
      vi.root.rotation.y = Math.atan2(spot.loopX - spot.x, spot.loopZ - spot.z) // local +z faces the ring road
      this.root.add(vi.root)
      vi.root.updateMatrixWorld(true)
      this.expandBounds(vi.outline, vi.root.position, vi.root.rotation.y, 12)
      for (const [id, building] of vi.buildings) {
        this.vendors.set(id, vi)
        this.buildings.set(id, building)
      }
      const gate = vi.gate()
      bridgeDecor.add(bridge({ from: new THREE.Vector3(spot.loopX, 0, spot.loopZ), to: gate.clone().setY(0), ringEnd: 'from', flat: true }))
      junctions.push({ angle: spot.angle, far: gate.clone().setY(0) })
      const landIsland = (id: string) => {
        const index = order.indexOf(id)
        if (landed.has(id)) return
        landed.add(id)
        const back = backGate(id)
        const land = loopPoint(angles[index])
        bridgeDecor.add(bridge({ from: back.clone().setY(0), to: land.clone().setY(0), ringEnd: 'to' }))
        junctions.push({ angle: angles[index], far: back.clone().setY(0) })
      }
      for (const vendor of group.members) {
        const links = callerIslands(vendor.calledBy).filter((g) => bridgedIslands.has(g))
        this.vendorBridges.set(vendor.node.id, links.length)
        for (const id of links) {
          const index = order.indexOf(id)
          landIsland(id)
          vendorLinks.push({ group: index, vendor: vi, to: vendor.node.id, callers: vendor.calledBy.filter((c) => groupOfNode.get(c) === id), of: links.length, islandAngle: angles[index], vendorAngle: spot.angle })
        }
      }
    })
    if (direct) {
      // islands that reach each other over the ring road have their bridge even when no third party is called
      gates.forEach((g) => {
        if (!g.ringed || landed.has(g.island.group.id)) return
        landed.add(g.island.group.id)
        const back = backGate(g.island.group.id)
        const land = loopPoint(g.ringAngle)
        bridgeDecor.add(bridge({ from: back.clone().setY(0), to: land.clone().setY(0), ringEnd: 'to' }))
        junctions.push({ angle: g.ringAngle, far: back.clone().setY(0) })
      })
    }
    // ── The airport: an island in the second ring, due north, with a spoke to the hub like any other ──
    this.airport = airport
    const airportCentre = centres[pillars.length]
    airport.root.position.copy(airportCentre)
    // local +z is the gate: toward the hub, or in a direct town away from it, toward the ring road
    airport.root.rotation.y = direct ? Math.atan2(airportCentre.x, airportCentre.z) : Math.atan2(-airportCentre.x, -airportCentre.z)
    this.root.add(airport.root)
    airport.root.updateMatrixWorld(true)
    this.expandBounds(airport.outline, airport.root.position, airport.root.rotation.y, 12)
    {
      const gate = airport.gate()
      // a hub-and-spoke town's airport has a spoke to the hub; a direct town's, like a third party, a bridge to the ring road
      const coast = (direct ? loopPoint(angles[pillars.length]) : hubCoasts[pillars.length]).clone().setY(0)
      bridgeDecor.add(bridge({ from: coast, to: gate.clone().setY(0), ringEnd: direct ? 'from' : undefined }))
      if (direct) junctions.push({ angle: angles[pillars.length], far: gate.clone().setY(0) })
      this.airportPath = [airport.doorWorld(), gate.setY(GROUND), coast.clone().setY(GROUND)]
      this.airportJoin = ports[pillars.length]
      this.airportAngle = angles[pillars.length]
      const back = airport.backGate()
      if (back && loopR > 0) {
        const land = loopPoint(angles[pillars.length])
        bridgeDecor.add(bridge({ from: back.clone().setY(0), to: land.clone().setY(0), ringEnd: 'to' }))
        junctions.push({ angle: angles[pillars.length], far: back.clone().setY(0) })
        this.airportBack = { landing: land.clone().setY(GROUND), angle: angles[pillars.length], path: [back.clone().setY(GROUND), ...airport.backPath().slice(1)] }
      }
    }

    if (loopR > 0) {
      // the ring road is one causeway all the way round, built in short pieces, level: it is a road, not a bridge over a sea lane. Where a bridge joins it a short piece of
      // its own has no fence on the side the bridge comes from, so the bridge's road runs straight into this one.
      const TAU = Math.PI * 2
      const turn = (a: number) => ((a % TAU) + TAU) % TAU
      const half = JUNCTION_HALF / loopR
      const windows = new Map<number, { start: number; far: THREE.Vector3[] }>()
      for (const j of junctions) {
        const key = Math.round(turn(j.angle) * 1e4)
        const w = windows.get(key) ?? { start: turn(j.angle - half), far: [] }
        w.far.push(j.far)
        windows.set(key, w)
      }
      const uniform = Math.max(24, Math.ceil((TAU * loopR) / 36))
      const apart = (x: number, y: number) => Math.min(turn(x - y), turn(y - x))
      const inside = (a: number) => [...windows.values()].some((w) => apart(a, w.start + half) < half + 3 / loopR) // a break close to a junction piece would leave a sliver
      const breaks: number[] = []
      for (let k = 0; k < uniform; k++) if (!inside((k / uniform) * TAU)) breaks.push((k / uniform) * TAU)
      for (const w of windows.values()) breaks.push(w.start, turn(w.start + 2 * half))
      breaks.sort((x, y) => x - y)
      for (let k = 0; k < breaks.length; k++) {
        const a0 = breaks[k], a1 = k + 1 < breaks.length ? breaks[k + 1] : breaks[0] + TAU
        const open = [...windows.values()].find((w) => Math.abs(turn(a0 - w.start)) < 1e-6)
        bridgeDecor.add(bridge({ from: loopPoint(a0).setY(0), to: loopPoint(a1).setY(0), ends: false, flat: true, openToward: open?.far }))
        this.ringMiddles.push(loopPoint((a0 + a1) / 2).setY(0))
      }
      for (let k = 0; k < 72; k++) {
        const p = dirOf((k / 72) * Math.PI * 2).multiplyScalar(loopR + 14)
        this.bounds.expandByPoint(p)
        this.extent.push(p)
      }
    }


    // ── Sea lanes: every bridge is an arch, so boats sail island to island by the shortest open water and pass under the bridges ──
    this.root.updateMatrixWorld(true)
    const land = [this.hubOutline.points.map((p) => new THREE.Vector2(p.x, p.y))]
    for (const isl of this.islands) land.push(isl.outline.points.map((p) => {
      const w = isl.root.localToWorld(new THREE.Vector3(p.x, 0, p.y))
      return new THREE.Vector2(w.x, w.z)
    }))
    for (const vi of new Set(this.vendors.values())) land.push(vi.outline.points.map((p) => {
      const w = vi.root.localToWorld(new THREE.Vector3(p.x, 0, p.y))
      return new THREE.Vector2(w.x, w.z)
    }))
    land.push(airport.outline.points.map((p) => {
      const w = airport.root.localToWorld(new THREE.Vector3(p.x, 0, p.y))
      return new THREE.Vector2(w.x, w.z)
    }))
    const sea: SeaMap = { land }
    // lanes between islands keep OUTER_PAD further from every island's coast than the circuit round it runs, so a boat leaving a pier never crosses it
    const outer = padLand(sea, this.islands.map((_i, k) => k + 1), OUTER_PAD)
    const lane = (from: THREE.Vector3, to: THREE.Vector3) => findLane(outer, from, to) ?? findLane(sea, from, to)
    const quays = new Map<number, THREE.Vector3>()
    const quayAt = (a: number) => {
      const key = Math.round(wrapAngle(a) * 100)
      let q = quays.get(key)
      if (!q) {
        q = this.hubQuay(a)
        quays.set(key, q)
      }
      return q
    }
    const harbours = pillars.map((_g, index) => (connectors[index].pier ? this.harbourWater(this.islands[index]) : null))
    // the pier's middle line in the world, from its root to its tip: the circuit round the island runs from one side of it to the other and never across it
    const piers = pillars.map((_g, index) => (harbours[index] ? this.pierLine(this.islands[index]) : null))
    const lanes = new Map<string, THREE.Vector3[] | null>()
    const laneBetween = (a: number, b: number): THREE.Vector3[] | null => {
      const key = `${a}>${b}`
      if (!lanes.has(key)) lanes.set(key, a === b ? (harbourCircuit(sea, piers[a]!, this.islands[a].root.position) ?? harbourLoop(sea, harbours[a]!, this.islands[a].root.position)) : lane(harbours[a]!, harbours[b]!))
      return lanes.get(key)!
    }
    // from the hub's own port, for a topic the hub owns (the old egress route): the quay in the gap beside the island's bridge
    const hubLane = (index: number): THREE.Vector3[] | null => {
      const n = pillars.length
      const here = ports[index]
      const sides = n > 1 ? [wrapAngle(ports[(index + 1) % n] - here) / 2, wrapAngle(ports[(index + n - 1) % n] - here) / 2] : [Math.PI / 2]
      let best: THREE.Vector3[] | null = null
      let bestAngle = 0
      for (const half of sides) {
        const a = here + half
        const dir = dirOf(a)
        const tip = coastPoint(this.hubOutline, dir, 1.6 - (QUAY + 3)).setY(0)
        const lane = findLane(outer, tip, harbours[index]!) ?? findLane(sea, tip, harbours[index]!)
        if (lane && (!best || laneLength(lane) < laneLength(best))) { best = lane; bestAngle = a }
      }
      if (best) quayAt(bestAngle)
      return best
    }
    const indexOfIsland = new Map(pillars.map((g, i) => [g.id, i]))
    // hub lanes: each island with a measured flow has one lane to the hub beside its bridge, straight and parallel to it, boats going out on one side and coming in on the other.
    // They carry what the broker says the pillar sends and receives, so they replace the lanes between islands, whose sender was only a guess from queue names.
    if (hubLanes) {
      // one lane and one dock per island whatever the number of brokers: what it carries is the island's own flow. The boats' running and speed follow all the brokers (brokerSea)
      const sea = () => brokerSea(hubBuildings.filter((b) => b.kind === 'Broker').map((b) => b.node))
      const up = new THREE.Vector3(0, 1, 0)
      pillars.forEach((g, index) => {
        if (!harbours[index] || !connectors[index].bridge || g.flow == null) return
        const island = this.islands[index]
        const toIsland = gates[index].gate.clone().sub(gates[index].coast).setY(0).normalize()
        const beside = new THREE.Vector3(1, 0, 0).applyAxisAngle(up, island.root.rotation.y).multiplyScalar(DOCK_X) // the island's dock is this far to the side of its bridge, and so is the hub's
        const hubTip = this.hubDock(gates[index].coast.clone().setY(0).add(beside), toIsland)
        const pathOut = [harbours[index]!.clone(), hubTip]
        const rate = (pick: (f: PillarFlowSnapshot) => number | null | undefined) => () => (sea().running && island.flow ? boatRate(pick(island.flow) ?? 0, 1) : 0)
        const load = (pick: (f: PillarFlowSnapshot) => number | null | undefined) => () => (island.flow ? boatLoad(pick(island.flow) ?? 0) : 0)
        const speed = () => sea().speed
        boatRoutes.push({ path: pathOut, from: g.id, to: 'hub', oneWay: true, rate: rate((f) => f.sentPerSecond), load: load((f) => f.sentPerSecond), speed })
        boatRoutes.push({ path: [...pathOut].reverse(), from: null, to: g.id, oneWay: true, rate: rate((f) => f.receivedPerSecond), load: load((f) => f.receivedPerSecond), speed })
        this.boatLanes.add(g.id)
        this.hubLanePaths.push({ id: g.id, path: pathOut })
      })
    }
    pillars.forEach((g, to) => {
      if (hubLanes) return
      if (!harbours[to]) return // boats sail only to a pier
      const subs = (g.messaging?.subscriptions ?? [])
      if (subs.length === 0) return
      const share = new Map<number, number>() // publisher island (-1 for the hub) to its share of this island's subscriptions
      for (const sub of subs) {
        const from = indexOfIsland.get(sub.publisher) ?? -1
        share.set(from, (share.get(from) ?? 0) + 1 / subs.length)
      }
      for (const [from, weight] of share) {
        const path = from === -1 ? hubLane(to) : harbours[from] ? laneBetween(from, to) : null
        if (!path) continue
        boatRoutes.push(this.boatRoute(this.islands[to], path, hubBuildings, weight, from === -1 ? null : pillars[from].id))
        this.boatLanes.add(g.id)
        if (from !== -1) this.boatLanes.add(pillars[from].id)
      }
    })

    // the scheduled jobs the pillar's file maps to services: their boats sail a short loop out of the island's own harbour and back (every mapped service is on this island)
    pillars.forEach((g, index) => {
      const schedules = g.messaging?.schedules ?? []
      if (!harbours[index] || !schedules.some((x) => x.services.length > 0)) return
      const loop = laneBetween(index, index)
      if (!loop) return
      const island = this.islands[index]
      // the boats follow all the brokers, as on the hub lanes
      const sea = () => brokerSea(hubBuildings.filter((b) => b.kind === 'Broker').map((b) => b.node))
      boatRoutes.push({
        path: loop,
        from: g.id,
        to: g.id,
        scheduler: true,
        circuit: loop.length > 2,
        rate: () => (sea().running ? schedulerRate(schedules, (id) => island.buildings.get(id)?.node) : 0),
        speed: () => sea().speed,
      })
      this.boatLanes.add(g.id)
    })

    // a town with hub lanes: what the pillar's own services send each other ("Sends inside" on the pier) sails as boats in a loop out of the island's own harbour and back,
    // beside the scheduled jobs' boats. Without this the hub lanes leave the inside traffic with no boats at all.
    if (hubLanes) {
      pillars.forEach((g, index) => {
        if (!harbours[index] || !this.hubLanePaths.some((x) => x.id === g.id)) return // an island without a hub lane keeps the loop below, driven by the queues its workers read
        const loop = laneBetween(index, index)
        if (!loop) return
        const island = this.islands[index]
        const sea = () => brokerSea(hubBuildings.filter((b) => b.kind === 'Broker').map((b) => b.node))
        const inside = () => island.messaging.pillar?.internal ?? 0
        boatRoutes.push({
          path: loop,
          from: g.id,
          to: g.id,
          circuit: loop.length > 2,
          rate: () => (sea().running ? boatRate(inside(), 1) : 0),
          load: () => boatLoad(inside()),
          speed: () => sea().speed,
        })
        this.boatLanes.add(g.id)
      })
    }

    // an island with a pier always has a lane, so the water by its harbour is proven open even while nothing sails (a loop out and back)
    pillars.forEach((g, index) => {
      if (!harbours[index] || this.boatLanes.has(g.id)) return
      const loop = laneBetween(index, index)
      if (!loop) return
      boatRoutes.push(this.boatRoute(this.islands[index], loop, hubBuildings, 1, g.id))
      this.boatLanes.add(g.id)
    })
    this.seaMap = sea
    this.internalDocks = new Map(pillars.flatMap((g, i) => { const c = harbours[i] ? laneBetween(i, i) : null; return c ? [[g.id, { start: c[0], end: c[c.length - 1] }] as [string, { start: THREE.Vector3; end: THREE.Vector3 }]] : [] }))
    this.harbourPoints = new Map(pillars.flatMap((g, i) => (harbours[i] ? [[g.id, harbours[i]!] as [string, THREE.Vector3]] : [])))
    this.boatRouteEnds = boatRoutes.map((r) => ({ from: r.from, to: r.to, scheduler: r.scheduler === true, circuit: r.circuit === true, rate: r.rate }))

    mergeStatic(bridgeDecor)
    mergeStatic(this.hubDecor)
    // Cars always start at a building's front and cross the bridges to get where they are going.
    this.root.updateMatrixWorld(true)
    // islands do not go through a gateway in a direct town, whatever the hub has. With several gateways the first is where the cars through "the gateway" stop and
    // start (each gateway still has its own cars from the islands, see hubRoutes); how many go is worked out from every gateway's requests (see edgeRoutes)
    const gateway = direct ? undefined : hubBuildings.find((b) => b.kind === 'Gateway')
    this.outsideReach = new Set(s.externalCallers.flatMap((c) => c.calls))
    gates.forEach((_g, index) => routes.push(...this.islandRoutes(index, gates, gateway)))
    for (const link of vendorLinks) routes.push(...this.vendorRoutes(link, gates, loopR))
    routes.push(...this.hubRoutes(hubBuildings, gates.filter((g) => g.bridged)))
    routes.push(...this.edgeRoutes(s, gates, gateway))
    this.cars.setRoutes(routes)
    this.boats.setRoutes(boatRoutes)
    const anchors = new Map<string, { at: THREE.Vector3; color: string }>([['hub', { at: new THREE.Vector3(0, 0, 0), color: hub?.color ?? palette.flagFallback }]])
    this.islands.forEach((isl) => anchors.set(isl.group.id, { at: isl.root.position.clone(), color: isl.group.color }))
    for (const [id, vi] of this.vendors) anchors.set(id, { at: vi.root.position.clone(), color: VENDOR_COLOR })
    this.overlay.setAnchors(anchors)
    this.snapshotId = layoutKey(s)
    this.layout = layoutParts(s)
    if (this.tenantView) this.setTenantView(this.tenantView)
    this.setLayers(this.layers)
  }

  /** The words on the broker port: what the broker building's own sign says (its model is built knowing the broker's name). */
  private brokerSign(): string {
    // with several brokers no one of them is the port's name: the neutral words of a nameless broker
    if (this.brokerCount > 1) return portSignText(null)
    const broker = [...this.buildings.values()].find((b) => b.kind === 'Broker')
    return broker?.model.signText ?? portSignText(this.brokerName)
  }

  /** The broker's counts, as the last line of its billboard: nothing when nothing is configured or the Messaging layer is off. */
  private applyPortLine(): void {
    // the counts are the town's, not one broker's (a topic does not say which broker holds it): they stand on the first broker, the hub's port, and with several brokers say they are the town's
    const broker = [...this.buildings.values()].find((b) => b.kind === 'Broker')
    broker?.setExtra(this.layers.messaging ? portCountsLine(this.port, this.brokerCount > 1) : null)
  }

  /** Which region each service in several is shown as (see regions.ts); a service not listed shows its worst region. */
  private readonly regionChoices = new Map<string, RegionChoice>()
  private lastApplied: Snapshot | null = null

  regionChoice(id: string): RegionChoice {
    return this.regionChoices.get(id) ?? WORST
  }

  /** Look at one region of a service (or the worst) instead of the default; the building follows at once, with no new data. */
  setRegion(id: string, choice: RegionChoice): void {
    if (choice === WORST) this.regionChoices.delete(id)
    else this.regionChoices.set(id, choice)
    if (this.lastApplied) this.apply(this.lastApplied)
  }

  /** Feed a snapshot into the existing buildings. */
  apply(s: Snapshot): void {
    this.lastApplied = s
    // One building that cannot take its numbers must not stop the others from taking theirs.
    for (const g of s.groups) for (const n of g.nodes) this.guard(`apply ${n.id}`, () => {
      const choice = validChoice(n, this.regionChoice(n.id))
      this.buildings.get(n.id)?.setNode(withRegion(n, choice), regionLine(n, choice), splitLine(n))
    })
    // the sign over each island's road: the pillar's worst problem in plain words, from the same list and order as the executive summary
    const worst = new Map<string, Problem[]>()
    this.guard('signs over the roads', () => { for (const p of problemsOf(s)) if (p.groupId) worst.set(p.groupId, [...(worst.get(p.groupId) ?? []), p]) })
    for (const isl of this.islands) this.guard(`road sign ${isl.group.id}`, () => {
      const line = pillarLine(worst.get(isl.group.id) ?? [])
      isl.gantry.set(isl.group.displayName, line.text, EXECUTIVE_PROMPT, line.level)
      // a big island is framed from further away: its sign grows with that distance so it reads at the zoom a click on the island gives
      const focus = this.islandFocusOf(isl.group.id)
      if (focus) isl.gantry.fit(focus.distance)
    })
    const pillarFlows = new Map(flowsOf(s).map((f) => [f.id, f]))
    const traffic = pillarTraffic(s)
    for (const isl of this.islands) {
      const g = s.groups.find((x) => x.id === isl.group.id)
      if (g) this.guard(`messaging ${g.id}`, () => {
        const f = pillarFlows.get(g.id)
        isl.messaging = { ...messagingOf([...g.nodes], g.messaging), pillar: f ? { sent: f.sent, internal: f.internal, received: f.received, windowSeconds: f.windowSeconds } : null }
        isl.flow = g.flow ?? null
        const tr = traffic.get(g.id)
        isl.trafficWords = [...(tr && tr.in + tr.out + tr.internal > 0 ? [`Requests in ${formatRate(tr.in)} rps`, `Requests out ${formatRate(tr.out)} rps`, `Requests inside ${formatRate(tr.internal)} rps`] : []), ...groupCallWords(g.nodes)]
        isl.nameSign.userData.setLine(tr && tr.in + tr.out + tr.internal > 0 ? `in ${formatRate(tr.in)} · out ${formatRate(tr.out)} rps` : '')
      })
    }
    for (const isl of this.islands) {
      const g = s.groups.find((x) => x.id === isl.group.id)
      if (!g) continue
      const nodes = new Map(g.nodes.map((n) => [n.id, n]))
      for (const [key, sign] of isl.services) this.guard(`service ${key}`, () => { const sv = summariseService(sign.pad, g.id, g.displayName, nodes); sign.set(sv.state, sv.monitored) })
    }
    this.guard('cloud health', () => {
      const worst = eventsByNode(s.healthEvents)
      for (const [id, b] of this.buildings) b.setHealthEvent(worst.get(id) ?? null)
    })
    this.guard('tenants', () => this.cars.setTenants(s.tenants ?? []))
    if (this.edge.mode === 'signpost') {
      const links = edgeLinks(s)
      for (const isl of this.islands) if (isl.signpost) this.guard(`signpost ${isl.group.id}`, () => isl.signpost!.set(signLines(links, isl.nodeIds)))
    }
    for (const v of s.vendors) this.guard(`apply ${v.node.id}`, () => this.buildings.get(v.node.id)?.setNode(v.node))
    // a third party's sign: what the town sends it, summed over the services on its island. A third party has no source of its own (its requests are listed as absent), so its rate is the calls the town is seen making to it, which come with `inbound`; nothing where neither measures it
    for (const vi of new Set(this.vendors.values())) this.guard(`vendor sign ${vi.id}`, () => {
      const nodes = s.vendors.filter((v) => (v.islandId ?? v.node.id) === vi.id).map((v) => v.node).filter((n) => n.inbound != null || !isAbsent(n, 'requests'))
      const rps = nodes.reduce((a, n) => a + n.requestsPerSecond, 0)
      this.vendorTraffic.set(vi.id, nodes.length > 0 && rps > 0 ? [`Requests in ${formatRate(rps)} rps`] : [])
      vi.nameSign.userData.setLine(nodes.length > 0 && rps > 0 ? `in ${formatRate(rps)} rps` : '')
    })
    this.gateways = combinedGateways(s.groups.find((g) => g.isHub)?.nodes ?? [])
    this.guard('airport', () => this.airport?.setCallers(s.externalCallers, s.outsideRequestsPerSecond ?? null, trafficSplit(s, s.totals.requestsPerSecond)?.internal ?? null))
    this.guard('overlay', () => this.overlay.set(s.dependencies))
    // weather: each island's own open incidents, and nothing anywhere else
    for (const g of s.groups) {
      const sky = g.isHub ? this.hubWeather : this.islands.find((i) => i.group.id === g.id)?.weather
      if (sky) this.guard(`weather ${g.id}`, () => sky.set(g.incidents))
    }
  }

  /** <paramref name="trafficDt"/> is the time the cars and boats move by: 0 while the history is paused, so they stand still where they are. */
  update(dt: number, time: number, camera: THREE.Camera, trafficDt = dt): void {
    // Run every frame: plain try/catch per item, so that no closure or label string is made for each one (a guard() call per building would make hundreds of short-lived objects a frame).
    for (const [id, b] of this.buildings) {
      try { b.update(dt, time, camera) } catch (e) { this.report(`update ${id}`, e) }
    }
    const day = document.documentElement.dataset.lighting === 'day'
    for (const isl of this.islands) setIslandRim(isl.root, levelOf(isl.buildings), day)
    for (const vi of new Set(this.vendors.values())) setIslandRim(vi.root, levelOf(vi.buildings), day)
    for (const isl of this.islands) {
      try { isl.harbour?.update(isl.messaging, time, camera) } catch (e) { this.report(`harbour ${isl.group.id}`, e) }
    }
    for (const isl of this.islands) {
      try { isl.weather.update(dt, time, camera) } catch (e) { this.report(`weather ${isl.group.id}`, e) }
    }
    try { this.hubWeather?.update(dt, time, camera) } catch (e) { this.report('weather hub', e) }
    try { this.airport?.update(trafficDt, time, camera) } catch (e) { this.report('airport', e) }
    try { this.overlay.update(dt) } catch (e) { this.report('overlay', e) }
    try { this.cars.update(trafficDt) } catch (e) { this.report('cars', e) }
    try { this.boats.update(trafficDt) } catch (e) { this.report('boats', e) }
  }

  private readonly reported = new Set<string>()

  /** Runs one piece of work. If it throws, the error is logged once and the rest of the town carries on. */
  private guard(what: string, work: () => void): void {
    try {
      work()
    } catch (e) {
      this.report(what, e)
    }
  }

  /** Logs a failed piece of work, once for each kind. */
  private report(what: string, e: unknown): void {
    if (this.reported.has(what)) return
    this.reported.add(what)
    console.error(`Could not ${what}:`, e)
  }

  /** What one building shows right now, as plain values. For tests. */
  inspect(id: string): (BuildingStatus & { bubble: { visible: boolean; honk: boolean; waiting: number } | null }) | null {
    const b = this.buildings.get(id)
    const st = b?.status()
    return b && st ? { ...st, bubble: this.cars.bubbleOf(b) } : null
  }

  /**
   * What an island shows: its buildings (and their kinds), whether it has a bridge, a pier and a sea lane for boats, how many car routes cross its
   * bridge, and what the pier shows. Also whether it is a config error island. For tests.
   */
  inspectIsland(groupId: string): {
    id: string; buildings: number; kinds: string[]; configError: string | null
    bridge: boolean; pier: boolean; lane: boolean; crossings: number
    crates: number; brokenCrates: number; alarm: boolean; sky: SkyStatus
    /** The colour of the island's health border: the worst beacon of its buildings. */
    health: 'green' | 'amber' | 'red'
  } | null {
    const none = { kinds: [], bridge: false, pier: false, lane: false, crossings: 0, crates: 0, brokenCrates: 0, alarm: false }
    if (groupId === 'hub' && this.hubWeather) return { id: groupId, buildings: 0, configError: null, ...none, sky: this.hubWeather.status(), health: 'green' }
    const isl = this.islands.find((i) => i.group.id === groupId)
    if (!isl) return null
    return {
      id: groupId, buildings: isl.buildings.size, kinds: [...isl.buildings.values()].map((b) => b.kind), configError: isl.group.configError ?? null,
      bridge: isl.links.bridge, pier: isl.harbour !== null, lane: this.boatLanes.has(groupId), crossings: this.crossings.get(groupId) ?? 0,
      ...(isl.harbour?.status() ?? { crates: 0, brokenCrates: 0, alarm: false }), sky: isl.weather.status(), health: levelOf(isl.buildings),
    }
  }

  /** Boxes over every service's sign and hedge, for picking with the pointer. Each carries `userData.serviceKey`. */
  serviceHits(): THREE.Object3D[] {
    return (this.hitCache.service ??= this.islands.flatMap((i) => [...i.services.values()].flatMap((s) => s.hits)))
  }

  /** Boxes over every island's pier, crate pile and dead-letter pen, for picking with the pointer. Each carries `userData.harbourIsland`. */
  harbourHits(): THREE.Object3D[] {
    return (this.hitCache.harbour ??= this.islands.flatMap((i) => i.harbour?.hits ?? []))
  }

  /** Boxes over every resource building, for picking with the pointer. Each carries `userData.assetId`. */
  assetHits(): THREE.Object3D[] {
    return (this.hitCache.asset ??= [...this.islands.flatMap((i) => [...i.assets.values()].map((a) => a.hit)), ...[...this.hubAssets.values()].map((a) => a.hit)])
  }

  /** The hit lists above, made on the first hover after a build and kept until the next one: they only change when the town is built. */
  private hitCache: { service?: THREE.Object3D[]; harbour?: THREE.Object3D[]; asset?: THREE.Object3D[] } = {}

  /** What one resource building is, from the latest snapshot. Null when the snapshot no longer has it. */
  assetSummary(id: string, s: Snapshot): AssetSummary | null {
    return summariseAsset(id, s.groups)
  }

  /** The resource buildings on an island: id, what they are, how they look, where they stand. For tests. */
  inspectAssets(groupId: string): { id: string; label: string; shape: string; service: string | null; x: number; z: number; behindPad: boolean }[] {
    if (groupId === 'hub') return [...this.hubAssets.values()].map((a) => ({ id: a.asset.id, label: a.asset.label, shape: a.asset.shape, service: null, x: a.root.position.x, z: a.root.position.z, behindPad: false }))
    const isl = this.islands.find((i) => i.group.id === groupId)
    return isl ? [...isl.assets.values()].map((a) => ({ id: a.asset.id, label: a.asset.label, shape: a.asset.shape, service: a.asset.service ?? null, x: a.root.position.x, z: a.root.position.z, behindPad: a.behindPad })) : []
  }

  /** The clusters of resource buildings on the hub: name, where, how many. For tests. */
  inspectHubClusters(): { name: string; x: number; z: number; w: number; d: number; ids: string[] }[] {
    return this.hubClusters.map((c) => ({ name: c.name, x: c.x, z: c.z, w: c.w, d: c.d, ids: c.assets.map((a) => a.asset.id) }))
  }

  /** What one service is and how it is doing, from the latest snapshot. Null when no island has it. */
  serviceSummary(key: string, s: Snapshot): ServiceSummary | null {
    for (const isl of this.islands) {
      const sign = isl.services.get(key)
      const g = s.groups.find((x) => x.id === isl.group.id)
      if (sign && g) return summariseService(sign.pad, g.id, g.displayName, new Map(g.nodes.map((n) => [n.id, n])))
    }
    return null
  }

  /** The services on an island: key, name, and the state the sign shows. For tests. */
  inspectServices(groupId: string): { key: string; name: string; state: string | null; systems: string[] }[] {
    const isl = this.islands.find((i) => i.group.id === groupId)
    return isl ? [...isl.services].map(([key, sg]) => ({ key, name: sg.pad.name, state: sg.state, systems: sg.pad.nodes.map((n) => n.id) })) : []
  }

  /** Which tenants the town shows: tenant yards dim the others, and cars of hidden tenants are not drawn. */
  setTenantView(view: TenantView): void {
    this.tenantView = view
    this.cars.setTenantView(view)
    for (const b of this.buildings.values()) b.setTenantView(view)
  }

  /** What the Service Bus port shows: topics, subscriptions, piers and the old-route reads. For tests. */
  inspectHub(): PortSummary & { boats: number; sign: { board: string; model: string | null; counts: string | null } } {
    // `model` and `counts` are the first broker's, where the counts stand; every broker's own sign is in its building's status
    const broker = [...this.buildings.values()].find((b) => b.kind === 'Broker')
    return { ...this.port, boats: this.boatLanes.size, sign: { board: this.brokerSign(), model: broker?.model.signText ?? null, counts: broker?.extraLine() ?? null } }
  }

  /**
   * What the airport shows right now, and `gateways`: what the hub's gateways add up to, which the cars through the gateway are scaled by (the airport's board itself
   * shows the outside callers, not a gateway). For tests.
   */
  inspectAirport(): (AirportStatus & { bridge: boolean; gateways: GatewayTotal | null }) | null {
    return this.airport ? { ...this.airport.status(), bridge: this.airportPath !== null, gateways: this.gateways } : null
  }

  /** Where the third parties stand (the island's centre and each building) and what is bridged to them, as plain values. For tests. */
  /**
   * The sea the boats sail: the islands' harbours, every pair of them with no open water between (there must be none, since every bridge is an
   * arch), the boat routes as (publisher island, consumer island) with null for the hub, and how many arched bridges stand. For tests.
   */
  /** How many pieces the ring road has and how many of them stand above the ground (none should: it is level). For tests. */
  inspectRing(): { pieces: number; lifted: number } {
    return { pieces: this.ringMiddles.length, lifted: this.ringMiddles.filter((p) => deckAt(p.x, p.z).lift > 0).length }
  }

  inspectSea(): { harbours: string[]; docks: Record<string, { between: { x: number; z: number }; internalStart: { x: number; z: number }; quay: { x: number; z: number } }>; unreachable: string[]; routes: { from: string | null; to: string; scheduler: boolean; circuit: boolean; rate: number }[]; arches: number } {
    const ids = [...this.harbourPoints.keys()]
    const unreachable: string[] = []
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      if (!findLane(this.seaMap, this.harbourPoints.get(ids[i])!, this.harbourPoints.get(ids[j])!)) unreachable.push(`${ids[i]}|${ids[j]}`)
    }
    const docks = Object.fromEntries(ids.map((id) => [id, { between: { x: this.harbourPoints.get(id)!.x, z: this.harbourPoints.get(id)!.z }, internalStart: { x: this.internalDocks.get(id)!.start.x, z: this.internalDocks.get(id)!.start.z }, quay: { x: this.internalDocks.get(id)!.end.x, z: this.internalDocks.get(id)!.end.z } }]))
    return { harbours: ids, docks, unreachable, routes: this.boatRouteEnds.map((r) => ({ from: r.from, to: r.to, scheduler: r.scheduler, circuit: r.circuit, rate: r.rate() })), arches: archCount() }
  }

  /** The hub lanes: for each island the path of its lane from the island dock to the hub dock (the way back is the same path reversed). For tests. */
  inspectLanes(): { id: string; path: { x: number; z: number }[] }[] {
    return this.hubLanePaths.map((l) => ({ id: l.id, path: l.path.map((p) => ({ x: p.x, z: p.z })) }))
  }

  /** What each third party's sign says when hovered, by island id. */
  private readonly vendorTraffic = new Map<string, string[]>()

  /** The parts of every island's sign, for picking with the pointer. Each carries `userData.signIsland`. */
  signHits(): THREE.Object3D[] {
    return [...this.islands.flatMap((i) => i.nameSign.children), ...[...new Set(this.vendors.values())].flatMap((v) => v.nameSign.children)]
  }

  /** The signs over the islands' roads, for picking with the pointer. Each part carries `userData.gantryIsland`. */
  gantryHits(): THREE.Object3D[] {
    return this.islands.flatMap((i) => i.gantry.hits)
  }

  /** What the sign over an island's road says now, for tests. */
  gantryText(islandId: string): { name: string; line: string; prompt: string; level: string } | null {
    const isl = this.islands.find((i) => i.group.id === islandId)
    return isl ? isl.gantry.read() : null
  }

  /** What hovering an island's sign says: the pillar's name and its traffic; null when the island is unknown. */
  signSummary(islandId: string): { name: string; lines: string[] } | null {
    const isl = this.islands.find((i) => i.group.id === islandId)
    if (isl) return { name: isl.group.displayName, lines: isl.trafficWords }
    const vi = [...new Set(this.vendors.values())].find((v) => v.id === islandId)
    return vi ? { name: vi.name, lines: this.vendorTraffic.get(vi.id) ?? [] } : null
  }

  /** What hovering the airport says, when the point (x, z) of the world is on its ground; null anywhere else. */
  airportAt(x: number, z: number): { name: string; lines: string[] } | null {
    return this.airport?.contains(x, z) ? { name: 'Airport', lines: this.airport.tooltipLines() } : null
  }

  /** The pier's words for an island (see `pierLines`), or null when it has no pier. */
  pierSummary(islandId: string): { name: string; lines: string[] } | null {
    const isl = this.islands.find((i) => i.group.id === islandId)
    return isl && isl.harbour ? { name: isl.group.displayName, lines: pierLines(isl.messaging) } : null
  }

  /** The line under each third party's name on its sign. For tests. */
  inspectVendorSigns(): { id: string; line: string }[] {
    return [...new Set(this.vendors.values())].map((v) => ({ id: v.id, line: v.nameSign.userData.line() as string }))
  }

  /** What the signs say, for tests: each island's line under its name, and what the pier board gets for the pillar's messages. */
  inspectSigns(): { id: string; line: string; pier: Messaging['pillar'] | null; signX: number; pierX: number | null }[] {
    return this.islands.map((i) => ({
      id: i.group.id, line: i.nameSign.userData.line() as string, pier: i.messaging.pillar ?? null,
      signX: i.nameSign.position.x, pierX: i.harbour ? i.root.worldToLocal(i.harbour.boardPosition()).x : null,
    }))
  }

  inspectVendors(): { id: string; island: string; x: number; z: number; bx: number; bz: number; bridges: number }[] {
    return [...this.vendors].map(([id, vi]) => {
      const at = vi.buildings.get(id)!.root.getWorldPosition(new THREE.Vector3())
      return { id, island: vi.id, x: vi.root.position.x, z: vi.root.position.z, bx: at.x, bz: at.z, bridges: this.vendorBridges.get(id) ?? 0 }
    })
  }

  /** Grow the camera framing box by an island's coast, pushed out a little to leave room for piers. */
  private expandBounds(outline: Outline, center: THREE.Vector3, yaw: number, extra = 0): void {
    const c = Math.cos(yaw), sn = Math.sin(yaw)
    for (let i = 0; i < outline.points.length; i += 3) {
      const p = outline.points[i]
      const len = Math.hypot(p.x, p.y) || 1
      const x = p.x + (p.x / len) * extra, z = p.y + (p.y / len) * extra
      const pt = new THREE.Vector3(center.x + x * c + z * sn, 0, center.z - x * sn + z * c)
      this.bounds.expandByPoint(pt)
      this.extent.push(pt)
    }
  }

  // ── hub ─────────────────────────────────────────────────────────────────

  private buildHub(hubRoot: THREE.Group, hub: GroupSnapshot | undefined, ports: Port[], allPorts: readonly number[]): Building[] {
    const out: Building[] = []
    const decor = new THREE.Group()
    hubRoot.add(decor)
    this.hubDecor = decor
    const f = this.hubGeo.scale
    const ringR = this.hubGeo.ringR
    const CZ = 2 // the plaza's centre sits a little south of the hub's
    // The first building of each kind stands on its axis, scaled out with the hub; a further one of a kind (a second broker, a second gateway) is its own building
    // where the hub has room, with its own street from the ring road or, a little smaller, beside a spoke road (see placeHubBuildings: the hub has grown so it fits).
    const avoid: Rect[] = [{ x: 0, z: CZ, w: 20 * f, d: 20 * f }, { x: 0, z: CZ - 15 * f, w: 6, d: 14 }]
    // every spoke the layout knows, bridged or not, as layoutWithHubRoom made room with them all
    const placed = placeHubBuildings(hub?.nodes ?? [], this.hubGeo, allPorts)
    for (const id of [...placed.skipped, ...placed.left]) console.warn(`Hub resource ${id} has no free slot and is not drawn`)
    this.hubExits = new Map()
    for (const slot of placed.slots) {
      const n = hub!.nodes.find((x) => x.id === slot.id)!
      const b = new Building(n.id, n.kind, hub?.color ?? palette.flagFallback, false, n.name, n.engine)
      b.root.position.set(slot.x, GROUND, slot.z)
      b.root.scale.setScalar(slot.scale)
      // a further building is turned so its door faces the road its street meets, whichever side of its model the door is on
      const front = slot.front ? new THREE.Vector3(slot.front.x, GROUND, slot.front.z) : null
      b.root.rotation.y = slot.yaw ?? Math.atan2(front!.x - slot.x, front!.z - slot.z) - Math.atan2(b.model.doorDir.x, b.model.doorDir.z)
      hubRoot.add(b.root)
      this.buildings.set(n.id, b)
      this.hubExits.set(b, { exit: slot.exit, front })
      out.push(b)
      avoid.push({ x: slot.x, z: slot.z, w: HUB_PLOT * slot.scale, d: HUB_PLOT * slot.scale })
      if (front) {
        // its street, from the ring road's edge or from the edge of the spoke road beside it to the door
        decor.add(roadBetween(front, b.doorWorld().setY(GROUND)))
        avoid.push(...slot.reserved.slice(1).map((r) => ({ ...r, w: r.w + 3, d: r.d + 3 })))
      }
    }
    // shared resources that are not systems (a log workspace, application insights...) stand in clusters, each with a sign, wherever the hub has room
    this.hubAssets = new Map()
    const layout = placeHubClusters(hub?.assets ?? [], this.hubGeo.rx, this.hubGeo.rz, CZ, hubFree(this.hubGeo, (hub?.nodes ?? []).map((n) => n.kind), ports.map((p) => p.angle), placed.reserved))
    this.hubClusters = layout.clusters
    for (const name of layout.left) console.warn(`Hub cluster ${name} has no free place and is not drawn`)
    for (const c of layout.clusters) {
      const sign = islandSign(c.name, hub?.color ?? palette.flagFallback, c.signX, c.signZ)
      sign.scale.setScalar(0.85)
      sign.rotation.y = 0
      hubRoot.add(sign)
      for (const p of c.assets) {
        const b = new AssetBuilding(p.asset, p.x, GROUND + 0.08, p.z, false)
        hubRoot.add(b.root)
        this.hubAssets.set(p.asset.id, b)
      }
      avoid.push({ x: c.x, z: c.z, w: c.w, d: c.d })
    }
    // plaza: paved centre with a fountain inside a ring road, and the roads out to each building
    const paving = new THREE.Mesh(new THREE.CylinderGeometry(3.7 * f, 3.8 * f, 0.14, 48), new THREE.MeshStandardMaterial({ color: palette.island.pavement, roughness: 0.95, flatShading: true }))
    paving.position.set(0, GROUND + 0.02, CZ)
    paving.receiveShadow = true
    const fount = fountain()
    fount.position.x = 0
    fount.position.z = CZ
    fount.scale.setScalar(Math.min(1.8, f))
    decor.add(paving, fount, ring(0, CZ, 3.7 * f + 0.4, ringR + 2.1))
    // a short street from the ring road to the front of each building
    const reach = (d: number) => d - 3.1
    decor.add(
      street(0, CZ - reach(13.5 * f), CZ - (ringR + 2.1)), street(0, CZ + (ringR + 2.1), CZ + reach(14 * f) - 1.5),
      streetX(CZ, ringR + 2.1, reach(14.5 * f) - 0.4), streetX(CZ, -reach(14.5 * f) + 0.4, -(ringR + 2.1)),
    )
    // one spoke from the plaza to the coast for each island, where its bridge starts
    for (const port of ports) {
      const edge = new THREE.Vector3(Math.sin(port.angle) * (ringR + 1.9), GROUND, CZ - Math.cos(port.angle) * (ringR + 1.9))
      decor.add(roadBetween(edge, port.coast))
      for (let r = 9 * f; r < 30 * f; r += 4) avoid.push({ x: Math.sin(port.angle) * r, z: CZ - Math.cos(port.angle) * r, w: 7, d: 7 })
    }
    const lamps = Math.round(8 * f)
    for (let i = 0; i < lamps; i++) {
      const a = (i / lamps) * Math.PI * 2 + 0.4
      if (ports.some((p) => Math.abs(wrapAngle(a - p.angle)) < 0.3 / f)) continue
      if (placed.slots.some((sl) => !sl.main && Math.abs(wrapAngle(a - sl.exit)) < 0.3 / f)) continue // nor on a further building's street
      decor.add(lamp(Math.sin(a) * (ringR + 2.9), CZ - Math.cos(a) * (ringR + 2.9), Math.sin(a)))
    }
    // the benches, unless a further building's street runs where one would stand
    for (const [x, z, ry] of hubBenches(f)) {
      if (!placed.reserved.some((r) => rectsTouch({ x, z, w: 3, d: 3 }, r))) decor.add(bench(x, z, ry))
    }
    hubRoot.add(scatterNature(this.hubOutline, avoid, hashString('hub-trees'), { trees: Math.round(26 * f * f), rocks: Math.round(12 * f) }))
    return out
  }

  /**
   * Cars from the systems on one island to a third party: out of the caller's door, up the spine to the back gate, over the island's bridge
   * to the ring road, the short way round it, and down the vendor's spur into its lane. Nothing touches the hub or crosses another island.
   */
  private vendorRoutes(link: VendorLink, gates: Gate[], loopR: number): Route[] {
    const { island, plan } = gates[link.group]
    const callers = link.callers.map((id) => plan.placed.find((p) => p.node.id === id)).filter((p): p is Placed => !!p)
    const from = callers.find((p) => p.node.kind === 'Api') ?? callers[0]
    if (!from) return []
    const w = (x: number, z: number) => island.root.localToWorld(new THREE.Vector3(x, GROUND, z))
    const head = [w(from.x, from.roadZ)]
    if (Math.abs(from.x) > 0.5) head.push(w(0, from.roadZ))
    head.push(w(0, island.backGateZ!))
    for (const p of loopArc(loopR, link.islandAngle, link.vendorAngle, GROUND)) head.push(new THREE.Vector3(p.x, p.y, p.z))
    head.push(link.vendor.gate().setY(GROUND))
    const lane = link.vendor.into(head, link.to)
    const dest = link.vendor.buildings.get(link.to)!
    return [{ dest, source: island.buildings.get(from.node.id)!, origin: 'internal', vendor: true, share: () => vendorShare(dest.node, link.callers, link.of), ...lane }]
  }

  private ringPoint(a: number): THREE.Vector3 {
    const ringR = this.hubGeo.ringR
    return new THREE.Vector3(Math.sin(a) * ringR, GROUND, 2 - Math.cos(a) * ringR)
  }

  /** Points round the hub's ring from one angle to another, the short way. */
  private ringArc(from: number, to: number): THREE.Vector3[] {
    const delta = wrapAngle(to - from)
    const steps = Math.max(2, Math.ceil(Math.abs(delta) / 0.25))
    return Array.from({ length: steps + 1 }, (_, i) => this.ringPoint(from + (delta * i) / steps))
  }

  /** The ring road's point at a direction from the hub, where an island's bridge lands. */
  private loopPoint(a: number): THREE.Vector3 {
    return new THREE.Vector3(Math.sin(a) * this.loopR, GROUND, -Math.cos(a) * this.loopR)
  }

  /** Points round the outer ring road from one direction to another, the short way. */
  private loopArc(from: number, to: number): THREE.Vector3[] {
    return loopArc(this.loopR, from, to, GROUND).map((p) => new THREE.Vector3(p.x, p.y, p.z))
  }

  /** An island's back gate in world coordinates, where its bridge to the ring road starts. */
  private backGateOf(g: Gate): THREE.Vector3 {
    return g.island.root.localToWorld(new THREE.Vector3(0, GROUND, g.island.backGateZ!))
  }

  /** From a building's front on an island, along its road and the spine, out of the back gate and over the bridge to the ring road. */
  private outboundRing(g: Gate, from: Placed): THREE.Vector3[] {
    const w = (x: number, z: number) => g.island.root.localToWorld(new THREE.Vector3(x, GROUND, z))
    const head = [w(from.x, from.roadZ)]
    if (Math.abs(from.x) > 0.5) head.push(w(0, from.roadZ))
    return [...head, this.backGateOf(g), this.loopPoint(g.ringAngle)]
  }

  /** The system on an island that calls out over the bridge: its API nearest the gate, or failing that its first building that serves requests. */
  private callerOf(plan: Plan): Placed | undefined {
    const pool = [plan.placed.filter((p) => p.node.kind === 'Api'), plan.placed.filter((p) => !['Worker', 'Function', 'Broker'].includes(p.node.kind)), plan.placed].find((l) => l.length > 0)
    return pool?.reduce((best, p) => (p.roadZ > best.roadZ || (p.roadZ === best.roadZ && Math.abs(p.x) < Math.abs(best.x)) ? p : best))
  }

  /** From a building's front on an island, along its road and the spine, through the gate, over the bridge to the hub's coast. */
  private outbound(g: Gate, from: Placed): THREE.Vector3[] {
    const w = (x: number, z: number) => g.island.root.localToWorld(new THREE.Vector3(x, GROUND, z))
    const head = [w(from.x, from.roadZ)]
    if (Math.abs(from.x) > 0.5) head.push(w(0, from.roadZ))
    return [...head, g.gate.clone(), g.coast.clone()]
  }

  /** Callers on every island drive to a hub building: out of the caller's door, over its bridge, and round the plaza to the building's street. */
  private hubRoutes(hubBuildings: Building[], gates: Gate[]): Route[] {
    const routes: Route[] = []
    for (const b of hubBuildings) {
      // every hub building, the further ones of a kind too, has its own street off the ring road
      const street = this.hubExits.get(b)
      if (street === undefined) continue
      const door = b.doorWorld().setY(GROUND)
      for (const g of gates) {
        const from = this.callerOf(g.plan)
        if (!from) continue // an island that failed to load has nothing to call from
        const source = g.island.buildings.get(from.node.id)!
        this.cross(g.island.group.id)
        routes.push({
          dest: b, source, origin: b.kind === 'Egress' ? 'external' : 'internal', share: 1 / gates.length,
          path: [...this.outbound(g, from), ...this.ringArc(g.angle, street.exit), ...(street.front ? [street.front.clone()] : []), door],
        })
      }
    }
    return routes
  }

  // ── pillar islands ──────────────────────────────────────────────────────

  private buildIsland(g: GroupSnapshot, plan: Plan, center: THREE.Vector3, backGate: boolean, links: Connectors, signpost = false): Island {
    const root = new THREE.Group()
    root.position.copy(center)
    // local +z points at the hub, where the gate is
    root.rotation.y = Math.atan2(-center.x, -center.z)

    const outline = makeOutline(hashString(g.id), plan.rx, plan.rz, 0.06)
    root.add(buildIslandBody(outline, true))
    // everything that never changes goes in here, and is merged into a few meshes once the island is built
    const decor = new THREE.Group()
    root.add(decor)

    const { rows, rowRoadZ } = plan
    const edge = rowEdge(plan.pads)
    const gateZ = coastScan(outline, 'z') - 0.6
    const avoid: Rect[] = []

    // Roads: one spine from the gate, and a road in front of every row of pads, with a junction where they meet.
    const half = ROAD_W / 2
    if (links.bridge) decor.add(street(0, rowRoadZ[0] + half, gateZ + 0.2)) // the road to the gate only where a bridge leaves
    for (let r = 0; r < rows; r++) {
      const z = rowRoadZ[r]
      decor.add(junction(0, z, r === rows - 1 && !backGate))
      if (r < rows - 1) decor.add(street(0, rowRoadZ[r + 1] + half, z - half))
      // no pavement on the pad side: that edge is the service lane, where cars pull in
      decor.add(streetX(z, -edge, -half, [-1]))
      decor.add(streetX(z, half, edge, [-1]))
      avoid.push({ x: 0, z, w: 2 * edge + 2, d: 2 * CURB + 1 })
      // keep the lawn between rows clear of trees, so the front of every building stays in view
      if (r < rows - 1) {
        const back = z - CURB - PAD_D, next = rowRoadZ[r + 1] + CURB
        avoid.push({ x: 0, z: (back + next) / 2, w: 2 * edge + 2, d: back - next })
      }
    }
    if (links.bridge) avoid.push({ x: 0, z: (gateZ + rowRoadZ[rows - 1]) / 2, w: 7, d: gateZ - rowRoadZ[rows - 1] + 4 })
    // an island that has a bridge to a third party continues its spine to the far coast
    const backZ = backGate ? -(coastScan(outline, '-z') - 0.7) : null
    if (backZ !== null) {
      decor.add(street(0, rowRoadZ[rows - 1] - half, backZ - 0.2))
      avoid.push({ x: 0, z: (rowRoadZ[rows - 1] + backZ) / 2, w: 7, d: rowRoadZ[rows - 1] - backZ + 4 })
    }

    const buildings = new Map<string, Building>()
    const services = new Map<string, ServiceSign>()
    const signSpans: { x: number; zf: number }[] = []
    for (const pad of plan.pads) {
      const roadZ = rowRoadZ[pad.row]
      const zf = roadZ - CURB
      const cx = padX(pad)
      decor.add(blockPad(cx, zf - PAD_D, zf, PAD_W))
      // the service lane in front of the pad: where cars pull in, wait their turn and are served
      const out = pad.col === 0 ? -1 : 1
      const laneFrom = pad.ring === 0 ? out * 3.0 : cx - out * (PAD_W / 2 + 0.4), laneTo = cx + out * (PAD_W / 2 + 0.4)
      decor.add(serviceLane((laneFrom + laneTo) / 2, roadZ - LANE_Z, Math.abs(laneTo - laneFrom), CURB - 2.1 - 0.7))
      avoid.push({ x: cx, z: zf - PAD_D / 2, w: PAD_W + 1, d: PAD_D + 1 })
      for (const side of [-1, 1]) decor.add(lamp(cx + side * (PAD_W / 2 - 3.4), zf + 0.45, 0, -Math.PI / 2))
      // the service's low sign and hedge; the sign repaints with its worst state, so it is not merged into the static decor
      const sign = new ServiceSign(pad, cx, zf, PAD_D, PAD_W)
      root.add(sign.object)
      services.set(pad.key, sign)
      signSpans.push({ x: cx, zf })
    }
    for (const p of plan.placed) {
      const b = new Building(p.node.id, p.node.kind, g.color, p.node.tenants != null, undefined, p.node.engine)
      b.root.position.set(p.x, GROUND + 0.08, p.z)
      root.add(b.root)
      this.buildings.set(p.node.id, b)
      buildings.set(p.node.id, b)
      const zf = p.roadZ - CURB
      // a little garden in front of each building and the odd bit of street furniture
      // the service sign stands at the middle of the pad's front, so a bush never grows through it
      const nearSign = (x: number) => signSpans.some((sp) => Math.abs(x - sp.x) < 2.6 && Math.abs(zf - sp.zf) < 1.5)
      for (const [bx, bs] of [[p.x - 2.2, 2.2], [p.x + 2.8, 1.8]] as const) if (!nearSign(bx)) decor.add(prop('bush', bx, zf - 0.9, 0, bs))
      if (p.node.kind === 'Worker') decor.add(prop('dumpster', p.x + 2.4, p.z - 3.6, 0.2))
      if (p.node.kind === 'Api') decor.add(prop('firehydrant', p.x + 2.9, zf + 0.5, 0, 2.4))
    }
    // resources that are not systems: small plain buildings behind their service's pad, or in the back yard
    const assets = new Map<string, AssetBuilding>()
    for (const a of plan.assets) {
      const b = new AssetBuilding(a.asset, a.x, GROUND + 0.08, a.z, a.pad !== null)
      root.add(b.root)
      assets.set(a.asset.id, b)
      avoid.push({ x: a.x, z: a.z, w: 4, d: 4 })
    }
    // the first spare cell of the last row becomes a small park
    const last = plan.pads[plan.pads.length - 1]
    const spare = last ? (last.col === 0 ? { col: 1 as const, ring: last.ring } : { col: 0 as const, ring: last.ring + 1 }) : null
    if (spare && plan.pads.filter((p) => p.row === last.row).length < plan.pads.filter((p) => p.row === 0).length) {
      const zf = rowRoadZ[last.row] - CURB
      decor.add(...parkProps(padX(spare), zf - PAD_D / 2))
      avoid.push({ x: padX(spare), z: zf - PAD_D / 2, w: PAD_W + 1, d: PAD_D + 1 })
    }

    // the island's sign: one post, standing on land beside the gate, on the side of the bridge away from the pier (the pier and its board are on the -x side).
    // Lost & found keeps its heap of boxes on the +x side, so its sign stays on the -x side.
    const signZ = gateZ - 2.4
    // the white sign stands further right than it did, clear of the executive summary's sign over the road
    const signX = g.isLostFound ? -8.5 : 14.5
    const nameSign = this.islandSign(g, signX, signZ)
    decor.add(nameSign)
    for (const part of nameSign.children) part.userData.signIsland = g.id
    avoid.push({ x: signX, z: signZ, w: 12, d: 5 })
    // not in the decor: that is merged into one static mesh, and this sign changes its size with the island's framing
    const gantry = new Gantry(0, gateZ - 6, g.id)
    root.add(gantry.object)
    // a town whose islands call each other directly: a signpost opposite the island's own sign, for the traffic to and from hidden islands
    let post: Signpost | null = null
    if (signpost && (links.bridge || links.ring)) {
      // beside the island's sign on the far side from the pier when the island is wide enough for both, else on the pier side
      const wide = plan.rx - 4
      const postX = g.isLostFound ? 8.5 : wide >= 17 ? Math.min(18.5, wide) : -8.5
      post = new Signpost(postX, signZ)
      root.add(post.object)
      avoid.push({ x: postX, z: signZ, w: 12, d: 5 })
    }
    // A pillar whose registry file is broken: the island stays on the map, empty, with the problem written on a board
    if (g.configError) decor.add(this.configErrorBoard(g.configError))
    // Lost & found: a heap of boxes and bins by the gate, for the systems nobody has claimed
    if (g.isLostFound) {
      const pile: [Parameters<typeof prop>[0], number, number, number, number][] = [
        ['box_A', 7.5, signZ + 0.4, 0.3, 9], ['box_B', 10.5, signZ - 0.5, 1.1, 8], ['box_A', 9, signZ + 2.4, 2.0, 7],
        ['box_B', 13, signZ + 0.8, 0.6, 7.5], ['trash_A', 15.2, signZ - 0.6, 0, 6], ['dumpster', 12, signZ - 3.2, 0.1, 5],
      ]
      for (const [name, x, z, rot, scale] of pile) decor.add(prop(name, x, z, rot, scale))
      avoid.push({ x: 11, z: signZ, w: 10, d: 7 })
    }
    // the island's pier on its hub-facing coast beside the gate, parallel to the bridge, at the end of a short road from the first row: only for an island with messaging.
    // The harbour is built facing +x (the sea) and turned a quarter so that it faces the hub.
    let status: HarbourStatus | null = null
    if (links.pier) {
      const dockZ = coastScanZ(outline, DOCK_X)
      const turned = (): THREE.Group => { const f = new THREE.Group(); f.position.set(DOCK_X, 0, dockZ); f.rotation.y = -Math.PI / 2; return f }
      const harbourFrame = turned()
      harbourFrame.add(this.harbour(0, 0))
      decor.add(harbourFrame)
      if (dockZ - 8.4 > rowRoadZ[0] + half + 1) decor.add(street(DOCK_X, rowRoadZ[0] + half, dockZ - 8.4))
      status = new HarbourStatus(0, 0)
      status.setIsland(g.id)
      const statusFrame = turned()
      statusFrame.add(status.group)
      root.add(statusFrame)
      avoid.push({ x: DOCK_X, z: dockZ - 5, w: 15, d: 14 })
    }

    const trees = Math.min(110, Math.round(40 * (plan.rx * plan.rz) / (24 * 20)))
    root.add(scatterNature(outline, avoid, hashString(g.id + '-nature'), { trees, rocks: Math.round(trees / 3) }))
    mergeStatic(decor)
    root.updateMatrixWorld(true)
    const weather = new Weather(g.id, plan.rx, plan.rz)
    root.add(weather.object)
    return { gantry, group: g, root, outline, buildings, harbour: status, links, consumers: consumersOf(g.messaging), messaging: messagingOf([], g.messaging), flow: g.flow ?? null, nameSign, trafficWords: [], weather, backGateZ: backZ, services, signpost: post, assets, nodeIds: new Set(g.nodes.map((n) => n.id)) }
  }

  /** A quay with a pier house, a pier and crates: where the boats from the hub's Service Bus port land. */
  private harbour(coastX: number, z: number): THREE.Group {
    const g = new THREE.Group()
    const quay = new THREE.Mesh(new THREE.BoxGeometry(8, 0.16, 7), new THREE.MeshStandardMaterial({ color: '#d9d1bd', roughness: 0.95, flatShading: true }))
    quay.position.set(coastX - 4.2, GROUND + 0.01, z)
    quay.receiveShadow = true
    const house = group(
      box(3.4, 2.4, 3.4, flat('#4f7aa6')),
      box(3.8, 0.2, 3.8, flat('#f1ece0'), { y: 2.4 }),
      box(3.5, 0.9, 0.12, flat('#2f3a46'), { y: 0.1, z: 1.75 }),
    )
    const roofG = new THREE.ConeGeometry(2.9, 1.5, 4)
    roofG.rotateY(Math.PI / 4)
    roofG.translate(0, 0.75, 0)
    const roofM = new THREE.Mesh(roofG, flat('#c0483f'))
    roofM.position.y = 2.6
    roofM.castShadow = true
    house.add(roofM)
    house.position.set(coastX - 6.4, GROUND, z)
    house.rotation.y = Math.PI / 2
    const sign = canvasTexture(256, 64, (ctx) => {
      ctx.fillStyle = '#f4efe2'; ctx.fillRect(0, 0, 256, 64)
      ctx.fillStyle = '#26364f'; ctx.font = '700 34px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillText('PIER', 128, 34)
    })
    const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.65), new THREE.MeshBasicMaterial({ map: sign }))
    signMesh.position.set(0, 2.2, 1.78)
    house.add(signMesh)
    const p = pier(11)
    p.rotation.y = Math.PI / 2
    p.position.set(coastX - 1.5, 0, z)
    const c2 = kit('box_A')
    c2.scale.setScalar(2.4)
    c2.position.set(coastX - 3.2, GROUND + 0.05, z - 1.8)
    g.add(quay, house, p, c2, lamp(coastX - 2.6, z - 2.6, 1), cyl(0.16, 0.2, 0.8, flat(palette.woodDark), { x: coastX - 1.6, y: GROUND, z: z + 1.9 }, 8))
    return g
  }

  /** A big warning board in the middle of an island whose registry file could not be used, saying what is wrong. */
  private configErrorBoard(message: string): THREE.Group {
    const lines = wrapText(message, 30).slice(0, 7)
    const tex = canvasTexture(512, 320, (ctx) => {
      ctx.fillStyle = '#fff4d6'; roundRect(ctx, 4, 4, 504, 312, 26); ctx.fill()
      ctx.strokeStyle = '#d63a2f'; ctx.lineWidth = 10; ctx.stroke()
      ctx.fillStyle = '#d63a2f'; ctx.fillRect(14, 14, 484, 62)
      ctx.fillStyle = '#fff'; ctx.font = '800 44px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillText('CONFIG ERROR', 256, 46)
      ctx.fillStyle = '#26364f'; ctx.font = '600 25px system-ui, sans-serif'; ctx.textAlign = 'left'
      lines.forEach((l, i) => ctx.fillText(l, 28, 108 + i * 31, 460))
    })
    const g = new THREE.Group()
    const face = new THREE.Mesh(new THREE.PlaneGeometry(9, 5.625), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.DoubleSide }))
    face.position.y = 4.6
    const postMat = new THREE.MeshStandardMaterial({ color: palette.woodDark, flatShading: true })
    for (const x of [-3.6, 3.6]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 4.4, 7), postMat)
      post.position.set(x, 2.2, -0.1)
      g.add(post)
    }
    g.add(face)
    g.position.set(0, GROUND, -4)
    g.userData.configError = true
    return g
  }

  /** One thick post with a board on it, standing on the ground. */
  private islandSign(g: GroupSnapshot, x: number, z: number): THREE.Group {
    return islandSign(g.displayName, g.color, x, z)
  }

  // ── routes ──────────────────────────────────────────────────────────────

  /** A wooden quay on the hub's coast where boats leave for one island. Returns the water point at its tip. */
  private hubQuay(angle: number): THREE.Vector3 {
    const dir = new THREE.Vector3(Math.sin(angle), 0, -Math.cos(angle))
    const coast = coastPoint(this.hubOutline, dir, 1.6)
    const p = pier(QUAY)
    p.position.copy(coast).setY(0)
    p.rotation.y = Math.atan2(dir.x, dir.z)
    const c = crates()
    c.position.set(coast.x - dir.x * 1.2 - dir.z * 1.6, 0, coast.z - dir.z * 1.2 + dir.x * 1.6)
    c.rotation.y = p.rotation.y
    this.hubDecor.add(p, c)
    return coast.clone().addScaledVector(dir, QUAY + 3).setY(0)
  }

  /**
   * A wooden dock on the hub's coast for one island's lane: it starts on the coast near `from` (the hub end of the island's bridge moved to the side) and runs out along
   * `dir` (from the hub toward the island), parallel to the bridge. Returns the water at its tip, where the boats of the lane start and finish.
   */
  private hubDock(from: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 {
    // the hub's own coast along the line: from well inside to well outside, the last place that is still land
    const at = (t: number) => from.clone().addScaledVector(dir, t)
    let lo = -16, hi = 16
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2
      const p = at(mid)
      if (this.hubOutline.contains(p.x, p.z)) lo = mid
      else hi = mid
    }
    const coast = at(lo).setY(0)
    const p = pier(QUAY)
    p.position.copy(coast)
    p.rotation.y = Math.atan2(dir.x, dir.z)
    const c = crates()
    c.position.set(coast.x - dir.x * 1.2 - dir.z * 1.6, 0, coast.z - dir.z * 1.2 + dir.x * 1.6)
    c.rotation.y = p.rotation.y
    this.hubDecor.add(p, c)
    return coast.clone().addScaledVector(dir, QUAY + 3).setY(0)
  }

  /** The open water off the tip of an island's harbour pier, in world coordinates, outside the circuit round the island: where the boats between islands, and the boats to and from the hub, dock. */
  private harbourWater(island: Island): THREE.Vector3 {
    return island.root.localToWorld(new THREE.Vector3(DOCK_X, 0, coastScanZ(island.outline, DOCK_X) + 16)).setY(0)
  }

  /** An island's pier as a line in world coordinates: from its root on the island to its tip. */
  private pierLine(island: Island): { from: THREE.Vector3; to: THREE.Vector3 } {
    const coast = coastScanZ(island.outline, DOCK_X)
    return { from: island.root.localToWorld(new THREE.Vector3(DOCK_X, 0, coast - 7)).setY(0), to: island.root.localToWorld(new THREE.Vector3(DOCK_X, 0, coast + 4)).setY(0) }
  }

  /** A sea lane to an island's harbour, sailed there and back: its share (`weight`) of the island's messages is what these boats carry. */
  private boatRoute(island: Island, path: THREE.Vector3[], hubBuildings: Building[], weight: number, from: string | null): BoatRoute {
    // the boats carry what this island's own consumers take in, from every broker; whether they sail and how fast follows all the brokers (brokerSea)
    const sea = () => brokerSea(hubBuildings.filter((b) => b.kind === 'Broker').map((b) => b.node))
    const workers = [...island.buildings.values()].filter((b) => b.kind === 'Worker' && island.consumers.has(b.id))
    const arriving = () => {
      // what really arrives in the queues its workers read; without that number, the workers' own request rate
      const live = workers.filter((w) => w.node && w.node.state !== 'Down')
      const queued = live.flatMap((w) => w.node?.queues ?? []).filter((q) => q.perSecond != null)
      return queued.length > 0 ? queued.reduce((a, q) => a + (q.perSecond ?? 0), 0) : live.reduce((a, w) => a + (w.node && w.node.state !== 'Stale' ? w.node.requestsPerSecond : 0), 0)
    }
    return {
      path,
      from,
      to: island.group.id,
      circuit: from === island.group.id && path.length > 2,
      rate: () => (sea().running ? boatRate(arriving(), weight) : 0),
      load: () => boatLoad(arriving() * weight),
      speed: () => sea().speed,
    }
  }

  /**
   * How cars reach the systems on one island. In a hub-and-spoke town calls from other islands cross the hub: out of the caller's door,
   * over its bridge, round the plaza and over this island's bridge, and outside callers come in at the hub's API gateway. In a direct town
   * nothing crosses the hub: calls go out of the caller's back gate, round the ring road and in at this island's back gate, and outside
   * callers come from the airport, which is on the ring road. Systems on the same island that declare a call to it drive over from their
   * own doors. No car starts anywhere else.
   */
  /** Whether a system calls another, directly or through the API gateway. */
  private callsIt(p: Placed, dest: Placed): boolean {
    return p.node.calls.includes(dest.node.id) || (p.node.gatewayCalls ?? []).includes(dest.node.id)
  }

  /** Every car route as the scene built it: who drives to whom, and whether the cars are inside or outside callers. For tests. */
  inspectRoutes(): { source: string | null; dest: string | null; origin: string }[] {
    return this.cars.routeList.map((r) => ({ source: (r.source as Building).node?.id ?? null, dest: r.dest.node?.id ?? null, origin: r.origin }))
  }

  private islandRoutes(index: number, gates: Gate[], gateway: Building | undefined): Route[] {
    const here = gates[index]
    const { island, plan } = here
    const direct = this.direct
    const routes: Route[] = []
    const w = (x: number, z: number) => island.root.localToWorld(new THREE.Vector3(x, GROUND, z))
    // Where a car turns off the road for a destination, and the service lane it then waits in
    const toDest = (dest: Placed, head: THREE.Vector3[], startX: number | null) => bayTo({ x: dest.x, roadZ: dest.roadZ, col: dest.pad.col, laneStart: laneStart(dest.pad) }, w, head, startX)
    /** Over this island's bridge and up the spine to a road, from a start that is already on the hub. */
    const intoIsland = (start: THREE.Vector3[], fromAngle: number, dest: Placed) => direct
      ? [...start, ...this.loopArc(fromAngle, here.ringAngle), this.loopPoint(here.ringAngle), this.backGateOf(here), w(0, dest.roadZ)]
      : [...start, ...this.ringArc(fromAngle, here.angle), here.coast.clone(), here.gate.clone(), w(0, dest.roadZ)]
    /** Whether cars can drive to and from an island's gate: over the hub bridge, or in a direct town over the bridge to the ring road. */
    const linked = (g: Gate) => (direct ? g.ringed : g.bridged)
    /** Out of the caller's door to the road network the islands share: the hub's coast, or the ring road. */
    const outOf = (g: Gate, from: Placed) => (direct ? this.outboundRing(g, from) : [...this.outbound(g, from), this.ringPoint(g.angle)])

    for (const dest of plan.placed) {
      const b = island.buildings.get(dest.node.id)!
      if (dest.node.kind === 'Worker' || dest.node.kind === 'Function' || dest.node.kind === 'Broker') continue
      // Who sends this system's traffic. The shares follow the latest snapshot, so a route reads them every time it spawns: measured, they are what the
      // telemetry shows; not measured, the rate is shared evenly between everything that can be seen to call it (see inboundMix).
      const outsideReach = dest.node.external || this.outsideReach.has(dest.node.id)
      const mayBeCalledFromOutside = dest.node.kind === 'Api' || outsideReach
      const callers = plan.placed.filter((s) => s !== dest && s.node.calls.includes(dest.node.id)) // same island: plain calls only (the gateway is for other islands)
      // Callers on other islands: the ones that declare a call to it, else one other island picked from its name.
      const declared: { gate: number; from: Placed }[] = []
      gates.forEach((g, i) => {
        if (i === index || !linked(g)) return
        // a call through the API gateway is a call from that island too: it drives over the bridge like any other
        for (const p of g.plan.placed) if (this.callsIt(p, dest) && !declared.some((d) => d.gate === i)) declared.push({ gate: i, from: p })
      })
      // services of a third party's island that were seen calling it through the gateway
      const vendorCallerIds = this.vendorCallers.get(dest.node.id) ?? []
      const callerIds = new Set([...declared.map((d) => d.from.node.id), ...callers.map((c) => c.node.id), ...vendorCallerIds])
      const mix = () => inboundMix(b.node, callerIds, outsideReach)
      // An island with no bridge is reached by no car from outside; only its own systems drive to each other.
      if (linked(here)) {
        const remote = declared.slice(0, 3)
        // a system that is called from an island the filter hides is not called by a stand-in picked from the islands on screen
        const hiddenCaller = this.edge.in.has(dest.node.id)
        const callable = gates.map((_g, i) => i).filter((i) => i !== index && linked(gates[i]) && this.callerOf(gates[i].plan))
        if (remote.length === 0 && callable.length > 0 && !hiddenCaller) {
          const other = callable[hashString(dest.node.id) % callable.length]
          remote.push({ gate: other, from: this.callerOf(gates[other].plan)! })
        }
        const fromAirport = direct ? this.airportPath : gateway
        // outside callers (yellow) enter at the API gateway; without one they come from another island like the rest
        if (mayBeCalledFromOutside && direct && this.airportPath && this.airport) {
          // a direct town has no gateway: outside callers come in by the airport and drive round the ring road
          this.cross(island.group.id)
          const head = this.airportPath.map((p) => p.clone())
          routes.push({ dest: b, source: this.airport, origin: 'external', share: () => mix().outside, ...toDest(dest, intoIsland(head, this.airportAngle, dest), null)! })
        } else if (mayBeCalledFromOutside && gateway) {
          // with an airport bridge they come in over it and join the ring road beside the gateway; otherwise they start at the gateway
          const exit = this.airportPath ? this.airportJoin : 0
          const head = this.airportPath ? this.airportPath.map((p) => p.clone()) : [gateway.doorWorld().setY(GROUND), this.ringPoint(exit)]
          this.cross(island.group.id)
          routes.push({ dest: b, source: this.airportPath && this.airport ? this.airport : gateway, origin: 'external', share: () => mix().outside, ...toDest(dest, intoIsland(head, exit, dest), null)! })
        }
        // such a caller drives out of its island, round the ring road to the airport, through it and over its bridge to the hub, and from there like an outside caller
        // (a direct town has no hub: it drives round the ring road to this island)
        for (const vendorId of vendorCallerIds) {
          const vi = this.vendors.get(vendorId)
          const angle = vi && this.vendorAngles.get(vi.id)
          const source = vi?.buildings.get(vendorId)
          if (!vi || angle === undefined || !source) continue
          const out = vi.outOf(vendorId)
          const share = () => mix().caller(vendorId)
          if (direct) {
            if (!here.ringed) continue
            this.cross(island.group.id)
            routes.push({ dest: b, source, origin: 'internal', share, ...toDest(dest, intoIsland([...out, this.loopPoint(angle)], angle, dest), null)! })
          } else if (this.airportBack && this.airportPath && gateway) {
            this.cross(island.group.id)
            const head = [...out, this.loopPoint(angle), ...this.loopArc(angle, this.airportBack.angle), this.airportBack.landing,
              ...this.airportBack.path, ...this.airportPath.slice(1).map((p) => p.clone())]
            routes.push({ dest: b, source, origin: 'internal', share, ...toDest(dest, intoIsland(head, this.airportJoin, dest), null)! })
          }
        }
        remote.forEach(({ gate, from }) => {
          const g = gates[gate]
          this.cross(island.group.id)
          this.cross(g.island.group.id)
          const head = outOf(g, from)
          // with no airport or gateway to come in by, what comes from outside arrives from a calling island, as yellow taxis
          const outsideHere = !fromAirport && mayBeCalledFromOutside
          routes.push({
            dest: b, source: g.island.buildings.get(from.node.id)!, origin: outsideHere ? 'external' : 'internal',
            share: () => { const m = mix(); return (m.caller(from.node.id) + (outsideHere ? m.outside : 0) / remote.length) + m.standIn / remote.length },
            ...toDest(dest, intoIsland(head, direct ? g.ringAngle : g.angle, dest), null)!,
          })
        })
        if (remote.length === 0 && gateway && !outsideReach && (!hiddenCaller || this.edge.mode === 'plaza')) {
          // with no other island to call it: what comes in comes from the hub gateway
          this.cross(island.group.id)
          routes.push({ dest: b, source: gateway, origin: 'internal', share: () => mix().standIn, ...toDest(dest, intoIsland([gateway.doorWorld().setY(GROUND), this.ringPoint(0)], 0, dest), null)! })
        }
      }
      // Systems on the same island that declare a call to it drive over from their own doors. Without a declared
      // caller there is no such traffic.
      callers.forEach((from) => {
        const head = from.roadZ !== dest.roadZ ? [w(from.x, from.roadZ), w(0, from.roadZ), w(0, dest.roadZ)] : [w(from.x, from.roadZ)]
        // a car on the same road and the same side of the spine drives straight on to a lane that is ahead of it (its own pad's, or one further
        // out); to a lane behind it (nearer the spine) it has no way in without turning round, so bayTo gives no route
        const same = from.roadZ === dest.roadZ && from.pad.col === dest.pad.col
        const r = toDest(dest, head, same ? from.x : null)
        if (r) routes.push({ dest: b, source: island.buildings.get(from.node.id)!, origin: 'internal', share: () => mix().caller(from.node.id), ...r })
      })
    }
    return routes
  }

  /**
   * Cars from the systems on screen to an island the filter hides, in a hub-and-spoke town: out of the caller's door, over its bridge and round the
   * plaza to the gateway, where they stop. Every call between islands goes through the gateway, so that is as far as they can be followed.
   */
  private edgeRoutes(s: Snapshot, gates: Gate[], gateway: Building | undefined): Route[] {
    if (this.edge.mode !== 'plaza' || !gateway) return []
    // every call between islands goes through one of the gateways: the share of the cars is of all of them together (one gateway: its own rate, as before)
    const gatewayRate = combinedGateways(s.groups.find((g) => g.isHub)?.nodes ?? [])?.requestsPerSecond ?? gateway.node?.requestsPerSecond ?? 0
    const rates = new Map<string, number>()
    for (const l of edgeLinks(s)) if (!l.incoming) rates.set(l.nodeId, (rates.get(l.nodeId) ?? 0) + l.requestsPerSecond)
    const routes: Route[] = []
    for (const [nodeId, rps] of rates) {
      const g = gates.find((x) => x.island.buildings.has(nodeId))
      const from = g?.plan.placed.find((p) => p.node.id === nodeId)
      if (!g || !g.bridged || !from) continue
      this.cross(g.island.group.id)
      routes.push({
        dest: gateway, source: g.island.buildings.get(nodeId)!, origin: 'internal', edge: true,
        share: gatewayRate > 0 ? clamp(rps / gatewayRate, 0.02, 1) : 0.1,
        path: [...this.outbound(g, from), ...this.ringArc(g.angle, 0), gateway.doorWorld().setY(GROUND)],
      })
    }
    return routes
  }

  /**
   * Shows or hides whole families of things. Traffic stops and its cars go; Messaging hides the boats, crates, pen and port board; Databases
   * and Workers hide those buildings, and the cars that were headed to or from them.
   */
  setLayers(state: LayerState): void {
    this.layers = state
    const hidden = new Set<Building>()
    for (const b of this.buildings.values()) {
      const shown = buildingShown(b.kind, state)
      b.root.visible = shown
      if (!shown) hidden.add(b)
    }
    this.cars.setEnabled(state.traffic)
    this.cars.setHidden(hidden)
    this.boats.setEnabled(state.messaging)
    for (const isl of this.islands) if (isl.harbour) isl.harbour.group.visible = state.messaging
    this.applyPortLine()
    this.overlay.visible = state.dependencies
  }

  /** Focuses the dependency arcs on one island or vendor (empty for none). */
  setDependencyFocus(id: string): void {
    this.overlay.setFocus(id)
  }

  /** Every island of the town (pillars and third parties, not the hub) by name, with the colour of its sign and where its middle is. */
  islandLabels(): IslandLabel[] {
    if (this.labelCache) return this.labelCache
    const make = (root: THREE.Object3D, outline: Outline, id: string, name: string, color: string, vendor: boolean): IslandLabel => {
      root.updateMatrixWorld(true)
      const step = Math.max(1, Math.floor(outline.points.length / 28))
      const coast: { x: number; z: number }[] = []
      for (let i = 0; i < outline.points.length; i += step) {
        const w = root.localToWorld(new THREE.Vector3(outline.points[i].x, 0, outline.points[i].y))
        coast.push({ x: w.x, z: w.z })
      }
      const len = Math.hypot(root.position.x, root.position.z) || 1
      return { id, name, color, vendor, x: root.position.x, z: root.position.z, code: vendor ? null : id.toUpperCase(), coast, outX: root.position.x / len, outZ: root.position.z / len }
    }
    const pillars = this.islands.map((i) => make(i.root, i.outline, i.group.id, i.group.displayName, i.group.color, false))
    const vendors = [...new Set(this.vendors.values())].map((v) => make(v.root, v.outline, v.id, v.name, VENDOR_COLOR, true))
    return (this.labelCache = [...pillars, ...vendors])
  }

  /** The island whose ground is under the point (x, z) of the world, or null for the sea, the hub and the airport. */
  islandAt(x: number, z: number): IslandLabel | null {
    const probe = new THREE.Vector3(x, 0, z)
    const hit = (root: THREE.Object3D, outline: Outline) => { const p = root.worldToLocal(probe.clone()); return outline.contains(p.x, p.z) }
    const label = (id: string) => this.islandLabels().find((l) => l.id === id) ?? null
    for (const i of this.islands) if (hit(i.root, i.outline)) return label(i.group.id)
    for (const v of new Set(this.vendors.values())) if (hit(v.root, v.outline)) return label(v.id)
    return null
  }

  /** The hit boxes of the buildings that are drawn: a building hidden by a layer cannot be hovered or clicked. */
  hitMeshes(): THREE.Mesh[] {
    return [...this.buildings.values()].filter((b) => b.root.visible).map((b) => b.hit)
  }

  /** What the layers show right now, as plain values. For tests. */
  inspectLayers(): { layers: LayerState; hiddenBuildings: string[]; cars: number; boats: number; boatsDrawn: boolean; harbours: boolean[]; overlay: boolean } {
    return {
      layers: this.layers,
      hiddenBuildings: [...this.buildings].filter(([, b]) => !b.root.visible).map(([id]) => id),
      cars: this.cars.count, boats: this.boats.count, boatsDrawn: this.boats.object.visible,
      harbours: this.islands.filter((i) => i.harbour).map((i) => i.harbour!.group.visible),
      overlay: this.overlay.visible,
    }
  }

  /**
   * The roads between the islands, as plain values: which islands have a bridge to the hub and which to the ring road, where the airport is joined,
   * and how many car routes drive over the hub's ground although neither end is a hub building. For tests.
   */
  inspectRoads(): { direct: boolean; hubBridges: string[]; ringBridges: string[]; airport: 'ring' | 'hub' | null; ringRoad: boolean; loopRadius: number; routesThroughHub: number; routes: number } {
    const hubNodeIds = new Set([...this.buildings].filter(([id]) => id.startsWith('hub.')).map(([id]) => id))
    const inHub = (p: THREE.Vector3) => this.hubOutline.contains(p.x, p.z)
    const sourceIsHub = (r: Route) => [...this.buildings].some(([id, b]) => b === r.source && hubNodeIds.has(id))
    const through = this.cars.routeList.filter((r) => !hubNodeIds.has(r.dest.id) && !sourceIsHub(r) && r.path.some(inHub)).length
    return {
      direct: this.direct,
      hubBridges: this.islands.filter((i) => i.links.bridge).map((i) => i.group.id),
      ringBridges: this.islands.filter((i) => i.backGateZ !== null).map((i) => i.group.id),
      airport: this.airportPath ? (this.direct ? 'ring' : 'hub') : null,
      ringRoad: this.loopR > 0,
      loopRadius: this.loopR,
      routesThroughHub: through,
      routes: this.cars.routeList.length,
    }
  }

  /** How traffic to and from hidden islands is shown: the mode, the cars that end at the hub plaza, and what each signpost says. For tests. */
  inspectEdge(): { mode: EdgeMode; plazaRoutes: { from: string; to: string }[]; signposts: { island: string; lines: string[] }[] } {
    return {
      mode: this.edge.mode,
      plazaRoutes: this.cars.routeList.filter((r) => r.edge).map((r) => ({ from: [...this.buildings].find(([, b]) => b === r.source)?.[0] ?? '', to: r.dest.id })),
      signposts: this.islands.filter((i) => i.signpost).map((i) => ({ island: i.group.id, lines: i.signpost!.text })),
    }
  }

  /** Counts a car route over an island's bridge. */
  private cross(islandId: string): void {
    this.crossings.set(islandId, (this.crossings.get(islandId) ?? 0) + 1)
  }

  /** What the camera should look at to show one building: its place in the world, how far back to stand, and `azimuth`, its front (the side of its door), so every way of going to a building arrives at the same side. */
  focusOf(id: string): { target: THREE.Vector3; distance: number; azimuth?: number; tall?: boolean } | null {
    const b = this.buildings.get(id)
    if (!b) return null
    b.root.updateWorldMatrix(true, false)
    // a tower taller than the buildings the camera was set for is looked at higher up and from further back, so its roof stays on the screen; anything shorter is framed as it always was
    const f = buildingFraming(b.standingHeight())
    const d = b.doorDirWorld()
    return { target: b.root.getWorldPosition(new THREE.Vector3()).setY(f.aim), distance: f.distance, azimuth: Math.atan2(d.x, d.z), tall: f.tall }
  }

  /** The side a building's door faces, as an azimuth (radians round the building) for the camera to stand on: its front. Null for a building that is not on screen. */
  frontOf(id: string): number | null {
    const b = this.buildings.get(id)
    if (!b) return null
    const d = b.doorDirWorld()
    return Math.atan2(d.x, d.z)
  }

  /**
   * Every pillar's island as a place for a scripted event to play: the coast, the buildings standing on it as boxes, which way is out to sea, and
   * where the island sits in the world. Read-only: nothing here changes the town.
   */
  eventSites(): EventSite[] {
    const out: EventSite[] = []
    const up = new THREE.Vector3(0, 1, 0)
    for (const isl of this.islands) {
      isl.root.updateWorldMatrix(true, true)
      const inv = new THREE.Matrix4().copy(isl.root.matrixWorld).invert()
      const blocks: Block[] = []
      const take = (id: string, o: THREE.Object3D, max: number): void => {
        const box = new THREE.Box3()
        const part = new THREE.Box3()
        o.traverse((c) => {
          const m = c as THREE.Mesh
          if (!m.isMesh || !m.visible || (m.material as THREE.Material | undefined)?.visible === false) return
          m.updateWorldMatrix(true, false)
          if (!m.geometry.boundingBox) m.geometry.computeBoundingBox()
          part.copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld).applyMatrix4(inv)
          box.union(part)
        })
        if (box.isEmpty()) return
        const cx = (box.min.x + box.max.x) / 2
        const cz = (box.min.z + box.max.z) / 2
        const hw = Math.min(max, Math.max(1.4, (box.max.x - box.min.x) / 2))
        const hd = Math.min(max, Math.max(1.4, (box.max.z - box.min.z) / 2))
        blocks.push({ id, x0: cx - hw, x1: cx + hw, z0: cz - hd, z1: cz + hd, h: Math.min(18, Math.max(2.5, box.max.y - GROUND)) })
      }
      for (const [id, b] of isl.buildings) take(id, b.root, 4.2)
      for (const [id, a] of isl.assets) take(id, a.root, 2.4)
      const world = isl.root.getWorldPosition(new THREE.Vector3())
      const away = new THREE.Vector3(world.x, 0, world.z).applyAxisAngle(up, -isl.root.rotation.y)
      const maxZ = isl.outline.points.reduce((m, p) => Math.max(m, p.y), -Infinity)
      out.push({
        source: {
          id: isl.group.id,
          name: isl.group.displayName,
          outline: isl.outline.points.map((p) => ({ x: p.x, z: p.y })),
          blocks,
          seaward: Math.atan2(away.x, away.z),
          gate: { x: 0, z: maxZ - 0.7 },
        },
        origin: new THREE.Vector3(world.x, world.y + GROUND, world.z),
        yaw: isl.root.rotation.y,
      })
    }
    return out
  }

  /** The round footprint of everything that stands in the sea (the pillars' islands, the third parties', the hub and the airport), for placing things beside the town. */
  footprints(): { x: number; z: number; r: number }[] {
    const reach = (pts: { x: number; y: number }[]): number => pts.reduce((m, p) => Math.max(m, Math.hypot(p.x, p.y)), 0)
    const at = (o: THREE.Object3D, r: number): { x: number; z: number; r: number } => {
      const p = o.getWorldPosition(new THREE.Vector3())
      return { x: p.x, z: p.z, r }
    }
    const out = [{ x: 0, z: 0, r: reach(this.hubOutline.points) }]
    for (const i of this.islands) out.push(at(i.root, reach(i.outline.points)))
    for (const v of new Set(this.vendors.values())) out.push(at(v.root, reach(v.outline.points)))
    if (this.airport) out.push(at(this.airport.root, reach(this.airport.outline.points)))
    return out
  }

  /** The same for a whole island, standing back far enough to show it. */
  /**
   * Where to stand to see a whole island. For a pillar's island (or a third party's) `azimuth` is its front: the side with its gate, name sign and pier, which
   * faces the hub (a third party's faces the ring road), so it is always seen from the same side whichever way the camera was looking. The hub and the airport
   * have no front: the camera keeps its side.
   */
  islandFocusOf(groupId: string): { target: THREE.Vector3; distance: number; azimuth?: number; tall?: boolean } | null {
    if (groupId === 'hub') return { target: new THREE.Vector3(0, 0, 0), distance: Math.max(this.hubGeo.rx, this.hubGeo.rz) * 2.6 }
    if (groupId === 'airport' && this.airport) return { target: this.airport.root.getWorldPosition(new THREE.Vector3()).setY(0), distance: this.airport.rx * 2.2 }
    // a pillar's island, or a third party's (the id of the vendor, or the shared island of its services)
    const isl = this.islands.find((i) => i.group.id === groupId) ?? [...new Set(this.vendors.values())].find((v) => v.id === groupId)
    if (!isl) return null
    let reach = 0
    for (const p of isl.outline.points) reach = Math.max(reach, Math.hypot(p.x, p.y))
    // local +z is the island's front (see buildIsland: the gate, sign and pier are on that side), so the camera stands that way from the island's middle
    // the tallest building on it: a tower over TALL_FROM raises what the camera looks at and backs it off a little, so the towers at the back are not cut off
    let tallest = 0
    for (const b of isl.buildings.values()) tallest = Math.max(tallest, b.standingHeight())
    const f = islandFraming(tallest, reach * 2.1)
    return { target: isl.root.getWorldPosition(new THREE.Vector3()).setY(f.aim), distance: f.distance, azimuth: isl.root.rotation.y }
  }

  /** Marks one building as selected, so its name board stays visible. */
  select(id: string | null): void {
    for (const b of this.buildings.values()) b.pinned = b.id === id
  }

  node(id: string): NodeSnapshot | null {
    return this.buildings.get(id)?.node ?? null
  }
}
