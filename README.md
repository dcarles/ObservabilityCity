# Observability City

A browser app that shows system health as a living, animated 3D town instead of a dashboard. Each group of systems (a pillar, a team, a domain: `groupLabel` in `town.yaml` picks the word) is an island, each system is a building, and what is going on shows in the town itself: floors for instances, lit windows for load, rooftop beacons for errors, cars for traffic.

**Status:** the demo towns run on fake data, and a live town reads real sources through adapter modules. It ships an Azure adapter today (Resource Graph, Log Analytics, Azure Monitor, Service Bus, Function jobs and Resource Health); other clouds and tools plug in through adapters (see [docs/write-an-adapter.md](docs/write-an-adapter.md)). The 3D town, the dashboard, the architecture diagram (its first level) and the wall screen all work; the sample town has the hub, 16 pillar islands and a Lost & found island, with messaging between them. Incidents from a live source and hosting are still to come. The plan is in [docs/](docs/observability-city-plan.md).

## What it looks like

The sample town (Galactic Credit) in each of the three themes: harbour town, space colony and works. The data, the layout and every signal are the same; only the look changes.

| Harbour town | Space colony | Works |
| --- | --- | --- |
| ![The harbour town theme](docs/screenshots/theme-harbour-town.png) | ![The space colony theme](docs/screenshots/theme-space.png) | ![The works theme](docs/screenshots/theme-factory.png) |

A bad day: an island with errors, the inspector open on a degraded API, and the effects listed in the Break things panel.

![A bad day with the inspector open](docs/screenshots/trouble-inspector.png)

The same town as a dashboard, for when you want the list rather than the picture.

![The dashboard view](docs/screenshots/dashboard.png)

And as an architecture diagram (`?view=architecture`): a box for each pillar, third party and shared system, a line for every call, live from the same data. Double-tap a pillar to look inside it, then a service to see its systems.

![The architecture view](docs/screenshots/architecture.png)

## What you need installed

| Tool | Version | Why |
| --- | --- | --- |
| [.NET SDK](https://dotnet.microsoft.com/download/dotnet/10.0) | **10.0** (LTS; the .NET 10 SDK includes the runtime) | Backend and the Aspire app host |
| [Node.js](https://nodejs.org) | **26 LTS** (includes npm) | The browser app (Vite) |
| A browser with WebGL | Any current Chrome, Edge, Firefox or Safari | The 3D town |
| Git | Any | To clone |

**You do not need Docker, Docker Desktop, Rancher or any container tool.** The app keeps its history as plain files in the town folder, so nothing runs in a container. The .NET Aspire dashboard that opens with the app runs as a normal process.

On Windows: `winget install Microsoft.DotNet.SDK.10` and `winget install OpenJS.NodeJS.LTS`, then open a new terminal.

Check what you have:

```
dotnet --list-sdks     # should include 10.0.x
node --version         # v26
```

## Run it

```
git clone https://github.com/dcarles/ObservabilityCity.git
cd ObservabilityCity
cd frontend && npm install && cd ..   # once, and again after pulling dependency changes
dotnet run --project backend/src/ObservabilityCity.AppHost
```

The first run downloads NuGet packages, so give it a minute. Stop it with Ctrl+C. When it is up:

- **The town:** http://localhost:5173
- **Aspire dashboard** (logs, traces, resource status): http://localhost:15180

In Visual Studio or Rider you can instead set `ObservabilityCity.AppHost` as the startup project and press F5.

### Without Aspire

Two terminals, if you prefer:

```
dotnet run --project backend/src/ObservabilityCity.Host     # backend on http://localhost:5080
cd frontend && npm run dev                                  # town on http://localhost:5173
```

The browser app proxies `/api` and `/hubs` to the backend, so there is nothing to configure.

## Try it

Hover a building for its numbers. Drag to orbit, scroll to zoom, right-drag to pan, **Home** (or the `H` key) frames the whole town. Click a building, or pick one in the search box (press `/` to focus it), and the camera glides to it and keeps its name board readable. Search also finds islands, and a click on an island's ground (or the airport's) glides to the whole island. Any drag cancels a glide.

### Demo and live towns

`mode` in `town.yaml` is read once, when the server starts. A town with `mode: demo` gets the fake source, `/api/fake/*`, the Break things panel and the story bar, and the top bar says "Live (demo data)". A town with no `mode`, or `mode: live`, gets none of them: `/api/fake` answers 404, the panel and story bar are not drawn, and the top bar says "Live". Every town in `shared-test-data` that uses the fake source says `mode: demo`.

### Go back in time

A live town (not the demo town) saves its snapshots, and the clock button in the top bar takes the town back: pick a quick time, a date, or click the strip, then play it at 1x to 60x. Each jump plays a short time-machine animation (a time car or a police-box time cabin, picked at random; the Dashboard and Architecture views use a plain overlay). Gaps are rebuilt from the cloud while you look at an environment, and the Logs tab follows the time you are looking at. 

| ![The time car going back in time](docs/screenshots/time-travel-car.png) | ![The time cabin in space](docs/screenshots/time-travel-cabin.png) |
| --- | --- |

The settings are `History:*` below; how it works is in [docs/how-it-fits-together.md](docs/how-it-fits-together.md).

### Break things

The **Break things** panel on the left breaks the fake town on purpose. Pick a scenario (Traffic spike, Slow, Errors, Sick instances, High CPU, High memory, DB saturated, Tenant DB throttled, Queue backs up, Dead letters, Down, Go quiet, or an incident from Sev 1 storm to Sev 4 clouds), then click a building in the town, or search for a target (the whole town, an island, a building or a third party). The search works the other way round too: choose the target, then the scenario. Esc lets go of a scenario that is waiting.

Every effect shows as a chip with a slider for how strong it is and a cross to clear it. Effects stack. **Reset** clears them all, stops the story and sets the day back to its usual length. **Calm** freezes the noise and the daily cycle. **A day takes** speeds the daily traffic cycle up (2 min, 30 s or 10 s): traffic is busiest mid-afternoon and quietest at night, and services add floors at the peak and drop them again.

### Stories

The **story bar** at the bottom plays a story: the same effects, on a timeline, with a caption for each step and a camera that glides to what the step is about. Pick a story to start it. Play and pause, a speed button (0.5x to 8x), and a scrub bar with a tick for every step; scrubbing sets the town to exactly how it is at that second, forwards or back. Effects a story has in force show in the panel as blue "story" chips. A town ships its stories in `stories/*.yaml` beside its other config (see `config/galactic-credit/stories/`); the editor schema is `schema/story.schema.json`.

```yaml
# yaml-language-server: $schema=../schema/story.schema.json
name: The card network goes down
length: 75                         # seconds; optional
steps:
  - at: 0                          # seconds from the start
    caption: A normal afternoon.
    camera: pay                    # a system, third party or island to glide to
  - at: 6
    ramp:                          # grows from one strength to another, then holds
      - { target: ext.card-network, kind: Errors, from: 0.1, to: 0.8, over: 14 }
  - at: 20
    apply:                         # starts and stays until cleared
      - { target: ext.card-network, kind: Down }
  - at: 48
    clear:                         # by target, by kind, or { all: true }
      - { target: ext.card-network }
```

A story with problems is skipped and reported when the server starts. The same controls are on `/api/fake`: `GET /stories`, `GET /story`, `POST /story/play|pause|resume|stop|seek|speed`, `PUT /effects/{id}` for the strength and `POST /day` for the length of a day.

### Demo trouble from a script

`scripts/trouble.ps1` pokes the fake source with ready-made trouble (PowerShell 5.1 or 7, backend running on http://localhost:5080):

```
./scripts/trouble.ps1 list                  # the presets
./scripts/trouble.ps1 high-cpu dlq-buildup  # presets stack
./scripts/trouble.ps1 bad-day               # errors, slowness, dead letters and a throttled DB across Payments and Core Ledger
./scripts/trouble.ps1 pier-backlog pier-dlq # a backlog and dead letters on the worker-only pillar's pier; the top-bar DLQ chip turns red
./scripts/trouble.ps1 rain vendor-down      # incident weather over Payments, a third party offline
./scripts/trouble.ps1 raw ldg.ledger-api Errors 0.5
./scripts/trouble.ps1 reset                 # back to a calm baseline
```

`scripts/trouble.http` has the same calls for VS Code, Visual Studio or Rider. Both use real Galactic Credit ids, so they only fit that town; edit the targets for another.

How to read the town, as built so far:

| You see | It means |
| --- | --- |
| Number of floors | One floor for each instance, up to 20 floors (21 or more instances look the same as 20) |
| Lit windows | Lights switch on floor by floor from the ground up. Apps and workers: the higher of CPU and memory. Databases: share of provisioned capacity used (capacity %, for example request units on Cosmos DB or consumed capacity on DynamoDB) |
| Dark, cracked floors and an amber plaque | Unhealthy instances ("5/10 healthy") |
| Rooftop beacon: green, amber, red (red pulses) | Errors, throttling or resource pressure against the system's own thresholds. Amber is a warning (including high CPU, memory or database utilisation), red means errors or throttled requests |
| Factory (workers) and storage units (databases) | Workers are yellow-brick factories with a FACTORY sign and roof chimneys, databases are storage buildings with a STORAGE sign, both next to the API office. Chimney smoke thickens as CPU or memory climbs. Storage doors light up with database utilisation |
| Meter bars on the name board | Apps and workers show CPU and memory. Databases show capacity used (capacity %) and the share of throttled requests. An ERR bar shows the failure share (5xx, timeouts and unhandled exceptions; 4xx are not failures and 429 counts as throttling) and a line shows latency against the SLA. Workers also show queue depth and oldest message, and dead letters. Each bar turns amber then red against its thresholds |
| Lowered barrier gate at a database | Requests are being throttled |
| Cars on the streets | Requests, drawn as a sample, not a count (at 200 requests a second only a few cars are shown, so more cars means more requests, not an exact number). Blue sedans are internal calls, yellow taxis external ones, all the same size. Cars never touch: in a lane each brakes for the car ahead, and at crossings a car keeps out of any older car's path |
| Service lane beside a building, with cars waiting | Each building has a lane that holds five cars (three beside the spine, where it is shorter). Time at the door is the latency, so a slow system builds a queue. Over the SLA the queued cars blink amber hazard lights, a "!" bubble honks over the lane and the name board shows latency against the SLA. When the lane is full no more cars appear for that building, so nothing turns round and the road stays clear. A "+N waiting" marker then shows the requests in flight (request rate times about half of latency) that the lane has no room to draw. A served car drives into the building |
| Car with a red flag on its roof | A failed request. It is turned away at the door and drives back the way it came. Its colour stays blue or yellow. This is the only time a car turns round |
| Cars between buildings on one island | Calls between systems of the same pillar. A car runs only along a link declared in the pillar file (`calls: [pillar.system, ...]`). A callee's rate is shared evenly among its declared callers until a source reports each link's own rate, and a system with no declared caller sees no such traffic |
| API, worker and database side by side | One service. Systems that share a `service` in the registry stand next to each other on one pad, with their fronts toward the road. Pads sit on a grid, so every building's front is visible from the road side. A small island has two pads a row, one each side of the main road; a bigger one has four, six or eight, whichever makes the smallest island for its pads, so it grows wider as well as longer |
| Name board above a building | System name and "N/M healthy". Fades out when the camera is far away, except for troubled buildings |
| Bridges | One road bridge from the hub's plaza to an island's gate, for an island that has an API or a call link over its coast (to a hub database or cache, through the gateway, or into it from another island). In a hub-and-spoke town all sync traffic between islands goes through the hub. An island with neither has no bridge, and no car drives to it |
| Islands on a ring round the hub, a few further out | Groups, in the order of `islands` in `town.yaml`. `ringCapacity` (default 12, 6 to 18) fit on the first ring, the rest stand in a staggered second ring with their bridges passing between first-ring islands. Two rings only, so at most (ringCapacity x 2) - 1 islands. The airport takes the second ring's north slot. A ring road circles the town, with third-party vendors outside it. The hub grows with the number of islands |
| Island with a heap of boxes and bins by the gate | Lost & found: an optional island, id `lost-found`, for systems you declare that no team owns. It always stands last |
| Pier with crates, only on an island with messaging | Where messaging boats dock, for an island that publishes a topic or has a worker that subscribes to one. The board reads PIER, the topics it publishes and the subscriptions it reads. Messages waiting pile up as crates on the quay with a "waiting N, oldest" sign. Dead letters sit in a pen of broken crates with a "DLQ N" badge and a sweeping red light. |
| The message broker's port on the hub | The broker's one billboard shows its name (Service Bus, Kafka, ...) and health, and a last line with the town's topics, subscriptions and piers (only when something is configured). The top bar's DLQ chip shows the town-wide dead-letter total; each island shows its own pen. A hub may hold several brokers (and several gateways, egresses and databases), each its own building; each island still has one quay and one pier, and its messages, crates and dead letters add up over every broker, since a topic belongs to an island and never to a broker. The airport shows all gateways together |
| Boats between hub quays and piers | Asynchronous messaging, to piers only. Busier queues send more boats, smaller than before, and the crates on a boat show how loaded it is. Bridges are synchronous calls, boats are asynchronous ones. Boats sail only on open water: each island has a quay on the hub in the water gap beside its bridge, and lanes are found around land and bridges |
| "Closed for repairs" sign and a blackout | The system is down |
| Grey building | No fresh data. Never shown as healthy |

## How it fits together

```
backend/                           .NET solution (ObservabilityCity.slnx)
  src/ObservabilityCity.Contracts    Snapshot records: the source of truth for the wire format
  src/ObservabilityCity.Core         registry loader, source interface, snapshot builder and rules
  src/ObservabilityCity.Adapters.Azure the azure adapter module: Azure logins and source kinds; the host loads it from `adapters/azure`, it does not reference it
  src/ObservabilityCity.Adapters.Fake  the fake source: noise, daily cycle, autoscaling, scenario effects
  src/ObservabilityCity.Host         ASP.NET Core: /api/snapshot/latest, SignalR hub /hubs/town, /api/fake
  src/ObservabilityCity.AppHost      .NET Aspire: starts the host and the frontend together
  tests/ObservabilityCity.Tests      xunit v3 tests (Microsoft Testing Platform)
  tools/ObservabilityCity.Validate   registry checker
frontend/                          Vite + TypeScript + three.js browser app (see docs/frontend-stack.md and docs/how-it-fits-together.md)
  src/                               app code
  tests/unit/                        Vitest unit tests
  tests/e2e/                         Playwright browser tests
config/galactic-credit/            registry (YAML): town, defaults, hub, pillars, schemas, fake-data baselines
contracts/openapi.json             generated from the C# records
shared-test-data/                  fixtures used by both sides: registries, golden snapshots, layout golden
docs/                              plan, connect-your-company runbook, config reference (every key of every config file), write-an-adapter guide
templates/adapter/                 a working source adapter to copy into extensions/
extensions/                        a company fork's own code (empty upstream)
AGENTS.md, .github/copilot-instructions.md   instructions for coding assistants
```

Data flows one way: a source writes readings, the snapshot builder joins them with the registry and applies the rules (stale is never green, down beats degraded), and a snapshot is built every two seconds and sent over SignalR when it changed, and at least every 15 seconds. The browser invents all motion from the numbers in the snapshot. It never knows which source produced them, so a live adapter stands in for the fake one without touching the town.

### The contract

`contracts/openapi.json` (ASP.NET Core's built-in OpenAPI generator) and `frontend/src/contracts.ts` (`frontend/scripts/openapi-to-ts.mjs`) are generated from the C# `Snapshot` records. After changing a record:

```
cd frontend && npm run gen:contracts
```

CI runs `npm run check:contracts` and fails if the generated files are out of date, so the two sides cannot drift.

### Tests

```
dotnet test --solution backend/ObservabilityCity.slnx  # registry, resilient loading, validator, rules, fake source, 23- and 35-island backend load, golden fixtures
cd frontend && npm test          # visual rules, snapshot guard, island layout (including 24 uneven islands), golden fixtures
cd frontend && npm run e2e       # browser scenarios on a small town (break things, check the town, calm it down), then every other e2e suite except the slow ones below
cd frontend && npm run e2e:links # the link rules alone: pier, bridge and buildings follow real links
cd frontend && npm run e2e:tenants # environments, tenant yards, tenant traffic and service groups, on a town with three environments
cd frontend && npm run e2e:ui      # top bar, island filter, layers, inspector drawer, legend, Day/Dusk
cd frontend && npm run e2e:direct  # signposts for hidden islands in a town without a hub
cd frontend && npm run e2e:slow  # 23- and 35-island stress towns, the full sample town with screenshots, and all three themes on a bad day (a few minutes)
dotnet run --project backend/tools/ObservabilityCity.Validate -- --all   # check every registry folder in the repo
dotnet run --project backend/tools/ObservabilityCity.Validate -- --sources config/<town>   # probe each configured source with its own login (see docs/connect-your-company.md)
```

A test registry that shows a validator rule on purpose (for example an island that stands alone) lists the warning under `expectedWarnings` in its `town.yaml`, as `{ rule: standalone, file: groups/sta.yaml }` (or `pillars/`, in a town that keeps the older folder name). The warning then stays out of the report and the pull request comment, and an expected warning that stops appearing is an error, so the rule is still proven.

To refresh the golden fixtures (calm town, a bad day across several islands, and the editor schemas) after an intended change: `UPDATE_GOLDEN=1 dotnet test --solution backend/ObservabilityCity.slnx`. The island layout golden is refreshed with `cd frontend && UPDATE_GOLDEN=1 npm test`.

**Browser tests** (`frontend/tests/e2e/`, Playwright) start the real backend with the fake source and the real page, steer the fake source through `/api/fake/effects`, and read the scene's state through `window.city` (beacon colour, dark floors, closed sign, queue warning, crates, dead-letter light) instead of pixels. With `?test=1` the page draws nothing on its own and time moves only when a test calls `city.step(seconds)`, so tests do not depend on a GPU. The first run needs the browser: `cd frontend && npx playwright install chromium` (once, and again when the Playwright version changes). Set `E2E_NO_BUILD=1` once the backend is built in Release.

**Registry checks** (`backend/tools/ObservabilityCity.Validate`) go beyond what loading needs. Errors fail CI, warnings are listed and do not:

| Rule | Severity |
| --- | --- |
| Format, ids, roles, calls and layout entries that point nowhere, aliases | error |
| Every pillar is in the `islands` list of `town.yaml` (Lost & found excepted); a leftover `layout.yaml` is refused with the fix | error |
| In a hub-and-spoke town, a pillar does not call another pillar directly; it goes through the hub | error |
| Outside callers reach only systems marked `external` | error |
| Thresholds make sense: ranges, and amber below red, also after the defaults are applied | error |
| Colours are hex, pillars have a display name, the hub holds only gateways, brokers, egresses and databases (several of each may stand there) | error |
| `fake.yaml` names real systems and its numbers make sense | error |
| A town with `fake.yaml` or a `stories/` folder says `mode: demo` in `town.yaml`, and `mode` is `demo` or `live` | error |
| A worker has a database, a system has a caller, no `islands` list in `town.yaml`, a database with no `engine` once the town lists its `databaseEngines`, an empty pillar, an island that stands alone (no API, messaging or call links) | warning |
| Messaging: a topic listed by its service names a service of the pillar, a topic listed by name names a service of the pillar or none, a topic name is unique in the town (also against the names the templates make), subscriptions name an existing topic and a worker of the same pillar, no duplicates | error |

On a pull request the check writes annotations on the files and posts one comment listing every finding with file and line (the same comment is updated on each push).

**A broken pillar file does not stop the town.** The running app skips a pillar file with problems and draws its island as a *config error* island (a board saying what is wrong), drops call links that point nowhere, and lists everything it worked around in a small panel under the top bar. The registry folder is watched: a reload that fails keeps the last good registry and says so in the panel. If `town.yaml`, `defaults.yaml`, `hub.yaml` or `third-parties.yaml` is unreadable at start-up the app does not start, since there is nothing to show. The page also refuses a snapshot it cannot draw and keeps the last good town.

**Dependencies.** Dependabot opens one pull request a week (Mondays) for each of npm, NuGet and GitHub Actions that holds all the minor and patch updates, and one pull request for each major update (`.github/dependabot.yml`).

**Pull request checks.** `.github/workflows/ci.yml` runs side by side the backend tests, the frontend tests and build, the registry checks and the UI scenarios (spread over five jobs, one per group of browser suites) and a final job called `PR checks` that passes when none of them failed. A first job, `What changed` (`.github/scripts/changed-areas.mjs`), skips the jobs a pull request does not need: documents run no tests (the few the backend tests read run the backend tests only), and a change inside `frontend/` skips the backend tests. Anything it does not recognise, and every push to `main`, runs everything. `.github/workflows/slow.yml` runs the stress towns, the full sample town and all three themes (a pull request runs only the harbour theme) on merge to main and every night.

To make it required on `main`: GitHub, Settings, Branches, Add branch protection rule (or Rulesets, New branch ruleset), branch name pattern `main`, tick *Require a pull request before merging* and *Require status checks to pass before merging*, search for and add **PR checks**, save. Run CI once first, or the check name will not be offered in the search.

### The registry

One folder describes a town. The sample is `config/galactic-credit/`:

| File | What it holds |
| --- | --- |
| `town.yaml` | Name, what an island is called (`groupLabel`, used for the word in every part of the interface; in file and key names a group is `group`, the neutral word, or `pillar`, its older name, and both read the same), topology, `mode` (`demo` or `live`; left out means `live`), `islands` (the order of the islands round the hub: unlisted pillars follow, Lost & found is always last), `ringCapacity`, `databaseEngines` (the engines your databases run on, each one of the fixed database types, see below), `trafficDensity`, `messaging` (`topicTemplate`, `hubTopicTemplate`; the templates only name topics listed by their service), `labels`, `wall` (the wall tour's timings and light) and `expectedWarnings`. Every key is in [docs/config-reference.md](docs/config-reference.md) |
| `defaults.yaml` | App-wide defaults per role (SLA, error, resource, throttle and backlog thresholds) |
| `hub.yaml` | The shared resources in the middle (for example a gateway and a broker; several of a kind are allowed, each its own building), the hub's `messaging` topics, and the outside callers (`externalCallers`, each lists the external systems it reaches) |
| `groups/<code>.yaml` | One island: its id (`group:`), its systems, `calls` links, per-role `defaults`, and its `messaging` (topics it publishes, topics its workers consume). `pillars/` and `pillar:` are the older names and read the same: Galactic Credit keeps them, Droid Shop uses the new ones. A town has one of the two folders, and a file sets one of the two keys |
| `groups/lost-found.yaml` | Optional: the island for systems you declare that no team owns. It always stands last |
| `environments/<id>.yaml` | One file per environment (`dev`, `staging`, `prod`): its tenants, its sources and what it leaves out. Optional: a town without them has one environment, `demo` |
| `fake.yaml` | Baseline numbers for the fake source only |

**Database engines.** A town lists the engines its databases run on in `town.yaml`, each one of eight fixed types (relational, document, key-value, wide-column, graph, time-series, analytical, vector):

```yaml
databaseEngines:
  cosmos:    { name: Cosmos DB,  type: document }
  sqlserver: { name: SQL Server, type: relational }
```

A database (`role: db`) then says `engine: cosmos` and shows "Cosmos DB" with its type, Document, as a badge in the inspector, in the tooltip, on the service card and next to its type in the dashboard. An engine outside the list is an error with a "did you mean", so teams cannot spell one engine two ways. A database with no `engine` shows no label.

Settings cascade: system, then the pillar's `defaults`, then `defaults.yaml`, then built-in values.

**Messaging and links.** Connectors follow real links only, and the registry is where the links are declared:

```yaml
messaging:
  topics:
    - payments                                          # a service: publishes payments.events (with topicTemplate "{service}.events")
    - { topic: refunds.issued, service: refunds }       # a topic by its own name, and the service that publishes it
    - { topic: refunds.reversed, service: refunds }     # a service can publish several
    - { topic: payments.audit }                         # a topic of the pillar as a whole, no service
  subscriptions:                           # a worker of this pillar reads a topic
    - { topic: screening.events, consumer: pay.payments-worker }        # another pillar's topic, directly
    - { topic: orders-events, consumer: pay.refunds-worker }            # a topic of the hub
```

| Island has | Gets |
| --- | --- |
| A topic, or a worker with a subscription | A pier, its board, and boats from the broker's port. Only a subscribing worker has a queue and a dead-letter queue |
| An API, or a call link over its coast (a call to a hub database or cache, `gatewayCalls`, or a call into it) | A bridge to the hub, and cars |
| Neither | Nothing connects it: it stands alone and the registry warns about it |
| No database, or no worker | No storage unit, or no factory: buildings exist only for roles the island has |

A topic is listed in one of two ways. A plain entry is a service, and `messaging.topicTemplate` in `town.yaml` names its topic (`hubTopicTemplate` for the hub; both `{service}` when left out). Galactic Credit uses `{pillar}-{service}-outbox`, Droid Shop `{service}.events`. A block, `{ topic: orders.created, service: orders }`, gives the topic its own name, so topics named after events, or several for one service, fit too; leave `service` out for a topic of the pillar as a whole. The file that lists a topic owns it: piers and boats never read an owner from a name. A topic name is unique in the town. A template is needed only while a file lists a topic by its service, and then it must contain `{service}`.

The loader checks everything and reports all problems at once, each with its file name. Ids must be `pillar.system` (the prefix matches the file, lowercase kebab-case, unique in the town). A misspelt key, role, call target, island or database engine gets a suggestion, for example `'aa.ledger-api' calls 'aa.ledger-dbb', which is not in this town. Did you mean 'aa.ledger-db'?`. When a system is renamed, keep its old id under `aliases: [old.id]` and files that still use it keep working.

**Editor help.** Each YAML file starts with a `# yaml-language-server: $schema=...` line, so an editor with the YAML extension (VS Code: Red Hat YAML) completes keys and roles and checks them as you type. `calls` and the `islands` list complete from the town's real ids, which live in `schema/system-ids.schema.json`. After adding systems, refresh it:

```
dotnet run --project backend/src/ObservabilityCity.Host -- --write-schema
```

A test fails if the committed schema files are out of date.

**Environments, tenants and services.** Pillar and system files are shared by every environment; an environment file only says what differs:

```yaml
# environments/staging.yaml
name: Staging
order: 2                                  # position in the picker
default: false                            # at most one environment is the default (shown when the address has no ?env=); with none, the first by order
sources:                                  # named sources: signals read metrics, messaging (backlog, dead letters) and jobs unless told otherwise; incidents is reserved, and no live adapter reads it yet
  metrics: { kind: fake }
  incidents: { kind: fake }
# A live environment can name its own sources, a login and a source for each signal (Azure adapter example; see docs/connect-your-company.md):
#   credentials: { reader: { kind: service-principal, tenantId: ..., clientId: ..., clientSecretEnv: READER_SECRET } }
#   sources: { telemetry: { kind: loganalytics, connection: ..., pollSeconds: 60, timeoutSeconds: 20, credential: reader } }
#   signals: { requests: telemetry, errors: telemetry, latency: telemetry, instances: none }
exclude: [lost-found.batch-gateway-api]   # systems that do not exist here, with the calls and links that hang on them
tenants:
  - { id: acme-bank, name: Acme Bank, kind: customer }
  - { id: smoke-stg, name: Smoke, kind: test }
fake: { undeclaredTenants: [zeta-trading] }   # fake source only: a tenant that shows up in the readings without being listed
```

- One backend serves every environment, each with its own snapshot stream. The page asks for one with `?env=staging` (nothing asked gets the default; a name that does not exist shows an empty town and a note, never another environment). The environment name in the top bar is a dropdown of every environment; picking one reloads the page for it. The fake-source calls take `?env=` too.
- A database with `tenantPattern: "merchant-{tenant}-db"` has a database for each tenant. It is drawn as a storage yard with a unit for each tenant (height is how much of its capacity it uses, colour is its state) and a sign, "N tenants, M throttled". A tenant found in the readings but not on the list is a purple unit marked "?". Test tenants are paler and striped, and their trouble is amber at worst: it never turns the store or its service red. The store itself shows the worst of its customers.
- Cars carry the tenant their request is for. The tenant dropdown in the top bar lists tenants by display name with the id beside it, in groups (customers, test tenants, unknown ones), with a search box (name or id), a tick box for each tenant and a dot on any tenant in trouble. Tick one or more to follow them: the other units dim and only their cars are drawn. *Hide test tenants* is a switch in the same list.
- A service is the systems that share a `service:` name, on one pad wherever they stand in the file (more than three take more pads). A low sign in front of the pad names it and shows its worst state; click the sign or the hedge to open the service's panel. A system with no service stands on a pad of its own. The validator warns when one service is split across pillars.

### The top bar, the drawer and the legend

- **Top bar:** the town name; dropdowns for the environment, tenants, islands, layers and theme; a search box (`/`); the totals (requests per second, errors, latency, dead letters, degraded, down, no data, incidents); the connection state; Day/Dusk, the legend (`?`) and Home. On a narrow window the bar wraps to more rows and the panels start below it.
- **Totals follow what you look at.** With the island filter on they count only the islands on screen (and the third parties a visible island calls). With tenants followed, requests per second are those tenants' share and degraded/down follow their own databases; errors, latency, dead letters and incidents are not split by tenant, and the tooltips say so.
- **The airport:** hovering it shows the arrivals in req/s, the callers' names when the outside traffic is not measured, and the traffic inside the town. A vendor's sign shows its req/s from our calls to it, even when the vendor has no source of its own.
- **Cars:** click a car for a card with where the request came from and where it goes, as the short names (`group.service`, the group id and the service's `serviceCode`, or its `service` name when it has no code; a car from the airport side says `outside`), the full names, and whether it fails; its road is drawn and a blue and a green ring mark the two buildings. Click the car again, or anywhere else, to let go; nothing shows on hover, because many cars made it noisy. Close to the town (the camera under 200 metres) the thirty cars nearest the middle of the view also carry a small `from → to` sign; from the air no sign shows, so a busy town stays readable (`carSigns.ts`, `scene/carLabel.ts`).
- **Top calls:** in an environment whose `loganalytics` source has a `routesQuery`, an API's drawer lists its five busiest calls (method, route, req/s and failed share) and how its requests divide by method, and hovering an island's sign adds the island's three busiest calls and its method split (`routesModel.ts`). Without the query nothing is shown; the demo towns make theirs up.
- **Island names:** hovering an island's ground (not a building) shows its name in the tooltip; zoomed out, a name sign stands beside every island and third-party island, on the outer side (away from the hub) where there is open sea, and fades away as the camera comes close. A sign never covers another island or sign: if its place is taken it goes above the island, then shrinks to the pillar's short code (its id), and stays hidden when nothing fits (`islandLabels.ts`, `islandSignPlacement.ts`). Each pillar and third-party island also has a health border round its coast: green when every building is green, amber when any is amber, red when any is red (grey buildings do not count), with a glow outside it; by day it takes deeper colours and the beacon glow is painted as colour instead of added light, so both read on bright ground.
- **Island filter** (`?islands=ldg,pay`, or the Islands dropdown): the backend sends a town with only those islands and the hub, so it also counts only what is on screen. In a hub-and-spoke town a call to a hidden island ends at the hub plaza, and a call from one starts there. In a town whose islands call each other directly, an island with traffic to or from a hidden island gets a signpost naming it. A third party's island can be chosen in the same dropdown (under "Third parties"): it then shows even when no chosen island calls it, and one that is left out is listed as hidden (`view.hidden[].vendor`). An id the town does not have is ignored and the page says so. Over SignalR the choice is `?islands=` on connect and the `SetIslands` hub method after; `GET /api/snapshot/latest?env=&islands=` does the same over HTTP.
- **Layers** (`?hide=traffic,messaging`, `?show=dependencies`): Traffic (hides the cars), Messaging (hides the boats) and Dependencies (off until shown). Nothing else is hidden: databases, workers, harbours, the dead-letter pen and the broker's counts line are always drawn. An old `?hide=databases` or `?hide=workers` is ignored.
- **Inspector drawer:** click a building, pick it in the search or a counter list, or follow a link. Overview (key numbers, and in words why it is not healthy, tenants, open incidents), Links (who it calls and who calls it, through the gateway or not, messaging; a link to something the island filter hides is marked and does not open), Logs (four sub-tabs with counts, read once when the tab opens, with a Refresh button above them: 5xx requests, slow requests, warnings and errors, exceptions; repeats grouped with a count, newest first, and the 5xx and exceptions headers can carry links to the logging store's own search, already filtered; logs never decide the colours) and Config (each setting with the file layer it comes from). Behind it: `GET /api/systems/{id}?env=` and `GET /api/systems/{id}/logs?env=`. Esc, the cross or a click on the sea closes it.
- **Legend:** the `?` button opens a card saying what each thing means; the first visit from a browser opens it by itself.
- **Day and Dusk** (`?light=day|dusk`, remembered per browser) and the **theme picker** (`?theme=harbour-town|space|factory`, remembered per browser, the address wins). A theme replaces the buildings, the ground and water, the bridges and piers, the cars and boats, the sky and the wording of the legend; the data, the layout and every signal stay the same. Choosing another theme loads the page again, as a different town does.

### Two towns, quality levels and the wall screen

- **Two sample towns.** The server runs every folder in `config/` that has a `town.yaml`: Galactic Credit (hub-and-spoke, with two gateways, two brokers (Service Bus and an event-streaming broker) and two shared databases on the hub, topics named `{pillar}-{service}-outbox`) and Droid Shop (Kafka, islands call each other directly, topics named `{service}.events`, a secrets store, a config store and a media bucket as basic buildings, a payment gateway, a courier and a push service as third parties, and a flash-sale story). `?town=droid-shop` picks one (nothing asked gets the default); the town name in the top bar becomes a dropdown when there is more than one, and switching drops the environment, islands and tenants of the old town. A town the server does not have shows an empty page with a note. `GET /api/towns` lists them; every other call takes `?town=` as well. The port's sign and billboard carry the broker's own name (KAFKA, SERVICE BUS); a hub with several brokers, like Galactic Credit's, reads MESSAGING there, and each broker building keeps its own name.
- **Direct towns** (`topology: direct`): nothing goes through the central island. It holds the shared resources (the broker, a shared database) and has a spoke only to the islands that really call them. Islands reach each other over the outer ring road: each has a bridge from its back gate, and a call between teams drives out of one back gate, round the ring and in at the other. The airport and the third parties are on the ring road too, so outside callers arrive there. A hub-and-spoke town (`topology: hub-and-spoke`) is drawn as before.
- **Quality** (top bar list, or `?quality=high|medium|low`, remembered per browser): High is full resolution with shadows every frame and all the traffic; Medium draws fewer pixels, refreshes shadows a few times a second and sends 70% of the traffic; Low has no shadows, normal resolution and 40% of the traffic. The page still steps down by itself unless a level was chosen.
- **Dusk** has lit windows on every building (one shared glow, so it costs nothing extra) and a low sun.
- **Wall screen** (`?wall=1`): no bar or panels, Dusk by default, Medium quality, and a big status strip that is always on (headline, town name, requests per second, errors, latency, dead letters, a caption). The camera tours by itself: with trouble, it opens with an overview (the whole town for 3 seconds, `&overview=` seconds, 0 for none, then each pillar island from its front for 3 seconds each, `&overviewIsland=` seconds), then goes through the trouble, incidents first, then what is down, then what is degraded, holding on each for 20 seconds (`&hold=` seconds) with a caption, each system seen from the side of its door (a tall building is stood back so its roof stays above the strip), and comes back to the overview after the last one. The headline shows in red how many systems have dead letters ("2 DEGRADED / 3 with DLQ"); when all is well it runs a showcase loop (the whole town, the hub, each island in order, the busiest services, the hub again) and says "All systems healthy, N h since last incident". New trouble cuts straight to it with a red pulse; when it clears the strip says "Resolved" in green. `&islands=chk,shp` makes a view for one team, `&quality=low` lowers the load, `&light=day` overrides Dusk, `&retry=` sets the seconds between tries to open the live socket again. A wall that loses the backend polls and reconnects by itself.
  - **The Wall button** (in the town's top bar and the dashboard's menu) turns a normal page into a wall without touching the address: it remembers "wall on" in this browser (`oc.wall`) and opens the page again as a wall, so a reload or a new tab stays a wall. When the top bar is too full for its buttons, Wall, Dashboard and Day/Dusk move into a "⋯" menu, so Wall is always reachable. A browser only goes full screen after a click, so a wall that is not full screen offers a "Click for full screen" chip for a few seconds.
  - **Leaving a wall**: Esc, the "Exit wall" chip (hidden until the mouse moves), or leaving full screen. All three forget the setting. `?wall=0` in the address also turns it off and forgets it.
  - **The wall dashboard** (`?wall=1&view=dashboard`, or the Wall button on the dashboard): the same dashboard with the menu gone and the text scaled up for a TV, the same status strip, frozen-feed warning and reconnecting. The tour is the town wall's own (an overview, then trouble, then a showcase loop when all is well), but it opens one pillar at a time and brings the service to the middle of the screen with a highlight. Its overview is the closed pillar list for `&overview=` seconds, then each pillar opened in turn for `&overviewIsland=` seconds.

### Performance

The sample town has 17 islands, about 110 buildings and up to 420 cars. Roads, lamps, props, bridges and quays are merged into a few meshes per island (about 4,700 draw calls instead of 8,900), and so are the fixed props of every building (the 15-island test town went from 771 to 615 draw calls); only what a model moves, such as smoke, clock hands, cranes and dishes, keeps its own mesh. If a frame takes more than 33 ms on average, quality steps down by itself, once per step and never back up: first shadows refresh a few times a second and at a lower resolution, then they turn off, and a note says so. Add `?quality=high` (or `medium`, `low`) to the address to pin a level and turn the automatic step off.

### Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `Registry:Path` | none | Run only this one folder, as the single town |
| `Registry:Towns:0` ... | none | Town folders to run as well as the ones found (every `config/*/town.yaml`, unless `Registry:Path` is set) |
| `Registry:DefaultTown` | `galactic-credit` | The town a page gets when it asks for none |
| `Adapters:Path` | `adapters/` beside the program | The folder the adapter modules are loaded from |
| `Fake:DayLengthSeconds` | `120` | Real seconds per simulated day |
| `Polling:AlwaysOn` | `false` | A live environment reads its sources only while a browser looks at it (and 2 minutes after). `true` keeps every environment polling all the time |
| `History:Enabled` | `true` | A live town saves its snapshots so the town can be taken back in time (the History button). A demo town never does. `false` turns it off |
| `History:Days` | `7` | How many days back the town can go, and how long frames are kept (1 to 14; an environment file can keep its own number with `history: { days: N }`, see docs/config-reference.md). Gaps inside these days are rebuilt from the cloud while you look at an environment (see docs/connect-your-company.md) |
| `History:IntervalSeconds` | `300` | The gap between two saved frames, on the clock (10:00, 10:05, ...). At least 10 |
| `History:Path` | the town's own folder, in `_history/` | Where frames are kept: one folder for each town under this path. Never commit it (`_history/` is in `.gitignore`) |
| `Snapshot:IntervalSeconds` | `2` | How often a snapshot is built (the newest is always at `/api/snapshot/latest`) |
| `Snapshot:KeepAliveSeconds` | `15` | Viewers are sent a snapshot when something in it changed, and at least this often so the feed shows it is alive. `0` sends every build |
| `Snapshot:StaleAfterSeconds` | `30` | Readings older than this are shown as stale |
| `Registry:WatchSeconds` | `5` | How often the registry folder is checked for changes (0 turns reloading off) |
| `Security:AllowedOrigins` | none | Web addresses (`https://city.example.test`) other than this machine's own that may talk to the server. A browser request from any other site is refused with 403, and only a request with the Host name localhost, 127.0.0.1 or [::1] is answered. A hosted deployment lists its own address here and in `AllowedHosts` |

Set them with environment variables (`Registry__Path=...`) or in `appsettings.json` of the Host project. `appsettings.json` ships with `AllowedHosts` set to this machine only and the framework's request logging turned down to warnings.

## Using it at your own organisation

The core knows only generic concepts (groups, systems, resources, links) and is cloud-neutral. It ships an Azure adapter today; other clouds and tools plug in through adapters (see [docs/write-an-adapter.md](docs/write-an-adapter.md)). Everything specific to an organisation is configuration: add your own town folder next to the sample in `config/`, point `Registry:Path` at it, and add company-only adapters under `extensions/`. Never edit the core files, so `git pull upstream` stays clean. Details are in the [plan](docs/observability-city-plan.md).

The repo's `nuget.config` uses only nuget.org (this also hides any feed set in your machine-wide NuGet config, which avoids the NU1507 warning). If your extensions need a private feed, add it to that file together with a `<packageSourceMapping>` section that maps your own package ids to it and `*` to nuget.org.

## Assets and licences

The harbour-town theme uses roads, cars and street props from the CC0 [KayKit City Builder Bits](https://kaylousberg.itch.io/city-builder-bits) pack by Kay Lousberg (only the files in use, with the pack's licence beside them in `frontend/public/themes/harbour-town/kaykit/`). The buildings themselves are built from code in the same style. The space colony and works themes are drawn from code only (no model files). More free CC0 kits can be added through the theme system, one folder under `frontend/src/themes/` and a line in `themes/kits.ts`. Commercial model packs belong in a private fork and are git-ignored (`themes-private/`).
