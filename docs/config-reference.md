# Config reference

Every key you can write in a town folder, file by file. For the order to do things in, read [Connect your company](connect-your-company.md) first; this page is the lookup.

Your editor can check most of this as you type: each sample file starts with a `# yaml-language-server: $schema=` line that points at the files in `schema/`. `dotnet run --project backend/tools/ObservabilityCity.Validate -- <folder>` checks the whole folder, including the rules an editor cannot see.

**Required** means the file is rejected without the key. **Optional** keys can be left out; the default says what happens then. Keys are written in camelCase. A key the loader does not know is an error, so a typo never passes silently. The keys of a source block beyond the core's belong to the adapter of the source's kind, which checks them the same way (see [sources](#sources)).

A town folder looks like this:

```
town.yaml          required   the town's name and kind, and where the islands stand
defaults.yaml      optional   thresholds per role
hub.yaml           required   shared resources in the middle
third-parties.yaml optional   vendors outside the town
groups/<id>.yaml              one island each (pillars/ is the older name of the folder)
environments/<id>.yaml        one per environment (live towns)
fake.yaml, fake-assets.yaml, stories/   demo towns only (mode: demo)
```

**Group** is the neutral word the files use for one island's set of systems; **pillar** is its older name, and every place that takes one takes the other: the folder (`groups/` or `pillars/`), the key of a group file (`group:` or `pillar:`), the template variables (`{group}` or `{pillar}`, `{groupId}` or `{pillarId}`, `{callerGroup}` or `{callerPillar}`), the named groups of a pattern (`(?<group>...)` or `(?<pillar>...)`, `(?<producerGroup>...)` or `(?<producerPillar>...)`) and the scope key `groupAccounts` (or `pillarAccounts`, or its Azure name `pillars`). A town with both folders, or a file or block that sets two spellings of one key, is an error that names both; one template may use both spellings. The interface never shows either word: it calls a group what the town's `groupLabel` says. Where this page says pillar it means a group.

Thresholds cascade: `defaults.yaml` (per role) → the group's `defaults` → the system's own keys, then built-in values when no layer sets one. The nearest one wins.

## town.yaml
<!-- file: TownFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `id` | yes | | Short id of the town. |
| `name` | yes | | Name shown in the top bar. |
| `groupLabel` | no | `Group` | What one island is called in the interface (for example Pillar, Domain, Team). Every label that names a group uses it. The files say `group` (older name `pillar`) for the same thing. |
| `topology` | no | `direct` | `direct`: islands are linked by an outer ring road. `hub-and-spoke`: islands call each other through a gateway on the hub. |
| `mode` | no | `live` | `demo` gives the town a fake source, the Break things panel and the story bar. `live` never does. |
| `trafficDensity` | no | `1` | How many cars appear, as a multiple of the usual number: `1` is the usual look, `2` twice as many, `0.5` half. From `0.25` to `10`. A weak PC still lowers it with the quality setting, and the town never shows more than 420 cars at once. |
| `islands` | no | file order | Pillar ids in the order the islands stand round the hub. Pillars not listed follow in file order, and Lost & found always comes last. Once the list is given, every pillar except Lost & found must be in it, or `validate` fails; with no list it only warns. |
| `ringCapacity` | no | `12` | Islands on the first ring, from `6` to `18`. The second ring holds one fewer, since the airport takes a place there, so a town holds at most `2 × ringCapacity − 1` pillars. Lost & found counts. |
| `databaseEngines` | no | none | The database engines this company uses, by id (see below). A database writes `engine: <id>`. |
| `messaging` | no | see below | How the town names its message topics (see below). |
| `labels` | no | see below | The words the town uses for things the app has no fixed name for (see below). |
| `wall` | no | see below | The town's defaults for wall mode: how long the tour stays at each stop, how long the overview lasts and the light (see below). |
| `expectedWarnings` | no | none | Warnings the validator should expect, for a test folder that shows a rule on purpose. |

<!-- file: DatabaseEngineFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `name` | yes | | The engine as it is shown, for example `Cosmos DB`. |
| `type` | yes | | The kind of database it is: `relational`, `document`, `key-value`, `wide-column`, `graph`, `time-series`, `analytical` or `vector`. The list is fixed. Every engine belongs to exactly one type. |
| `partLabel` | no | `part` | What a piece of a database that has capacity of its own is called here, for example `container`. Used where a source splits a database into parts (see `parts` in the metrics of the Azure source): "container audit-log is throttling", "2 other containers fine". |

Each entry of `databaseEngines` is keyed by an id in lowercase kebab-case, for example `cosmos`:

```yaml
databaseEngines:
  cosmos:    { name: Cosmos DB,  type: document }
  sqlserver: { name: SQL Server, type: relational }
```

A database (`role: db`) in a pillar file or the hub then writes `engine: cosmos` and shows "Cosmos DB" with its type, Document, in the inspector, the tooltip and on the sign of its building in the 3D town. An engine that is not in the list is an error with a "did you mean" hint, so two teams cannot spell one engine two ways. A database without `engine` keeps the generic sign of its building and shows no label, and the validator warns about it once the town lists engines.

<!-- file: TownMessagingFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `topicTemplate` | no | `{service}` | The name of the topic of a service that a pillar file lists by its service (a plain entry under `topics`). `{group}` (older name `{pillar}`) and `{service}` are replaced. It must contain `{service}` while any pillar lists a topic that way; a town that lists every topic by its own name needs none. Two topics with the same name are a problem. |
| `hubTopicTemplate` | no | `{service}` | The same for a plain entry under the hub's `topics`: `{service}` is replaced by the name the hub gives it. |

For a town that names topics `<service>.events` and `shared.<name>`:

```yaml
messaging:
  topicTemplate: "{service}.events"
  hubTopicTemplate: "shared.{service}"
```

The sample Galactic Credit uses `{pillar}-{service}-outbox` instead, and Droid Shop `{service}.events`. A town whose topics are named after events (`orders.created`) lists them by name in the pillar files (see [messaging](#messaging-pillar-or-hub)) and can leave the templates out.

<!-- file: LabelsFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `internalVendors` | no | `Internal services` | What the town calls its own services outside the monitored platform (third parties with `internal: true`): the dashboard section and the note in the Unknown hosts panel. |

<!-- file: WallFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `holdSeconds` | no | `20` | Seconds the wall tour stays at each stop. `0.5` or more. |
| `overviewSeconds` | no | `3` | Seconds the overview shows the whole town when something is wrong. The tour opens with the overview and comes back to it after the last stop. `0` for no overview. |
| `overviewIslandSeconds` | no | `3` | After the whole town, the overview visits each pillar island in the order they stand round the hub (the hub is left out), seen from its front, and stays this many seconds at each. `0` to show only the whole town. The dashboard wall does the same with its pillars: the closed list, then each pillar opened in turn. |
| `light` | no | `dusk` | The light a wall opens in: `dusk` or `day`. |

Every key is a default for the whole town. An address parameter on one screen wins over it: `?wall=1&hold=30&overview=5&overviewIsland=4&light=day`. Without the address parameter or the key, the default in this table applies. A value out of range stops the load and says the range.

```yaml
wall:
  holdSeconds: 30
  overviewSeconds: 5
  overviewIslandSeconds: 4
  light: day
```

<!-- file: ExpectedWarningFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `rule` | yes | | The name of the rule that warns. |
| `file` | no | any file | Limit the expectation to one file. |

## defaults.yaml and a pillar's `defaults`
A map from a role name (`api`, `worker`, `db`, `cache`, `function` (old spelling `cron`), `gateway`, `broker`, `egress`) to the values below. Any other role name is an error.

<!-- file: RoleDefaultsFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `slaLatencyMs` | no | `1000` | The latency (ms) the role should stay under. It is compared with the `latencyMs` the source reports for the system (an average if that is all the source has). |
| `slaP99Ms` | no | none | The older name of `slaLatencyMs`, read as the same setting. Both in one block is an error. |
| `urgentLatencyMultiple` | no | none | How many times `slaLatencyMs` the latency may reach before the executive summary calls the system urgent, not just worth a check (for example `3`). Must be more than 1. Without it the summary only says the system is slow. Buildings and the dashboard keep their colours. |
| `errors` | no | `0.01` / `0.05` | `amber` and `red` share of failed requests (0 to 1). |
| `resources` | no | `0.80` / `0.95` | `amber` and `red` for CPU, memory or a data store's utilisation (0 to 1), or the word `off` to show them without ever judging them (see below). |
| `throttle` | no | `0.001` / `0.02` | `amber` and `red` for the share of throttled requests (0 to 1). |
| `backlog` | no | `60` / `300` | `amber` and `red` for the age of the oldest waiting message, in seconds. |
| `backlogCount` | no | none | `amber` and `red` for the number of messages waiting for a consumer, for a broker that reports counts and not ages (`servicebus`). Without it the count is shown but not judged. |
| `maxWait` | no | none | `amber` and `red` for how long a new message may wait before a worker picks it up: a queue's backlog divided by the messages a second its consumers take out (see below). Each is a number and a unit (`10m`, `1h`, `8h`). When it holds and a queue has the rate, the worker is judged by it and `backlogCount` is not used. |
| `maxWaitWindows` | no | none | A list of daily time windows, each with its own `maxWait` limit (see below). |
| `minCalls` | no | `1` | The fewest calls in a window that make the error share and latency worth judging. With fewer the system is quiet, not red. |
| `discoverLinks` | no | `true` | Whether link discovery looks for the calls systems of this role make. Only an `api` or a `worker` makes calls worth finding; it does nothing in an environment without a `links` block. |

<!-- file: ErrorThresholdsFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `amber` | no | none | Value at which the light turns amber. |
| `red` | no | none | Value at which the light turns red. |

### The wait limit (`maxWait`)
A worker's queues are judged by how long a message that arrives now would wait before a worker picks it up: the queue's messages waiting divided by the messages a second its consumers take out (the broker source's `outgoing` metric). It is the same for a queue that never empties and for one that drains, and a big batch on fast workers is a short wait, so the count alone never decides. Messages waiting while none are taken out is a stall: the worker is amber for as long as it lasts. A queue with nothing waiting is quiet.

A worker is amber when any of its queues waits as long as `amber`; the reason names the queue (up to three, then how many more). `red` is the line past it. The limit comes from the first layer that has one: the system, its pillar's `defaults`, then `defaults.yaml`. Inside a layer, a window that holds at the time of the reading comes before the layer's own `maxWait`. Without a limit, or when no queue of the system has both its backlog and the rate taken out, the worker is judged by `backlogCount` as before.

```yaml
# defaults.yaml: a new message may wait up to 10 minutes
worker: { ..., maxWait: { amber: 10m, red: 1h } }
```
```yaml
# a pillar's defaults, or one system: a nightly batch may take hours
maxWaitWindows:
  - { at: "01:00-05:00", zone: Europe/London, amber: 8h, red: 24h }
```

<!-- file: WaitLimitFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `amber` | yes | | A wait at or above this turns the worker amber: a number and a unit (`30s`, `10m`, `1h`, `1d`). |
| `red` | yes | | The line past it; not shorter than `amber`. |

<!-- file: WaitWindowFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `at` | yes | | A daily time range on a 24-hour clock, `HH:mm-HH:mm`, for example `01:00-05:00`. It may cross midnight (`22:00-02:00`). The two times must differ. |
| `zone` | no | `UTC` | The time zone the range is read in, a name of the machine's time zone database such as `Europe/London`. |
| `amber` | yes | | The wait that turns the worker amber while the window holds. |
| `red` | yes | | The line past it. |

`resources` takes the same `amber` and `red`, or the word `off`:

<!-- file: ResourceThresholdsFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `amber` | no | `0.80` | Utilisation (CPU, memory or a data store's capacity used) at which the light turns amber. |
| `red` | no | `0.95` | Utilisation at which a row (a tenant, a container) turns red. |
| `off` | no | false | Written as the word alone, `resources: off`, not as a key. CPU, memory and capacity used are still read and shown, but never judged: they never make a system amber or red, and the wording never says they are past a line. Throttling and errors still do. Set it on a role in `defaults.yaml` (`db: { ..., resources: off }`), on a pillar's `defaults`, or on one system; the most specific layer that sets `resources` wins, and a mapping of numbers there turns it back on. |

## groups/&lt;id&gt;.yaml
One island. The file name is the group id. `pillars/` is the older name of the folder and reads the same; a town has one of the two.

<!-- file: PillarFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `group` | yes | | The group id (older name of the key: `pillar`; set one of the two). System ids are `<group>.<system>`. |
| `displayName` | yes | | Name on the island's sign. |
| `color` | no | `#8ab4ff` | Island colour. |
| `external` | no | `false` | The pillar is outside the company (a vendor island). |
| `defaults` | no | none | Role thresholds for this pillar (same shape as `defaults.yaml`). |
| `signals` | no | none | Signal → source name (or `none`) for every system of the pillar. Signal names are listed under the environment's `signals`. |
| `systems` | no | none | The pillar's systems, below. The validator warns when there are none. |
| `messaging` | no | none | Topics it publishes and topics it consumes, below. |
| `scheduler` | no | none | Which services each scheduled job of a function starts work for, below. |
| `scope` | no | none | How the pillar is spelt in an environment's scope rules. |

<!-- file: PillarScopeFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `code` | no | the group id | What `{group}` (older name `{pillar}`) stands for in scope rules. |

### A system (pillar `systems`, hub `resources`)
<!-- file: SystemFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `id` | yes | | Id within the pillar. |
| `name` | no | the id after the dot | Name on the building. |
| `role` | yes | | `api`, `worker`, `db` (or `database`), `cache`, `function` (old spelling `cron`), `gateway`, `broker` or `egress`; picks the defaults and the building. Any other role is an error. |
| `service` | no | none | Systems with the same service are drawn together as one block. |
| `tenantPattern` | no | none | For a store with one database per tenant: its name with `{tenant}` where the tenant id goes. |
| `engine` | no | none | For a database (`role: db`): the engine it runs on, an id from `databaseEngines` in `town.yaml`. |
| `external` | no | the pillar's `external` | The system belongs to someone outside the company. |
| `slaLatencyMs` | no | role default | Latency target for this system. |
| `slaP99Ms` | no | none | The older name of `slaLatencyMs`, read as the same setting. Both in one block is an error. |
| `urgentLatencyMultiple` | no | role default | The same, for this system. |
| `errors` | no | role default | Error thresholds. |
| `resources` | no | role default | Resource thresholds. |
| `throttle` | no | role default | Throttling thresholds. |
| `backlog` | no | role default | Backlog thresholds. |
| `backlogCount` | no | role default | Thresholds for the number of messages waiting for this system. |
| `maxWait` | no | role default | The longest a new message may wait for this system's queues, as for the role defaults. |
| `maxWaitWindows` | no | role default | Daily time windows with their own wait limit for this system. |
| `minCalls` | no | role default | See above. |
| `discoverLinks` | no | pillar or role default | See above. Set `false` on a system whose calls should only be the declared ones. |
| `signals` | no | none | Signal → source name (or `none`) for this system alone. Signal names are listed under the environment's `signals`. |
| `serviceCode` | no | the service | The name its cloud resources carry for the service. The town shows it on the service's sign, as "Orders (ord)" (not when it is the service name), and search finds the service's systems by it. |
| `environments` | no | all | Ids of the environments (the file names in `environments/`) this system is deployed in, for a service that exists only in some of them, such as a test simulator. In any other environment it is left out, with the calls that lead to it. Without it, the system is in every environment. |
| `telemetry` | no | none | What the telemetry calls it. |
| `calls` | no | none | Ids of the systems this one calls. Cars drive only along declared links. |
| `gatewayCalls` | no | none | Systems on other islands reached through the gateway (hub-and-spoke towns). |
| `aliases` | no | none | Former ids of this system, so other files may still use them. |

<!-- file: TelemetryFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `role` | no | the environment's `scope.telemetryRole` | The name the telemetry gives this system. |

### messaging (pillar or hub)
<!-- file: MessagingFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `topics` | no | none | The topics it publishes. A plain entry is a service of the pillar, published under the name `messaging.topicTemplate` in `town.yaml` makes of it (in `hub.yaml`, a kebab-case name for `messaging.hubTopicTemplate`). A block gives a topic its own name (below). |
| `subscriptions` | no | none | The topics this pillar's workers consume. |

A topic block, for a topic named after an event, or one of several a service publishes:

<!-- file: TopicFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `topic` | yes | | The topic's full name, as the broker knows it, for example `orders.created`. No spaces and no `{variables}`. |
| `service` | no | none | The service of this island that publishes it. Leave it out for a topic that belongs to the island as a whole. |

```yaml
messaging:
  topics:
    - payments                                      # named by topicTemplate
    - { topic: orders.created, service: orders }
    - { topic: orders.cancelled, service: orders }  # a second topic of one service
    - { topic: billing.audit }                      # no service publishes it
```

The file that lists a topic owns it: its island is where the boats for it sail from. Nothing reads an owner from a topic's name. A topic name is unique in the town, also against the names the templates make, and the validator says where both are listed.

<!-- file: SubscriptionFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `topic` | yes | | Full topic name: a topic's own name, or the one the template makes for a topic listed by its service. |
| `consumer` | yes | | A system of this pillar with role `worker`, by its full id. |

### scheduler (pillar)
A function's jobs are found in its logs, and nothing in the logs says which service a job starts work for, so the pillar file says it. A job that is not listed sends no boats, and the town shows a "Job not mapped" notice naming it. A job's boats sail from the function's island to the services' islands; for the services of the same pillar that is a short out-and-back lane from the harbour.

<!-- file: SchedulerFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `jobs` | yes | | Job name (as the logs name it) → the services of this pillar it starts work for. |
| `system` | yes | | The function, by its id within the pillar. |

## hub.yaml
<!-- file: HubFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `displayName` | no | `Hub` | Name of the middle island. |
| `color` | no | `#f5c26b` | Its colour. |
| `resources` | no | none | Shared systems (same shape as a pillar system), for example a gateway and a broker. Only the roles gateway, broker, egress (an outbound proxy, if you have one) and database. Several of a kind may stand there (for example two brokers, or a public and a partner gateway), each its own building. Traffic stays single: each island keeps one pier and one lane of boats whatever the number of brokers (the boats sail while any broker is up and as slowly as the slowest one), and its messages, waiting crates and dead letters add up over all of them (a topic belongs to the island that lists it, never to a broker). The airport shows all gateways together: their rates added up and the worst health. |
| `externalCallers` | no | none | Who calls in from outside, drawn at the airport. |
| `messaging` | no | none | The hub's own topics, in lowercase kebab-case. The hub takes `topics` only: `subscriptions` here is an error. |

<!-- file: ExternalCallerFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `id` | yes | | Id of the outside caller. |
| `name` | no | the id | Name shown. |
| `calls` | no | none | Ids of the systems it calls. Each must be a system marked `external`. |

## third-parties.yaml
<!-- file: ThirdPartiesFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `vendors` | no | none | The vendors outside the town. |

<!-- file: VendorFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `id` | yes | | Vendor id. |
| `name` | no | the id | Name shown. |
| `calledBy` | yes, unless the vendor has `services` | | Ids of our systems that call it. Its health is read from those calls. |
| `slaLatencyMs` | no | none | Latency target. |
| `slaP99Ms` | no | none | The older name of `slaLatencyMs`, read as the same setting. Both in one block is an error. |
| `errors` | no | none | Error thresholds. |
| `domains` | no | none | Host names (and everything under them) that belong to this vendor. Link discovery recognises a call to one as a vendor call instead of reporting it as unresolved. |
| `internal` | no | false | The company's own services outside the monitored platform, not a third party. The island and its buildings carry an "internal" label. |
| `services` | no | none | The vendor stands on one island with a building for each service (a vendor with services needs no `calledBy`; put it on each service). Without services the vendor is one building on its own island. A service's building id is the vendor id, a dash and the service id. |

<!-- file: VendorServiceFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `id` | yes | | Short id of the service. |
| `name` | no | the id | Name shown. |
| `match` | yes | | The addresses that mean a call to this service: entries with a `host` and an optional `path`. A call matching any entry belongs to it; the first service that matches wins. Link discovery draws the callers it finds from those calls. |
| `calledBy` | no | none | Ids of our systems that call it, besides the ones link discovery finds. |
| `roles` | no | none | The telemetry names this service's own calls are recorded under (list every instance name). Link discovery reads their calls like those of a town system: calls through the gateway are resolved by the same `links.rules`, drawn from this building to the town system, taken out of that system's outside traffic, and driven by cars from this island through the airport and the hub gateway. For hub-and-spoke towns with a gateway. |
| `slaLatencyMs` | no | the vendor's | Latency target. |
| `slaP99Ms` | no | none | The older name of `slaLatencyMs`, read as the same setting. Both in one block is an error. |
| `errors` | no | the vendor's | Error thresholds. |

<!-- file: VendorMatchFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `host` | yes | | A host name. The host itself and everything under it match. |
| `path` | no | any | A regular expression the call's path must match. |

## environments/&lt;id&gt;.yaml
One file per environment. The pillar and system files are shared; this file says what differs: where the numbers come from, which tenants exist, which systems are not deployed.

<!-- file: EnvironmentFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `name` | no | the id | Name in the environment picker. |
| `order` | no | 100 | Place in the picker, lowest first; ties go by id. |
| `default` | no | `false` | The environment shown when none is asked for. At most one environment may be the default; without one, the first by `order`. |
| `sources` | no | none | Where numbers come from, by source name. A signal no `signals` entry points elsewhere reads `messaging` (`backlog` and `deadLetters`), `jobs` (`jobs`) or `metrics` (the rest); any other kebab-case name can be pointed at by a signal. `incidents` is reserved: no live adapter reads it yet, and a source of that name is skipped. |
| `credentials` | no | none | How sources sign in, by name. A source that names none uses the credential called `default` if there is one, else the usual login of its adapter (Azure adapter: the Azure CLI login). |
| `signals` | no | none | Signal → source name (or `none`) for the environment. The signals are `requests`, `errors`, `latency`, `instances`, `cpu`, `memory`, `utilisation`, `throttled`, `backlog`, `deadLetters` and `jobs` (a function only). |
| `tenants` | no | none | The tenants listed here. Others are found from the cloud when a scope allows. |
| `exclude` | no | none | Ids of systems not deployed in this environment. Not hub resources: the hub is the same everywhere. |
| `fake` | no | none | Settings for the fake source only. |
| `links` | no | none | How the calls the systems make are found in the telemetry (see `links` below). |
| `logs` | no | none | Where a system's Logs tab reads from (see `logs` below). Without it the tab says logs are not set up. |
| `apis` | no | none | Where the API explorer reads the APIs of a gateway from (see `apis` below). Without it the explorer is not offered in a live town. |
| `scope` | no | none | How pillars and systems map onto the cloud provider. |
| `history` | no | none | How far back this environment can be taken in time travel (see `history` below). Without it the app's own `History:Days` is used. |

The `history` block of an environment file, to keep a different number of days in one environment than in another (a prod environment 14 days, a test one 2):

<!-- file: HistoryFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `days` | no | the app's `History:Days` (7) | How many days back this environment keeps its history and can be taken, 1 to 14. Read when the app starts, so a change needs a restart. Frames older than that are removed. |

<!-- file: TenantFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `id` | yes | | Tenant id as it appears in database names. |
| `name` | no | the id | Name shown. |
| `kind` | no | `customer` | `customer` or `test`. A test tenant is amber at worst. |

<!-- file: EnvironmentFakeFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `undeclaredTenants` | no | none | Tenants the fake source finds that the list does not name. |

### sources
A source block has two kinds of key. The keys in this table are the core's and mean the same for every kind. Every other key belongs to the adapter of the source's kind: that adapter checks it and says what it means (for the Azure adapter, see [Azure adapter settings](#azure-adapter-settings)). A key no adapter of that kind knows is an error. A source whose kind has no adapter loaded is reported once by `validate` and its other keys are not checked, since nothing loaded knows them.

`query` and `window` are core keys because any adapter that sends a query can use them in the same way: the core fills the same template holes and reads the same time span. What the query must return is the adapter's to say.

<!-- file: SourceFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `kind` | yes | | The kind of source. The core has `fake`, `prometheus` and `grafana-irm`; each adapter loaded adds its own (the Azure adapter: `resourcegraph`, `loganalytics`, `azuremonitor`, `functionjobs`, `servicebus`, `resourcehealth`). |
| `connection` | no | from `scope` | How to reach it (a workspace id, an endpoint). Not used by `fake`. |
| `credential` | no | `default` if defined, else the adapter's usual login (Azure: the Azure CLI login) | A name from `credentials`. Only for a kind that signs in. |
| `pollSeconds` | no | 30 (the adapter may use another; 300 for `resourcehealth`) | How often the source is asked. Above 0. |
| `timeoutSeconds` | no | 10 (60 for `resourcehealth`) | How long one ask may take. Above 0. |
| `lateAfterSeconds` | no | twice `pollSeconds` | A job source (`functionjobs`): how long after its schedule says a job should run it may go without a newer run before it counts as late (amber). A value below the default is ignored, since a reading may lag that much anyway. Lets a log that arrives late stay quiet without polling slower. Above 0. |
| `query` | for `functionjobs` (unless a recording) | none | A source that sends a query: the query, a template. `{window}`, `{windowSeconds}`, `{roles}`, scope variables and `{environment}` work. For the Azure adapter, `loganalytics` sends it to the workspace, and `functionjobs` summarises the function apps' logs into one row per app and job (columns `resourceId`, `job`, `lastRun`, `succeeded`, `next`, `region`). |
| `window` | no | `5m` (`3d` for `resourcehealth`) | How far back one answer looks. A unit is `s`, `m`, `h` or `d`. The Azure adapter's `loganalytics`, `azuremonitor`, `servicebus`, `functionjobs` and `resourcehealth` all read it. |

### Azure adapter settings
These keys of a source block belong to the Azure adapter, which checks them (`validate`, and the server when it loads a town) and reads them. Every Azure kind takes the same keys; each reads the ones it uses. Without the Azure adapter loaded they are not checked.

With the Azure adapter the [scope](#scope)'s account is a subscription and its telemetry store a Log Analytics workspace, and the scope keys may be written by their Azure names: `subscription` for `account` (in `scope`, a resource rule and an asset rule), `pillars` for `groupAccounts` (older name `pillarAccounts`), `workspace` for `telemetryStore`, `workspaceId` for `telemetryStoreId`, `queries.subscriptions` for `queries.accounts`, `queries.workspaces` for `queries.telemetryStores`, and `{subscriptionId}` for `{accountId}` in a link. Both spellings read the same; one block may use only one of the two for a key.

<!-- file: AzureSourceFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `regionQuery` | no | none | `loganalytics`: the query that says how a service's requests divide between regions: one row per telemetry name and region with the columns `role`, `region` and `calls`. Sampled counts are fine, only the proportions are used. Same template holes as `query`. With it each region shows its share of the requests. |
| `rangeQuery` | no | none | `loganalytics`: the `query` asked once for a whole hour of the past (used only to rebuild history): the same columns plus `at`, the start of each time bin as wide as the window (`at = bin(TimeGenerated, {window})`). Leave the time filter out, the program gives the time span. Same template holes as `query`. `functionjobs`: the log events of the jobs for an hour, see [connect-your-company](connect-your-company.md): the rows are `resourceId`, `job`, `kind` (`run` or `schedule`), `at`, `succeeded` and `next`, and optionally `app` (the app a job belongs to when it runs in several regions: the newest run counts across them); the template hole `{rangeStart}` is the start of the hour as a `datetime(...)`. Without it each past frame is asked on its own. |
| `regionRangeQuery` | no | none | `loganalytics`: the `regionQuery` asked once for a whole hour of the past: the same columns plus `at` (the start of each time bin as wide as the window). Needs the `regionQuery`. Without it each past frame is asked on its own. |
| `routesQuery` | no | none | `loganalytics`: the query that says which calls each service serves: one row per telemetry name, HTTP method and route with the columns `role`, `method`, `route` and `calls` (and `errors`, the failed ones; counts over the window from unsampled span metrics). The route is the template the telemetry names (`customers/{customerId}`), not the address. Keep the busiest routes of each role in the query (for example the top 30): the method split is worked out from the rows it returns. Same template holes as `query`. With it an API's drawer lists its five busiest calls with their rate and failed share and how its requests divide by method, and the island's sign says the busiest calls of the island when hovered. |
| `routesRangeQuery` | no | none | `loganalytics`: the `routesQuery` asked once for a whole hour of the past: the same columns plus `at` (the start of each time bin as wide as the window). Needs the `routesQuery`. Without it each past frame is asked on its own. |
| `batchMetrics` | no | `true` | `azuremonitor`: when the past is rebuilt (never in the live poll), the metrics of up to 50 resources of one subscription, region and metric namespace are read in one call to the cloud's batch endpoint instead of one call for each. The numbers are the same. A batch the cloud refuses or cuts is made smaller (25, then 10) and then read resource by resource, so an hour is only ever slower, never failed, because of it. It needs the resources' region (the inventory source gives it) and the same login as everything else. `false` reads each resource on its own. The log of a rebuilt hour says how many resources came by batch and how many were read one by one. |
| `typesQuery` | no | none | `servicebus`: a Log Analytics query that says which kinds of message each queue handled: one row per queue and message type with the columns `queue` (the entity's name, as the broker names it), `type` and `calls` (how many were handled over the window). Same template holes as `query`. With it each queue row of a reading system's drawer lists the kinds with their messages a second, highest first, up to 200 kinds per queue; the quietest beyond that are counted, not listed. The source needs the workspace the environment's scope gives (`scope.telemetryStoreId`, Azure name `workspaceId`). Without it no kinds are shown. |
| `metrics` | no | none | `azuremonitor`: which metric of which resources fills which signal (see below). Required for an `azuremonitor` source. |
| `providers` | no | none | `resourcehealth`: the resource providers whose health reports are read, as the cloud names them (`Namespace.Service`, for example the data store's). Required for a `resourcehealth` source. A subscription is asked for a provider only when the inventory has a resource of that provider in it. A resource's report is matched to the system that owns it by the resource's id, through `scope.resources`. |
| `keepResolvedFor` | no | `4h` | `resourcehealth`: how long a report stays listed, in green, after the resource recovered (a number and a unit: `4h`, `90m`, `1d`). The marker on the building goes away at once; the list entry and the drawer lines say resolved. A report can be dismissed earlier (the Dismiss button); a dismissal lasts until the server restarts. |
| `scheduleTimeZone` | no | `UTC` | `functionjobs`: the time zone the function apps' timer schedules are written in, as the system names it (`Europe/London`, `UTC`). The town reads each job's cron text from its function app (a reader of the app is enough) and works out the next run from it; the function runtime uses UTC unless the app sets `WEBSITE_TIME_ZONE`, so leave this out unless it does. |
| `entities` | no | none | `servicebus`: which namespaces to read, which metrics are the backlog and the dead letters, and how an entity's name says whose it is (see below). Required for a `servicebus` source. |

#### metrics entries (`azuremonitor`)
<!-- file: MetricGroupFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `resources` | yes | | Name of a `scope.resources` rule. The resources it finds for a system are the ones asked. |
| `namespace` | no | none | Metric namespace, for a resource type with more than one. |
| `interval` | no | `1m` | Time grain: `1m`, `5m`, `15m`, `30m`, `1h`, `6h`, `12h` or `24h`. Some metrics do not support a minute. |
| `window` | no | the source's `window` | How far back this entry looks. Must hold at least two points of the interval. |
| `cpu` | no | none | CPU share used. |
| `memory` | no | none | Memory share used. |
| `utilisation` | no | none | Capacity used (a store's request units, for example). |
| `throttled` | no | none | Share of requests refused for lack of capacity. |
| `requests` | no | none | Request rate, shown per tenant database. |
| `limit` | no | none | Provisioned capacity as a plain number, shown beside each tenant database. Not a health signal. |
| `parts` | no | none | Splits each resource by the pieces of it that have capacity of their own, so a throttling piece is named (see below). |

An entry needs at least one signal other than `limit`.

<!-- file: MetricPartsFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `by` | yes | | The metric dimension that carries a piece's name (for Cosmos DB, `CollectionName`). |
| `ownThroughput` | yes | | A metric that has a value for a piece only when the piece has capacity of its own (for Cosmos DB, `ProvisionedThroughput` with `maximum`). It takes `metric` and `aggregation`. A piece with no value there draws on the shared pool. |
| `pool` | no | none | The name the cloud gives the shared pool in that metric (for Cosmos DB, `__Empty`). Leave it out when the cloud names no such series. |

With `parts`, the signals of the entry (`utilisation`, `throttled`, `requests`, `limit`) are read split by the dimension, in the same calls, and worked out for the shared pool (one part: every named piece that has no capacity of its own) and for each dedicated piece. No piece is listed: they come from the cloud. A part's throttled share is its own requests turned away over its own requests, so a small piece that is throttling is not hidden among the busy ones. A database's throttled figure is the worst of its parts. A database with no tenant databases of its own keeps its provisioned limit and its parts on itself (shown in the inspector and on its dashboard row), under the same rule. The database is red when its shared pool is red or every part is, and amber when only dedicated parts are in trouble. A series with no name in the dimension (traffic of the account as a whole) counts in the database's totals and belongs to no part. When the cloud refuses the split (a metric without that dimension), the resource is read as a whole instead, without parts.

```yaml
      - resources: accounts
        utilisation: { metric: NormalizedRUConsumption, aggregation: maximum, scale: 0.01 }
        throttled: { metric: TotalRequests, aggregation: count, filter: "StatusCode eq '429'", over: { metric: TotalRequests, aggregation: count } }
        limit: { metric: ProvisionedThroughput, aggregation: maximum }
        parts: { by: CollectionName, ownThroughput: { metric: ProvisionedThroughput, aggregation: maximum }, pool: "__Empty" }
```

<!-- file: MetricSignalFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `metric` | yes | | The metric's name as the cloud spells it. |
| `aggregation` | no | `average` | `average`, `total`, `count`, `maximum` or `minimum`: how the points of the window are added up. |
| `filter` | no | none | A dimension filter, for example `StatusCode eq '429'`. |
| `scale` | no | 1 | Multiplies the value, above 0. The town reads fractions, so a percentage needs `0.01`. |
| `perSecond` | no | `false` | Divide a total by the window's seconds, to get a rate. |
| `over` | no | none | Another metric to divide by (capacity, all requests), to give a share. It is used as it is, so it may not carry `scale` or `perSecond`. |
| `orElse` | no | none | Another metric to read when this one gives no number or 0. It cannot have its own `over` or `orElse`. |
| `whenEmpty` | no | `unknown` | What a read that worked but returned no number means: `unknown` (the system shows no data) or `idle` (nothing happened, so the signal is 0 and the tenant's row says "no activity reported"). A failed read is always unknown. Only on the signal itself, not on its `over` or `orElse`. |

Example (a Cosmos DB account with an autoscale ceiling, falling back to fixed throughput):

```yaml
sources:
  platform:
    kind: azuremonitor
    window: 15m
    metrics:
      - resources: accounts
        interval: 5m
        window: 1h
        utilisation: { metric: NormalizedRUConsumption, aggregation: maximum, scale: 0.01 }
        limit:
          metric: AutoscaleMaxThroughput
          aggregation: maximum
          orElse: { metric: ProvisionedThroughput, aggregation: maximum }
```

#### entities (`servicebus`)
Reads the backlog and the dead letters of a message broker from the platform metrics of its namespaces, split by entity (queue or topic) name, and gives each entity's numbers to the system that consumes it. The program knows no metric name and no naming convention: this block says them. A system's backlog is what waits in all its entities, in every namespace the rule finds (one for each region); a namespace that cannot be read fails the poll, so a number made from only some of them never shows. An entity no pattern claims, or that no system consumes, is left out.

```yaml
sources:
  messaging:
    kind: servicebus
    pollSeconds: 60
    window: 15m
    entities:
      resources: broker                       # a rule of scope.resources that finds the namespaces
      backlog: { metric: ActiveMessages, aggregation: average }
      deadLetter: { metric: DeadletteredMessages, aggregation: last }   # last = the newest point: what is dead-lettered now, so a replayed queue clears at once. maximum would keep the peak of the whole window
      throughput: { metric: IncomingMessages, aggregation: total }
      patterns:                               # the first that matches decides; (?<service>) is the service code of the reader, (?<group>) the group code of the reader (left out: any group; older name (?<pillar>))
        - { match: '^(?<group>[a-z]+)\.(?<service>[a-z]+)\.in$' }
        # the name also says who publishes it, so the town builds the topic and the subscription itself: no `messaging:` block in a pillar file
        - { match: '^(?<producerGroup>[a-z]+)\.(?<producer>[a-z]+)\.to\.(?<service>[a-z]+)$' }   # producerGroup: older name producerPillar
      flows:                                  # what a whole group sends and receives, for example one topic it publishes everything on and one it receives on
        - { match: '^(?<group>[a-z]+)\.outbound$', direction: sent }
        - { match: '^(?<group>[a-z]+)\.inbound$', direction: received }
signals: { backlog: messaging, deadLetters: messaging }
```

<!-- file: EntitiesFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `resources` | yes | | The name of a rule of `scope.resources`; the resources it finds (the broker's namespaces) are the ones asked. |
| `dimension` | no | `EntityName` | The metric dimension that carries the entity's name. |
| `interval` | no | one minute | The time grain the metrics are asked at, for example `5m`. |
| `backlog` | no | none | The metric of the messages waiting in an entity. |
| `deadLetter` | no | none | The metric of the dead-lettered messages of an entity. |
| `throughput` | no | none | The metric of the messages that arrive in an entity, usually incoming messages added up by `total`. Their rate (per second over the window) sets how many boats sail to the consumer; without it the boats follow the consumer's request rate. |
| `outgoing` | no | none | The metric of the messages taken out of an entity by its consumers, usually outgoing messages added up by `total` (never `last`). Its rate (per second over the window) with the backlog is how long a new message waits, which a worker's `maxWait` limit judges. Without it the count is judged as before. |
| `deadLetterLink` | no | none | `{ name, url }`: an address that opens one queue's dead letters in your queue explorer, shown for each queue in its consumer's drawer. The url is a template over `{queue}`, `{group}` (older name `{pillar}`), `{service}` (the codes of the scope rules), `{system}` and `{environment}`. Without it, no link. |
| `deadLetterLinks` | no | none | A list of `{ region, name, url }`: one queue-explorer address for each region, for a broker whose namespaces are in more than one region and a tool for each. A queue's dead letters in a region open the entry of that region (the region is matched ignoring case against the region of the namespace that holds them, as `scope.regions` and the resource rule give it). A region with no entry uses `deadLetterLink`. Each region may be given once. |
| `queueLink` | no | none | `{ name, url }`: an address that opens one queue's own page in your cloud portal (its counts, traffic and so on), shown for each queue in its consumer's drawer next to the dead-letter link. The url starts with `https://` (or `http://`) written out and is a template over `{namespaceResourceId}` (the resource id of the namespace that holds the queue, slashes kept), `{queue}`, `{region}` (the region of that namespace), `{group}` (older name `{pillar}`), `{service}`, `{system}`, `{environment}` and your `variables`; every other value is percent-encoded. A queue in the namespaces of several regions gets one link for each, with the region's name added. A queue whose namespace is not known, or whose address needs a word that is not there, gets none. |
| `flows` | no | none | Entities that carry a whole pillar's traffic, a list of `{ match, direction }`: the rate of their `throughput` (messages a second over the source's `window`) is what that pillar sends to other pillars (`sent`) or receives from them (`received`). Several entities of one pillar (the same name in each region) add up. The name says only the pillar, never the other end, so these are totals per pillar, not pairs. They need `throughput`. The dashboard and the town show them; without `flows` neither shows a flow. |
| `patterns` | yes | | The shapes of entity names, tried in order: a regular expression with the group `service` (the code of the system that reads the entity; it must belong to one system of the kind only, or the entity is left out), optionally `group` (older name `pillar`: the code or id of the reader's group; without it the reader may be in any group), and optionally `producer` (the code of the service that publishes it) with `producerGroup` (older name `producerPillar`: the code of the publisher's group; without it the publisher is a service of the reader's own group). An entity whose name says its publisher is a route: the town adds that service's topic and the reader's subscription to what the pillar files say, on every poll, so queues teams add later appear without a config change. A queue Azure Monitor sends nothing for in one poll keeps its place with no numbers; when the incoming or outgoing metric came back for other queues, a queue that has a backlog figure but no incoming or outgoing figure had none that minute and shows 0 a second. |

At least one of `backlog`, `deadLetter`, `throughput` or `outgoing` is required.

<!-- file: EntityLinkFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `name` | yes | | The words the link shows (for example `Open in queue explorer`). |
| `url` | yes | | An `http://` or `https://` address, a template over `{queue}` (the queue's name), `{group}` (older name `{pillar}`), `{service}`, `{system}` and `{environment}`. A system with no code for a word it uses gets no link. |
| `region` | no | | Only in `deadLetterLinks`: the region the address is for (required there, and not used in `deadLetterLink`). |

<!-- file: EntityMetricFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `metric` | yes | | The metric's name. |
| `aggregation` | no | `average` | How its points over the window are added up: `average`, `total`, `count`, `maximum` or `minimum`. `backlog` and `deadLetter` may also use `last`, the newest point of the window (what is there now, not the worst of the last minutes). Azure Monitor has no such aggregation, so the maximum of each grain is asked for and the newest grain is read. `throughput` cannot use `last`. |

<!-- file: EntityPatternFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `match` | yes | | A regular expression with the group `service` (required: the code of the system that reads the entity), optionally `group` (older name `pillar`: the code or id of the reader's group), and optionally both `producerGroup` (older name `producerPillar`) and `producer` (never one alone), as in `patterns` above. |
| `consumer` | no | `worker` | The role of the system that reads the entity (`worker`, `api`, ...). |

<!-- file: EntityFlowFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `match` | yes | | A regular expression with the named group `group` (older name `pillar`): the group's code (or id). |
| `direction` | yes | | `sent` (what arrives in this entity is what the pillar sends to the other pillars) or `received` (what the other pillars send to it). |

The thresholds that turn a waiting count amber and red are `backlogCount` in the defaults. With the `outgoing` metric a worker is judged by how long a new message waits instead, see [The wait limit](#the-wait-limit-maxwait).

### links
Finds the calls the systems really make, from the dependency data in the telemetry, and adds them to the declared `calls` and `gatewayCalls`. Without this block an environment has only the declared links.

<!-- file: LinksFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `source` | yes | | Name of a source of this file whose kind can read dependencies (with the Azure adapter, a `loganalytics` source). Its connection and login are used. The adapter of each kind says what its sources can do; `validate` names the kinds that can. |
| `query` | yes | | The query to send, a template. Holes: `{roles}` (the telemetry names of the systems asked about, double-quoted, separated by commas), `{from}` and `{to}` (UTC, ISO 8601), `{environment}` and your `scope.variables`. It returns one row for each caller and address with the columns `caller` (a telemetry name), `host` and `days` (an array of the days it was seen on); `path` and `calls` may be left out. The store does the counting; no raw rows come back. |
| `interval` | no | `1h` | How often it reads, for example `30m`. A number and `s`, `m`, `h` or `d`. |
| `firstRead` | no | `7d` | How far back the first read looks, and the longest gap a later read covers. After that each read starts where the last ended. |
| `minDays` | no | `2` | The fewest different days a call must be seen on to be drawn. |
| `keepFor` | no | `30d` | How long a link stays after it was last seen. |
| `ignoreHosts` | no | none | Regular expressions for addresses that are platform noise. |
| `rules` | no | none | The ways an address becomes a system, tried in order. |
| `aliases` | no | none | Words the address uses that the registry spells differently, applied to every captured group. |
| `traffic` | no | none | Measures how much each town system sends to each API, so the outside traffic can be told from the rest (see below). Without it the split is not measured. |

<!-- file: LinkRuleFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `host` | yes | | A regular expression over the host, with named groups `(?<name>...)`. |
| `path` | no | none | A regular expression over the path, for a gateway that names the destination in it. |
| `target` | yes | | The system id, written with `{name}` holes for the named groups and `{callerGroup}` (older name `{callerPillar}`) for the group of the caller. A rule whose result is not a system of the town is skipped. A captured group named `service` may hold the service's name or its `serviceCode` (in the pillar the address names, else the caller's): when it is not a service name, the pillar's `serviceCode` finds the service, so one rule serves addresses written with short codes. An entry in `aliases` wins over that lookup; a code shared by two services of a pillar is never guessed. |
| `gateway` | no | `false` | The call goes through the API gateway, so it is drawn as one (to a system on another island). |

<!-- file: TrafficFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `query` | yes | | The query, a template with the same holes as the links query. It returns one row for each caller and address over the window with the columns `caller`, `host` and `calls` (the estimated calls, corrected for sampling); `path` for a gateway. No `days` column is needed. |
| `shareWindow` | no | `1h` | How far back each read looks. A longer window gives steadier shares. |
| `minCalls` | no | `20` | Below this many observed calls to an API the share is too noisy to trust: the last good share stands and is marked estimated. |
| `interval` | no | `5m` | How often it reads. |

Found links are saved under `_discovered/links/<environment>/` in the town's folder (one file for each pillar, plus `state.yaml`), never in a pillar file, and are meant to stay out of version control. Addresses no rule explains, no ignore pattern covers and no vendor `domains` entry names are listed under Notices.

Azure adapter example, in KQL:

```yaml
links:
  source: logs
  query: |
    AppDependencies
    | where TimeGenerated between (datetime({from}) .. datetime({to}))
    | where AppRoleName in~ ({roles})
    | extend u = parse_url(Data)
    | summarize days = make_set(startofday(TimeGenerated)), calls = sum(ItemCount)
        by caller = AppRoleName, host = tostring(u.Host), path = tostring(u.Path)
  ignoreHosts: ['^169\.254\.']
  rules:
    - { host: '^(?<service>[a-z-]+)\.services\.example\.test$', target: '{callerGroup}.{service}' }
    - { host: '^gateway\.example\.test$', path: '^/(?<group>[a-z]+)/(?<service>[a-z-]+)/', target: '{group}.{service}', gateway: true }
  aliases: { pay: payments }
  traffic:
    shareWindow: 1h
    query: |
      AppDependencies
      | where TimeGenerated between (datetime({from}) .. datetime({to}))
      | where AppRoleName in~ ({roles})
      | extend u = parse_url(Data)
      | summarize calls = sum(ItemCount)
          by caller = AppRoleName, host = tostring(u.Host), path = tostring(u.Path)
```

### apis
What the API explorer shows in a live town: the APIs a gateway publishes, their operations and their policies. Nothing is polled: the lists are read when someone opens the explorer, kept for `cacheFor`, and values that look like secrets in a policy are masked before they leave the server. An API belongs to a system by the host of its backend address (the `links` rules, vendor domains and `resourceHosts` decide), never by its name. A demo town makes its own APIs and needs none of this.

<!-- file: ApisFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `source` | yes | | Name of a source of this file whose kind can read APIs (with the Azure adapter, an `apimanagement` source). Its connection and login are used. |
| `gateway` | yes | | The system (a gateway) whose resources are read. Every resource of that system in every region is read. |
| `merge` | no | `false` | When the gateway exists once in each region and holds copies of the same APIs, show each API once (matched by name) and flag what differs between regions. |
| `resourceHosts` | no | none | Backend host templates that belong to a system by its resource name, for example `{name}.example.net`; `{name}` is the name of a discovered resource. A name that two systems share is ignored. |
| `cacheFor` | no | `1h` | How long a read is kept before it is read again. |

### logs
What a system's Logs tab shows in a live town. Nothing is polled: when someone opens the tab, one query for that system's telemetry name goes to the named source, over the last `window`, and the answer is not kept. It never affects health. The tab has four separate sections so a flood in one never hides another: 5xx requests, slow requests (over the system's own `slaLatencyMs`), warnings and errors, and exceptions. Repeats are one line with a count, newest first. A worker, a function or anything else that does not answer requests gets only the logs and exceptions sections. A demo town makes its own entries and needs none of this.

<!-- file: LogsFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `source` | yes | | Name of a source of this file whose kind can read logs (with the Azure adapter, a `loganalytics` source). Its connection and login are used. The adapter of each kind says what its sources can do; `validate` names the kinds that can. |
| `query` | yes | | The query to send, a template. Holes: `{roles}` (the system's telemetry name, double-quoted), `{from}` and `{to}` (UTC, ISO 8601), `{window}` (for example `4h`), `{windowSeconds}`, `{slaMs}` (the system's own latency SLA), `{kind}` (`api`, `worker` and so on), `{environment}` and your `scope.variables`. It returns one row for each kind of entry with the columns `section` (`failed`, `slow`, `logs` or `exceptions`), `at` (the newest time) and `text`; `count` (default 1), `level` (`info`, `warn` or `error`, or a number where 2 is a warning and 3 and up an error), `durationMs` and `result` (a status code, say) may be left out. The store does the grouping; no raw rows come back, and none are cut off. |
| `window` | no | `4h` | How far back it looks, for example `30m`. |
| `links` | no | none | Links in the header of a section that open the telemetry store's own search already filtered to the system, 0 to n, each `{ name, section, resources, url }`. `section` is `failed`, `slow`, `logs` or `exceptions`; `resources` names a `scope.assets` rule, and each resource it finds gets its own link (its name is added to the link's name when there is more than one). The url starts with `https://` (or `http://`) written out and may use `{resourceId}`, `{resourceIdTwice}` (the id percent-encoded twice, for portals that nest it), `{resourceName}`, `{role}`, `{from}`, `{to}`, `{windowMs}`, `{environment}` and your `scope.variables`; every value is percent-encoded. |

Each entry of `logs.links`:

<!-- file: LogLinkFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `name` | yes | | The words on the link. |
| `section` | yes | | The section whose header carries it: `failed`, `slow`, `logs` or `exceptions`. |
| `resources` | yes | | The name of a `scope.assets` rule; each resource it finds gets its own link. |
| `url` | yes | | The address template, starting with `https://` or `http://` written out. |

Azure adapter example, in KQL:

```yaml
logs:
  source: logs
  window: 4h
  query: |
    union
      (AppRequests | where TimeGenerated between (datetime({from}) .. datetime({to})) and AppRoleName in~ ({roles})
        | where toint(resultCode) >= 500
        | summarize count = count(), at = max(TimeGenerated), durationMs = max(DurationMs)
            by section = "failed", text = strcat(name), result = resultCode),
      (AppTraces | where TimeGenerated between (datetime({from}) .. datetime({to})) and AppRoleName in~ ({roles}) and SeverityLevel >= 2
        | summarize count = count(), at = max(TimeGenerated), level = max(SeverityLevel)
            by section = "logs", text = Message)
  links:
    - { name: 5xx in search, section: failed, resources: telemetry-store, url: "https://search.example.test/{resourceIdTwice}?service={role}&from={from}&to={to}" }
```

### credentials
<!-- file: CredentialFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `kind` | yes | | A login kind of a loaded adapter. The Azure adapter's kinds are `azure-cli`, `default`, `managed-identity` and `service-principal`. |
| `tenantId` | no | the login's own | Directory to sign in to. |
| `clientId` | no | none | App registration (service principal) or user-assigned identity (managed identity). |
| `clientSecretEnv` | no | none | Name of the environment variable that holds a service principal's secret. The secret itself never goes in a file. |

### scope
How pillars and systems map onto the cloud provider: the **account** a pillar lives in (an Azure subscription, an AWS account, a GCP project) and the **telemetry store** its telemetry is in (on Azure, a Log Analytics workspace). The keys use these neutral words. Each key that once had an Azure name still reads under it, so a file written with the Azure names loads unchanged; the Azure name is given beside each key below. Write one spelling of a key per block: a block that sets both (for example `account` and `subscription`) is an error that names both keys and the line.

<!-- file: ScopeFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `inventory` | no | none | Name of the source that lists resources: one whose kind can read an inventory (with the Azure adapter, a `resourcegraph` source). Without it, any such source of the file. |
| `telemetryStore` | no | none | The telemetry store, by name or wildcard (a template), looked up in the inventory: exactly one must match. An id or resource id is used as given. Azure name: `workspace` (a Log Analytics workspace). |
| `telemetryStoreId` | no | none | The telemetry store's id (a GUID or resource id), a template. Wins over `telemetryStore`, and nothing is looked up. Azure name: `workspaceId`. |
| `variables` | no | none | Your own names for use in templates. `environment`, `group` and `groupId` are taken. |
| `account` | no | none | How a pillar finds its account, by exactly one of `nameLike` or `tag` (see below). Azure name: `subscription`. |
| `groupAccounts` | no | none | Group id → the id of the account that holds its resources, for groups named instead of found. `hub` is accepted too, so the hub's gateway and broker find their resources and portal links. Older name: `pillarAccounts`. Azure name: `pillars`. Set one of the three. |
| `resources` | no | none | Rules that find a system's cloud resources. |
| `telemetryRole` | no | none | Template for a system's telemetry name when it gives none. Holes: `{system}`, `{service}`, `{name}`, `{role}`, `{group}`, `{groupId}` (older names `{pillar}`, `{pillarId}`), your `variables` and `{environment}`. |
| `links` | no | none | Addresses that open a resource in a portal or console, shown beside each resource in the Config tab. |
| `cloud` | no | none | What the cloud is called in your words (for example `Azure`). A system whose app the inventory cannot find reads "not found in <cloud>"; without it, "not found in the inventory". A provider health report on the dashboard reads "<cloud> incident" ("Cloud incident" without it). |
| `assets` | no | none | Resources that are not systems but stand as small buildings without health (a secrets store, a storage account). See below. |
| `regions` | no | location, as is | How a service's region is read and named, and when a lopsided split of requests is flagged. |
| `queries` | no | the adapter's own | Replace the inventory source's queries. What they look like is the inventory adapter's (for the Azure adapter, Resource Graph queries). |

An `account` rule (in `scope`, a resource rule or an asset rule):

<!-- file: AccountRuleFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `nameLike` | no | none | Account name pattern, a wildcard (a template over `{group}` (the group's code), `{groupId}` (older names `{pillar}`, `{pillarId}`) and your `variables`, for example `{group}-{env}-*`). Give exactly one of `nameLike` and `tag`. |
| `tag` | no | none | Match by tag instead. Give exactly one of `nameLike` and `tag`. |

<!-- file: TagRuleFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `key` | yes | | Tag name. |
| `value` | no | any | Tag value (a template). |

<!-- file: ResourceRuleFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `name` | yes | | Name that `metrics` entries refer to. |
| `types` | yes | | Cloud resource types the rule looks at, for example a plan or an account type. |
| `pattern` | yes | | A regular expression over a resource's name with named groups: `service` (required), and optionally `role`, `group` (older name `pillar`), `region`, `tenant`. |
| `roles` | no | all roles | Limit the rule to systems of these roles. |
| `serviceTag` | no | none | Tag that carries the service. |
| `tenantNameTag` | no | none | Tag that carries a tenant's friendly name. |
| `instances` | no | none | Query expression for how many instances a resource runs. |
| `state` | no | none | Query expression that reads a resource's app state as text. A system whose rule has it shows Running, Stopped (a building under construction) or, when the inventory has no such app, Missing (grey, "not found in" the `cloud` you name). |
| `running` | with `state` | | The values of `state` that mean the app runs; any other value is shown as stopped. The core knows no state words. |
| `account` | no | the system's pillar's | Which accounts this rule looks in, by `nameLike` (a template over your `variables` and `{environment}`) or by `tag` (`key`, `value`), exactly one of the two. For resources that live apart from their pillar, such as the hub's gateway or message broker. Azure name: `subscription`. |

<!-- file: AssetRuleFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `name` | yes | | Names the rule (lowercase kebab-case). |
| `label` | yes | | What the resource is, in the drawer's words (for example `Secrets store`). |
| `shape` | no | `box` | How the building looks: `box`, `vault`, `store`, `settings` or `observatory`. |
| `types` | yes | | The resource types it applies to. They are looked for in each pillar's account (or, with `island: hub`, in the accounts `account` names). |
| `pattern` | yes | | Regular expression over the resource's name. Optional named groups: `service` (matched with a system's `serviceCode`; a match stands the building beside that service's pad, otherwise it stands in the pillar's back yard), `group` (older name `pillar`: another group's resource is left out) and `region`. On the hub only `region` is allowed. |
| `island` | no | the pillar it is found in | `hub` stands the building on the hub island, in the cluster `group` names. It belongs to no pillar and no service. |
| `group` | with `island: hub` | | The cluster of buildings it stands in on the hub, named on a sign (for example `Shared telemetry`). Rules with the same group share a cluster. |
| `account` | no | the pillars' accounts | With `island: hub`: which accounts to look in, by `nameLike` (a template over your `variables` and `{environment}`) or by `tag` (`key`, `value`), exactly one of the two. Use it when the shared resources live in an account of their own. Azure name: `subscription`. |

<!-- file: RegionsFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `tag` | no | none | Tag of a resource that says its region. Without it, the `region` group of the rule's pattern, else the location the cloud gives. |
| `names` | no | none | Region value → the label to show (for example `us-east-1: East` or `eu-west: EU`). A value without a label is shown as it is. |
| `skew` | no | `0.9` | The share of a service's requests one region may take, while another region runs instances, before the town flags it. Above `0.5` and at most `1`; `1` never flags. Needs the source's `regionQuery`. |

<!-- file: ResourceLinkFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `name` | yes | | The words on the link, for example `Cloud portal`. |
| `url` | yes | | A template that starts with `https://` (or `http://`) written out. Holes: `{resourceId}`, `{name}`, `{type}`, `{region}`, `{accountId}` (Azure name: `{subscriptionId}`), `{tenantId}`, `{tenantName}`, `{environment}` and your `variables`. Values are percent-encoded (a resource id keeps its slashes). An address that does not come out as a valid `http`/`https` address is dropped for that resource. The app never calls it. |
| `types` | no | all types | Only resources of these types get the link. |

<!-- file: ScopeQueriesFile -->
| Key | Required | Default | Meaning |
|---|---|---|---|
| `accounts` | no | the adapter's own | Query that lists the accounts. Azure name: `subscriptions`. |
| `resources` | no | the adapter's own | Query that lists resources. |
| `telemetryStores` | no | the adapter's own | Query that lists the telemetry stores, to find the one `telemetryStore` names. Azure name: `workspaces`. |

## fake.yaml and stories/
Used only by a town with `mode: demo`; the validator rejects them in a live town. They script the fake source and the story bar (`fake.yaml` also takes `regions: { name: weight }` per service, and `parts: [name, ...]` on a database, with or without a database for each tenant, which gives it (or each tenant's database) those pieces with capacity of their own next to its shared pool; a story or the Break panel can saturate one with a target like `ldg.ledger-db/audit-log`, `ldg.ledger-db#acme/audit-log` or, for a database with no tenants, `hub.reference-db/rates`; `fake-assets.yaml` lists the basic buildings) and are described in the sample folders (`config/galactic-credit/fake.yaml`, `config/galactic-credit/stories/`).
