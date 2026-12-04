# Instructions for coding agents

Observability City shows system health as a living 3D town in the browser. The core is cloud-neutral: it ships an Azure adapter today, and other clouds and tools plug in through adapters ([docs/write-an-adapter.md](docs/write-an-adapter.md)). This file is for AI coding assistants (GitHub Copilot and others) and for people who want the short version. [README.md](README.md) has the full tour and [docs/connect-your-company.md](docs/connect-your-company.md) is the runbook for connecting a real environment.

## The rules that matter most

1. **In a company copy, never edit core, and never put company files in a public repository.** A GitHub fork of a public repo is always public, so a company keeps its town folder outside the clone (`Registry:Towns`), in its own private repo, or uses a private mirror of this repo (see the runbook). A company copy adds only its town folder and `extensions/`. Everything else (`backend/`, `frontend/`, `config/galactic-credit`, `config/droid-shop`, `shared-test-data/`, `contracts/`, `.github/`) is upstream. A change that is generic goes back upstream as a pull request (see the runbook); a rule that exists only at one company lives in that company's `config/` or `extensions/`.
2. **Every rule and behaviour is proven by tests on both sides**: .NET tests for the backend, and Vitest plus Playwright for the browser. A change that touches only one side says so in the pull request.
3. **Branches and pull requests.** Work on a branch, open a pull request, never push to `main`, never force-push `main`.
4. **No secrets, tenant ids, subscription ids, hostnames or company names in the repo.** Credentials come from the adapter's own login (for the Azure adapter: `az login` or a managed identity) or environment variables of the process, never from files in the repo. Examples in docs and tests use generic names (`sb-example.servicebus.windows.net`, `prom.example.test`).
5. **Live data only.** The renderer never knows which source produced a number. Sources fill `NodeReading`s; the snapshot builder applies the rules; the browser invents all motion from the snapshot.
6. **A signal that is not configured is absent, not grey.** Grey means "configured but no fresh data". Never show stale or missing data as healthy.
7. **No new third-party library, package, tool or GitHub Action without the maintainer's explicit approval first.** That covers runtime, dev and test dependencies, and anything not from Microsoft, GitHub or three.js. If a change seems to need one, stop and ask: what it is, who owns it, its licence, and why built-in or in-house code will not do. Version bumps of packages already in use are fine.
8. **Stay on .NET 10 (LTS).** The target framework is `net10.0`, `global.json` pins SDK 10, and the Microsoft packages (`Microsoft.AspNetCore.*`, `Microsoft.Extensions.*`, `System.*`, `@microsoft/*`) stay on 10.x: minor and patch updates are fine, major 11 is not. Dependabot ignores those majors (`.github/dependabot.yml`) and CI fails on one (`.github/scripts/check-dotnet-lts.mjs`). Moving to a newer .NET is a decision for the maintainer, made in its own pull request that changes all of those together.

## Architecture in one minute

```
source (fake in a demo town; adapter modules live: the Azure adapter today, other adapters plug in the same way)
   -> LatestState -> SnapshotBuilder (rules) -> SnapshotPublisher -> SignalR /hubs/town and /api/snapshot/latest
   -> browser (three.js) draws the town from the snapshot
```

| Folder | What it is |
| --- | --- |
| `backend/src/ObservabilityCity.Contracts` | Snapshot records: the wire format. Source of truth for the TypeScript types |
| `backend/src/ObservabilityCity.Core` | Registry loader and schema, source interfaces (`IMetricSource`, `IIncidentSource`, `ILogSource`), `SourcePoller`, `SnapshotBuilder` and the health rules |
| `backend/src/ObservabilityCity.Adapters.Azure` | the azure adapter module (`IAdapterModule`): Azure source kinds and logins (`az login`, managed identity, service principal), and the `resourcegraph` inventory source that fills the scope (see **Scope** below). The host does not reference it: the build copies it to `adapters/azure/` and the host loads it |
| `backend/src/ObservabilityCity.AdapterKit` | Test kit for adapter authors: canned HTTP, a fixed login, a private town copy and the contract checks every adapter passes. Depends on no test framework |
| `templates/adapter` | A working adapter to copy into `extensions/`. Built and tested with the solution, never copied to `adapters/` |
| `backend/src/ObservabilityCity.Adapters.Fake` | The fake source: noise, daily cycle, autoscaling, scenarios and stories |
| `backend/src/ObservabilityCity.Host` | ASP.NET Core host: one runtime per town and environment, REST, SignalR |
| `backend/src/ObservabilityCity.AppHost` | .NET Aspire app host that starts backend and frontend together |
| `backend/tools/ObservabilityCity.Validate` | The registry checker and `--sources` connectivity check |
| `backend/tests/ObservabilityCity.Tests` | xUnit v3 tests |
| `frontend/` | Vite + TypeScript + three.js. `src/`, `tests/unit` (Vitest), `tests/e2e` (Playwright) |
| `config/<town>/` | One registry per town (YAML) |
| `shared-test-data/` | Registries, golden snapshots and layout golden used by both sides |
| `contracts/openapi.json` | Generated from the C# records |

## Two views of the same data

The page opens as the 3D town or as a plain dashboard (`?view=dashboard`, remembered per browser, switch in the menu). Both read the same snapshot and live feed. `frontend/src/main.ts` only picks a view and loads it, so the dashboard (`frontend/src/dashboard/`) never loads three.js. The dashboard's rules live in `dashboard/model.ts` as pure functions; its markup in `dashboard/render.ts`. Every word the interface uses for a group (Pillar, Team, Domain) is the town's `groupLabel`, never a fixed word; "pillar" below means that group. The "why is it amber or red" line comes from the backend (`NodeSnapshot.Reason`, built in `HealthReasons.cs` from the same thresholds that set the state). Island choice (`?islands=`), environment and tenant filter are shared by both views.

The dashboard's service table has one line per service: traffic (with the share per region for a service in two or more regions), errors (green at 0, red above), latency coloured against the service's SLA (green under it, amber from 90% of it, red over it), CPU and memory as one bar for each region, and two buttons: the callers and calls (opened under the row) and the detail drawer. Queues are never shown in the table; they stay in the drawer. The top of the page is six boxes of one height with no lists: Down, Degraded, Dead letters, Total traffic (total rps, split external and internal), Message flow (one platform total in msg/s, the town top bar's number) and Incidents (open ones). Down, Degraded, Dead letters and Incidents are green at zero and red, amber, crimson and red above it, and the number takes the box's colour; Total traffic (purple) and Message flow (blue) keep their own. Dead letters never count as degraded. Each pillar's flow comes from `dashboard/flows.ts`: what it sends to the others and receives from them in msg/s, read by the backend from the broker's topic totals chosen by the broker source's `flows` patterns (for the Azure adapter, under the `servicebus` source's `entities`; never pairs: the broker cannot tell the sender of a message), with the averaging window taken from the snapshot, never hardcoded; each pillar can show a third number, `sends int`, the sum of the queues its services read from each other (the same rate as the town's boats inside an island); a pillar's card shows `sends ext · sends int · receives` when it moves messages and its open card each side, also zeros. The Total traffic card lists the busiest pillars with their requests in and out (`trafficFlow.ts`: in = what other pillars, the hub, third parties and the outside send to the pillar's services, out = what its services send to other pillars, inside = the rest of what it takes in; the same numbers on the card chip, the island's sign under its name and the pillar's pier board, which also shows the three message numbers). The six boxes share one row on a wide screen (the dashboard is 1600px wide at most) and wrap below that. A pillar's bar shows how many services it has, with the down and degraded counts under it when any are affected, and a group row in the table says "x systems". A scheduler's jobs are listed under its own row, which is amber while one is late or failed (the backend sets that), not in a table of their own. In the town the same numbers set the boats on one lane out and one lane in per island beside its bridge to the hub (towns with no flows keep the old lanes between islands). A database row shows the worst tenant's capacity used (capacity %; a unit only when the source supplies one) with that same tenant's provisioned capacity. The column titles stay under the menu and leave with the pillar's last service row (`dashboard/sticky.ts`; the table must never scroll sideways or sticky stops working, so narrow screens drop columns instead). `body.dash` must not set `overflow` itself: the page scrolls on `html`, or the menu stops sticking.

**The architecture view** (`?view=architecture`, `frontend/src/architecture/`) is a third view of the same snapshot, drawn as inline SVG with no library and plugged into the dashboard page (`startDashboard(plug)`), so it shares the menu, filters, theme, feed marker and the inspector drawer. `model.ts` builds the boxes and lines as pure functions (`buildArchitecture` for all pillars, `buildPillarArchitecture` for one pillar's service groups, `buildSystemArchitecture` for one service group's systems), `layout.ts` places and routes them (seeded, so the same town is always the same picture; one layout is kept for each picture so going back moves nothing), `diagram.ts` draws and `page.ts` is the page. Lines take the calling pillar's colour and health shows only on boxes. One pillar opens at a time (`?open=pillar` or `?open=pillar/service`); the open one's boxes stand in an outline frame and every other box is outside it, closed. Third parties and internal services can be hidden on their own (`?hidevendors=`, client-side). A box that is one system opens the drawer. There is no wall mode for it. Its unit tests are `tests/unit/architectureModel.test.ts` and its Playwright spec is `tests/e2e/dashboard/architecture.spec.ts`.

**The executive summary** (`frontend/src/executive/`) is a plain-words window for one pillar, opened from the dashboard's pillar row, the architecture pick bar and a sign over each island's road in the town (`scene/gantry.ts`). `problems.ts` turns a snapshot into plain problems with one shared order (also used by the wall's `attention.ts` and the town sign), `week.ts` shapes the saved-history week (a row for each day with its stretches placed in the day for the week picture, their plain-words titles, the worst moment, most affected systems, hours, and hotspots, each with its seven-day strip: systems with Urgent or Check impact problems on 3 or more days or 4 or more times that are busy, depended on or urgent, never for dead letters alone; no percentages) from `GET /api/history/week`, which `Core/History/PillarWeek.cs` builds from the day index only (each index line carries the frame's problems, made by `Core/History/ProblemFacts.cs`; the attention levels 1 to 3 are the same table in `ProblemFacts.LevelOf` and `attentionLevel` in `problems.ts`, proved by `shared-test-data/problem-facts`), `popup.ts` is the window and `entry.ts` the buttons. No AI: every word comes from rules and figures. Tests: `executiveProblems`, `executiveWeek`, `PillarWeekTests` and `tests/e2e/ui/executiveSummary.spec.ts`.

## Run and test

Needs .NET SDK 10 and Node 26. No Docker.

```
dotnet run --project backend/src/ObservabilityCity.AppHost          # town on http://localhost:5173
dotnet build backend/ObservabilityCity.slnx -c Release
dotnet test --solution backend/ObservabilityCity.slnx -c Release    # backend tests
cd frontend && npm ci
cd frontend && npm run typecheck && npm test                        # frontend unit tests
cd frontend && npx playwright install chromium                      # once
cd frontend && npm run e2e                                          # Playwright (about 3 minutes); E2E_NO_BUILD=1 once the host is built in Release
cd frontend && npm run gen:contracts                                # after changing a C# snapshot record; CI runs check:contracts
dotnet run --project backend/tools/ObservabilityCity.Validate -- --all   # registry checks
```

Golden fixtures refresh with `UPDATE_GOLDEN=1 dotnet test --solution backend/ObservabilityCity.slnx` and `cd frontend && UPDATE_GOLDEN=1 npm test`.

## The registry (config)

One folder per town under `config/`; every folder with a `town.yaml` is a town and gets the town switcher with no setting.

```
config/<company>/
  town.yaml          id, name, groupLabel, topology (hub-and-spoke | direct), mode (demo | live), islands (their order), ringCapacity, databaseEngines, trafficDensity, messaging, labels, wall
  defaults.yaml      thresholds that every pillar and system inherits
  hub.yaml           shared resources, for example a gateway and a broker (several of a kind allowed: one building each, one pier per island)
  third-parties.yaml outside vendors
  groups/<id>.yaml   one island per group: its id (group:), systems, calls and messaging (pillars/ and pillar: are the older names)
  environments/<id>.yaml  what differs per environment: sources, tenants, excluded systems
  fake.yaml          baseline numbers for the fake source (mode: demo only)
  fake-assets.yaml   the basic buildings of the fake source (mode: demo only)
  stories/*.yaml     scripted timelines (mode: demo only)
  schema/            editor schemas (regenerated, do not edit)
```

**Group and pillar.** In the files a group is `group`, the neutral word, or `pillar`, its older name: the folder (`groups/` or `pillars/`), the key of a group file (`group:` or `pillar:`), the template variables (`{group}`, `{groupId}`, `{callerGroup}` or `{pillar}`, `{pillarId}`, `{callerPillar}`), the named groups of a pattern (`(?<group>...)` or `(?<pillar>...)`, `(?<producerGroup>...)` or `(?<producerPillar>...)`) and the scope key `groupAccounts` (or `pillarAccounts`, or its Azure name `pillars`) read the same (`GroupWords` in the core). A town with both folders, or a file or block with two spellings of one key, is an error that names both. The interface shows neither: it uses the town's `groupLabel`. Droid Shop uses the new names and Galactic Credit the old ones; `GroupAliasTests` loads towns both ways.

**Cascade:** `defaults.yaml` -> pillar `defaults` -> system, else built-in values. The most specific wins. System ids are `pillar.system`. Pillar and system files are shared by every environment; an environment file only says what is different (sources, tenants, `exclude`).

**Sources** are set per environment and named; a signal reads `metrics`, `messaging` (backlog, dead letters) or `jobs` unless told otherwise (Azure adapter kinds in this example):

```yaml
sources:
  inventory: { kind: resourcegraph, connection: "" }
  metrics: { kind: loganalytics, connection: "<workspace id>", query: "<your query>" }
  messaging: { kind: servicebus, entities: { ... } }
```

A signal with no source is absent from the town (not grey: grey is a configured source with no fresh data). Source names are free (`metrics`, `messaging` and `jobs` are the defaults; `incidents` is reserved and no live adapter reads it yet); `signals:` in an environment, a pillar or a system points a signal at a named source or at `none`. Kinds: `fake`, `resourcegraph`, `loganalytics`, `azuremonitor`, `servicebus`, `functionjobs`, `resourcehealth`, `prometheus`, `grafana-irm`. A source signs in with its adapter's login: the Azure adapter's sources use the environment's credential named `default` if there is one, else `az login`, unless the source names a `credentials:` entry; a secret is never in a file, only the name of the variable that holds it. `prometheus` and `grafana-irm` are reserved names with no adapter: a kind with no adapter is accepted, reported at start-up, and shows no data. The demo town's fake source fills every signal.

**Scope** (`scope:` in an environment file) says how pillars and systems map onto the cloud provider: the cloud account a pillar lives in (an Azure subscription, an AWS account, a GCP project; by a name pattern, a tag or an id), the telemetry store (on Azure, a Log Analytics workspace), which resources belong to a service (a regular expression over names with `service`, `role`, `pillar`, `region` and `tenant` groups), and what the telemetry calls a system (`telemetry.role` on a system, or a `telemetryRole` template). Every convention is a rule or template with `{variables}`; core assumes none, and a test runs two towns with opposite conventions (`shared-test-data/registries/scope-town-a` and `-b`) to prove it. `ScopeResolver` is pure; the inventory source (a source whose kind declares the `Inventory` capability: `resourcegraph` with the Azure adapter) fills a `ScopeStore` with the inventory it read, which later adapters ask where a system lives, and reports each system's instance count for the `instances` signal (a resource rule's `instances:` expression; the sum over a system's resources) so building floors come from it. Several sources can serve one node: `LatestState` keeps each source's reading apart, `ReadingMerge` takes each signal from the source `signals:` names for it, and a late source's signals drop out (listed as absent) while another source of a health signal is fresh; the building is grey only when no source of a health signal is fresh (a slow source is fresh for twice its poll interval; instances and queue numbers are not health signals). The keys say `account` (`account`, `groupAccounts`, older name `pillarAccounts`) and `telemetryStore` (`telemetryStore`, `telemetryStoreId`), and so do the core's model and messages (`PillarScope.AccountId`, `InventoryAccount`, `Resolution.TelemetryStoreId`); the Azure names (`subscription`, `pillars`, `workspace`, `workspaceId`) still read as aliases, and one block may not set both spellings of a key. The telemetry store is a name the inventory looks up or an id used as it is (the id wins). A source's own keys beyond the core's (`kind`, `connection`, `credential`, `pollSeconds`, `timeoutSeconds`, `lateAfterSeconds`, `query`, `window`) belong to its kind's adapter, which checks them (`SourceKindInfo.Settings`); the Azure ones are listed under "Azure adapter settings" in the config reference. The `azuremonitor` source reads platform metrics (CPU, memory, capacity used, throttling) for the resources the scope finds, from `metrics:` entries in the environment file; it knows no metric name. The inspector's Config tab shows the result (account, telemetry store, service code, telemetry role, resources). The Tags tab shows the tags or labels the provider keeps on those resources (`ScopeResource.Tags`, read by the inventory source and never interpreted by the core): a tag with one value on every resource once, the rest per resource; the tab is offered only when a resource has a tag. The runbook has the details.

Edit YAML with the schemas in `schema/` for completion. `dotnet run --project backend/tools/ObservabilityCity.Validate -- --all` must stay clean.

## Extension points

- **A new source adapter**: start from `templates/adapter`, follow [docs/write-an-adapter.md](docs/write-an-adapter.md) and test it with the kit in `backend/src/ObservabilityCity.AdapterKit` (`CannedHttp`, `StaticLogin`, `TownFiles`, `AdapterContract`). In short: add it to a module (`IAdapterModule.Register`: `AddSourceKind` with what the kind can do and how its settings are read, `AddSource` for its `IMetricSourceFactory`, `AddCredentialKind` for a login) and implement `IMetricSource` (and `IIncidentSource` / `ILogSource` when it has them) in a new project under `extensions/<company>.<name>/` in a fork (the build copies every such project to `adapters/<name>/`, and the host loads it; no host code changes), or under `backend/src/ObservabilityCity.Adapters.<Name>` upstream when it is generic. Build it against recorded fixtures kept in `shared-test-data/`, never against live services in tests.
- **What a source kind can do**: the core never compares a kind's name. A module declares each kind's `SourceKindInfo.Capabilities` (`Logs`, `Links`, `Inventory`, `HealthEvents`), and `logs.source`, `links.source` and `scope.inventory` must name a source whose kind declares the matching one. The `AdapterCatalog` checks it, and `AdapterContract.AssertCapabilities` checks that the source has the matching interface.
- **A new connectivity probe**: implement `ISourceProbe` in `backend/tools/ObservabilityCity.Validate` (see `SourceProbes.cs`) and add it to `SourceProbes.Default`. Probes take an `HttpClient` and an `ITokenProvider` so tests use canned answers.
- **Company rules** (naming conventions, tag-to-pillar mapping, special cases) belong in the company's own town folder or `extensions/`, not in core.
- **Themes**: `frontend/src/themes` and `shared-test-data/themes/theme-contract.json`.

## Style

Match the surrounding code: comment density, naming, idiom. Comments say why, not what. Prefer small pure functions that tests can call directly. Commit messages are short and in the imperative. Pull request descriptions say what changed, what was proven and on which side.
