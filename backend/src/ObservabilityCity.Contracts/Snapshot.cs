using System.Text.Json.Serialization;

namespace ObservabilityCity.Contracts;

// The C# records in this file are the source of truth for the wire format.
// contracts/openapi.json and frontend/src/contracts.ts are generated from them (see README).

/// <summary>What a building is. The renderer maps each kind to a model through the active theme.</summary>
[JsonConverter(typeof(JsonStringEnumConverter))]
public enum NodeKind
{
    Api,
    Worker,
    Database,
    Cache,
    Function,
    Gateway,
    Broker,
    Egress,
}

/// <summary>
/// Whether the cloud runs a system's app: Running, Stopped (switched off on purpose, drawn as a building under construction) or Missing (the inventory was
/// read and has no such app, drawn grey as "not found in" and the cloud's name). A system whose environment does not read an app state has none (null).
/// </summary>
[JsonConverter(typeof(JsonStringEnumConverter))]
public enum AppState
{
    Running,
    Stopped,
    Missing,
}

/// <summary>How one scheduled job of a function building stands: Ok (ran and succeeded, or not due yet), Failed (its last run failed) or Overdue (it should have run by now and has not).</summary>
[JsonConverter(typeof(JsonStringEnumConverter))]
public enum JobStatus
{
    Ok,
    Failed,
    Overdue,
}

/// <summary>Who a tenant is: a paying customer, a test tenant (smoke tests, QA, sandboxes), or one the data shows that the environment does not list.</summary>
[JsonConverter(typeof(JsonStringEnumConverter))]
public enum TenantKind
{
    Customer,
    Test,
    Unknown,
}

/// <summary>Overall state after the rules ran. Stale means no fresh data and is never shown as healthy.</summary>
[JsonConverter(typeof(JsonStringEnumConverter))]
public enum HealthState
{
    Healthy,
    Degraded,
    Down,
    Stale,
}

/// <summary>
/// One building: a system or a hub resource, with the numbers the renderer turns into visuals.
/// Service names the group of buildings that belong together (for example an API, its worker and its database), so they are drawn side by side.
/// External marks systems that outside callers reach, which the renderer draws as a different kind of traffic.
/// Calls lists the ids of the systems this one calls directly, as declared in the registry. GatewayCalls lists systems on other islands it reaches through the API gateway.
/// Load is the share of capacity in use (0 idle, 1 full, above 1 saturated); each source works it out its own way.
/// Cpu and Memory are the share in use across a service's instances (0 to 1). Utilisation is the share of provisioned capacity a data store
/// uses (for example request units consumed against the maximum set), and Throttled is the share of requests it turned away. A source leaves out
/// what it cannot measure (null), and the renderer shows only what is there.
/// ErrorRate is the share of failed requests: 5xx responses, timeouts and unhandled exceptions. Client errors (4xx) are not failures, and 429 is counted as throttling.
/// For a message consumer, QueueDepth is the messages waiting, OldestMessageSeconds the age of the oldest one (how late the consumer is), and DeadLetters the
/// messages parked in the dead-letter queue. Sources that cannot tell leave them null.
/// Tenants is set only for a data store that keeps one database per tenant (its registry entry has a tenantPattern): one unit for each tenant, and null
/// for every other system. Utilisation and Throttled of such a store are the worst of its tenants' that count: customers and unknown tenants, and
/// test tenants only when there are no others, held below the red thresholds, so a test tenant's trouble shows amber on its own unit and never turns the building red.
/// OutsideRequestsPerSecond and Inbound say where an API's traffic comes from, once the environment measures it (links.traffic): the part no town system explains,
/// which arrives at the airport, and the part each town system sends. Both are null while nothing measures it; the renderer then shares the rate evenly between the
/// declared callers. InboundEstimated says the share stands on too few calls and is the last good one.
/// Queues lists the queues a message consumer reads, each with its backlog, dead letters and a link to its dead letters (null: not read, or none).
/// App says whether the cloud runs the app (see <see cref="AppState"/>); Jobs lists the scheduled jobs of a function building; Regions lists a service's regions
/// when it runs in two or more, and the instances, Cpu and Memory above are then those of its worst region. A count of instances of 0 is never sent: it is not known, so
/// "instances" is in Absent.
/// Reason is a short plain-text line saying why the state is Degraded or Down ("error rate 2.4%, latency 640 ms"), built with the same thresholds that decided the state; null for a healthy or grey system.
/// BacklogCountAmber and BacklogCountRed are the number of waiting messages that turns the system amber (and the line past it), null when the system has no such rule: the reason
/// the browser gives for an amber system has to name the same line.
/// WaitAmberSeconds and WaitRedSeconds are the longest a new message may wait for this system's queues at the time of the reading (the limit that holds then, a daily window's or the system's own), null when no limit is set and the count is judged instead.
/// UrgentLatencyMs is the latency (in ms) from which the executive summary calls a slow system urgent: its latency line times the multiple config gives (<c>urgentLatencyMultiple</c>), null when none is set. It changes no colour.
/// ServiceCode is the short code config gives the system's service (<c>serviceCode</c>), null when it has none or it is the service's own name: the town shows it on the service's sign and
/// search finds the system by it.
/// Absent lists the signals no source is configured for (requests, errors, latency, instances, cpu, memory, utilisation, throttled, backlog, deadLetters). They are not
/// zero and not grey: the number in the matching field means nothing, health ignores it and the renderer shows nothing for it. A system whose signals are all absent has no
/// source at all; it is Stale in State, but it is not grey and it is not counted as missing data.
/// Limit and Parts are for a database that has no tenant databases of its own: the capacity provisioned for it, and the pieces it is split into (see <see cref="TenantUnitSnapshot"/>, which
/// carries the same two for each tenant). Utilisation and Throttled are then the worst of its parts. Null when the source does not read them, or the database has tenants.
/// </summary>
public sealed record NodeSnapshot(
    string Id,
    string Name,
    NodeKind Kind,
    string? Service,
    bool External,
    HealthState State,
    int InstancesTotal,
    int InstancesHealthy,
    double Load,
    double? Cpu,
    double? Memory,
    double? Utilisation,
    double? Throttled,
    double? QueueDepth,
    double? OldestMessageSeconds,
    double? DeadLetters,
    double RequestsPerSecond,
    double ErrorRate,
    double LatencyMs,
    double SlaLatencyMs,
    double ErrorAmber,
    double ErrorRed,
    double ResourceAmber,
    double ResourceRed,
    double ThrottleAmber,
    double ThrottleRed,
    double BacklogAmber,
    double BacklogRed,
    IReadOnlyList<string> Calls,
    IReadOnlyList<string> GatewayCalls,
    DateTimeOffset? LastUpdated,
    IReadOnlyList<TenantUnitSnapshot>? Tenants,
    IReadOnlyList<string> Absent,
    bool Quiet = false,
    double? OutsideRequestsPerSecond = null,
    IReadOnlyList<InboundLinkSnapshot>? Inbound = null,
    bool InboundEstimated = false,
    AppState? App = null,
    IReadOnlyList<JobSnapshot>? Jobs = null,
    IReadOnlyList<RegionSnapshot>? Regions = null,
    IReadOnlyList<QueueSnapshot>? Queues = null,
    string? Reason = null,
    IReadOnlyList<SourceAgeSnapshot>? Sources = null,
    DatabaseEngineSnapshot? Engine = null,
    double? BacklogCountAmber = null,
    double? BacklogCountRed = null,
    string? ServiceCode = null,
    IReadOnlyList<RouteSnapshot>? Routes = null,
    IReadOnlyList<MethodSnapshot>? Methods = null,
    double? Limit = null,
    IReadOnlyList<PartSnapshot>? Parts = null,
    double? WaitAmberSeconds = null,
    double? WaitRedSeconds = null,
    double? UrgentLatencyMs = null);

/// <summary>
/// What a database runs on, from town.yaml databaseEngines: Id as pillar files write it, Name as shown (Cosmos DB), Type the id of its family (document)
/// and TypeName the family as shown (Document).
/// </summary>
public sealed record DatabaseEngineSnapshot(string Id, string Name, string Type, string TypeName, string? PartLabel = null);

/// <summary>
/// A source that feeds a system: its name, how many seconds ago it last answered, whether that is fresh enough to show, and the signals it supplies. A source that is
/// not fresh leaves its signals out of the system (they are listed in Absent) while the others carry on.
/// </summary>
public sealed record SourceAgeSnapshot(string Source, int AgeSeconds, bool Fresh, IReadOnlyList<string> Signals);

/// <summary>
/// One queue a consumer reads: what waits in it and what is dead-lettered (each null when nothing measures it), and Link, the address that opens its dead letters in the
/// support tool the environment names (entities.deadLetterLink), null when it names none. DeadLetterRegions says in which region the dead letters are, when the broker spans several.
/// OutPerSecond is how many messages a second the consumers took out of the queue, WaitSeconds how long a message arriving now would wait before one is picked up (the backlog divided by that rate; null when it is not known or nothing is taken out), and Stalled says messages wait and none are taken out. All three are null when the source does not measure the rate.
/// QueueLinks open the queue's own page in the cloud portal, one for each namespace that holds it (entities.queueLink), null when the environment names none.
/// </summary>
public sealed record QueueSnapshot(string Name, double? Backlog, double? DeadLetters, ResourceLink? Link = null, double? PerSecond = null,
    IReadOnlyList<MessageTypeSnapshot>? Types = null, int? TypesCut = null, IReadOnlyList<DeadLetterRegionSnapshot>? DeadLetterRegions = null, IReadOnlyList<QueueLinkSnapshot>? QueueLinks = null,
    double? OutPerSecond = null, double? WaitSeconds = null, bool? Stalled = null);

/// <summary>The address of a queue's own page in the cloud portal, in one namespace. Label is the namespace's region as the environment calls it, null when the queue is in one namespace only.</summary>
public sealed record QueueLinkSnapshot(string Name, string Url, string? Label = null);

/// <summary>The dead letters of a queue in one region, with Link, the address that opens them in that region's support tool (null when the environment names none). Listed only for a broker that spans more than one region, and only for the regions that hold some. Label is the region as the environment's scope.regions.names calls it (the raw name when it names none).</summary>
public sealed record DeadLetterRegionSnapshot(string Region, double Count, ResourceLink? Link = null, string? Label = null);

/// <summary>The messages a second of one kind a queue handled, when the environment measures it (typesQuery). A queue's Types are highest first, up to a ceiling; TypesCut counts the quietest kinds beyond it that are left out.</summary>
public sealed record MessageTypeSnapshot(string Type, double PerSecond);

/// <summary>
/// A resource that is not a system but stands in the town as a small building without health (a key vault, a storage account). Label is what it is
/// ("Key vault"), Shape how it is drawn, Service the service whose pad it stands beside (null: it belongs to the pillar and stands in its back yard),
/// Region where it lives when the cloud says. Links are the addresses that open it somewhere else.
/// On the hub island Group names the cluster of buildings it stands in (for example "Monitoring"); it is null on a pillar's island.
/// </summary>
public sealed record AssetSnapshot(string Id, string Name, string Label, string Shape, string? Service, string? Region, IReadOnlyList<ResourceLink>? Links, string? Group = null);

/// <summary>
/// One scheduled job of a function building in one region: Status, when it last ran (LastRun) and when its schedule says it runs next (Next); both null
/// when the logs gave none. Region is the region label of the app that runs it, null when the system runs in one region only.
/// </summary>
public sealed record JobSnapshot(string Name, string? Region, JobStatus Status, DateTimeOffset? LastRun, DateTimeOffset? Next);

/// <summary>
/// One region of a service that runs in two or more (see the region view). Label is the region as the town names it. Instances, Cpu and Memory are that region's
/// own, each null when nothing reports it. Share is the part of the service's requests the region took (0 to 1, null when nothing measures it); Skewed marks the region that takes more than the environment allows (scope.regions.skew) while another region runs instances. The building's own numbers are those of its worst region, the one with the highest CPU or memory.
/// </summary>
public sealed record RegionSnapshot(string Region, string Label, int? Instances, double? Cpu, double? Memory, double? Share = null, bool Skewed = false);

/// <summary>
/// One call an API serves, when the environment measures them (routesQuery): the HTTP method and the route as the telemetry names it (the template, not the address), its requests
/// a second over the window and the share of them that failed (0 to 1). A system's Routes are its busiest ones, highest rate first.
/// </summary>
public sealed record RouteSnapshot(string Method, string Route, double PerSecond, double ErrorRate);

/// <summary>How an API's requests divide by HTTP method (GET, POST, PUT...): the requests a second of each and its share of all of them (0 to 1). Worked out from every route the source returned, not only the busiest ones. Highest rate first.</summary>
public sealed record MethodSnapshot(string Method, double PerSecond, double Share);

/// <summary>What one town system sends to an API, in requests per second.</summary>
public sealed record InboundLinkSnapshot(string From, double RequestsPerSecond);

/// <summary>
/// One tenant's database of a multi-tenant data store. Database is its real name (the store's tenantPattern with the tenant id put in).
/// State is Healthy, Degraded (amber: running hot or throttling), Down (red: past the red thresholds, never for a test tenant) or Stale (no database found, or no fresh data).
/// Utilisation and Throttled are this database's own share of provisioned capacity in use and share of requests turned away.
/// Limit is the capacity provisioned for it as a number in the store's own unit (request units per second for Cosmos), when the source reads one;
/// null for a serverless database or a source that is not asked for it.
/// Idle is true when the source got no number for its utilisation and the town was told to read that as no use (whenEmpty: idle); the 0 shown is then an assumption.
/// Kind Unknown is a tenant the data shows that the environment does not list.
/// Parts is set when the source splits the database by the capacity its pieces draw on (see <see cref="PartSnapshot"/>); Utilisation and Throttled are then
/// the worst of its parts. Null when the source does not split it.
/// </summary>
public sealed record TenantUnitSnapshot(
    string Id,
    string Name,
    TenantKind Kind,
    string Database,
    HealthState State,
    double? Utilisation,
    double? Throttled,
    double RequestsPerSecond,
    double? Limit = null,
    bool? Idle = null,
    IReadOnlyList<PartSnapshot>? Parts = null);

/// <summary>Whether a part of a database draws on capacity shared with other pieces (the database's shared pool) or on capacity of its own.</summary>
[JsonConverter(typeof(JsonStringEnumConverter))]
public enum PartKind
{
    /// <summary>The database's shared capacity: every piece that has none of its own draws on it, and they throttle together.</summary>
    Shared,
    /// <summary>A piece with capacity of its own (a container with its own throughput): it can throttle while everything else is fine.</summary>
    Dedicated,
}

/// <summary>
/// One piece of a database that has its own capacity to run out of: the shared pool, or one dedicated piece. Name is the piece's name as the engine calls it
/// (empty for the shared pool). State is worked out from the part's own numbers with the database's thresholds. Utilisation and Throttled are this part's own
/// share of its capacity in use and of its requests turned away; Limit is the capacity it has, in the engine's unit.
/// </summary>
public sealed record PartSnapshot(
    string Name,
    PartKind Kind,
    HealthState State,
    double? Utilisation,
    double? Throttled,
    double RequestsPerSecond,
    double? Limit = null,
    bool? Idle = null);

/// <summary>A town the server can show (Galactic Credit, Droid Shop). Each has its own registry, its own environments and its own stream of snapshots.</summary>
public sealed record TownSummary(string Id, string Name, bool IsDefault);

/// <summary>An environment the server can show (dev, staging, prod). Each has its own sources, its own tenants and its own stream of snapshots.</summary>
public sealed record EnvironmentInfo(string Id, string Name, bool IsDefault);

/// <summary>
/// A tenant of this environment. Share is the part of the environment's tenant traffic it brings (0 to 1, all tenants add up to 1),
/// which decides how many of the cars carry its name. NotFound is true for a tenant the environment lists that no tenant database reports, while the
/// tenant stores are reporting: a mistyped id, or a tenant that has gone.
/// </summary>
public sealed record TenantInfo(string Id, string Name, TenantKind Kind, double Share, bool NotFound = false);

/// <summary>
/// An open incident assigned to a group. Severity runs from 1 (worst) to 4 (minor), as in the incident tool. The renderer turns the worst
/// open incident of a group into weather over its island.
/// </summary>
public sealed record IncidentSnapshot(
    string Id,
    string Title,
    int Severity,
    DateTimeOffset StartedAt);

/// <summary>
/// A resource the cloud itself reports as Degraded or Unavailable (a cloud health report): State is "Degraded" or "Unavailable", Previous what it was before and Cause why, as the cloud
/// said (null when it gave none), Since when the event started. Resource is the resource's name. NodeId and GroupId say the building and the island that own the resource; both are null
/// for a resource no system of the town owns, which the lists show without a place to go to. Summary is the cloud's own one-line title for the event, when it has one. Tenant is the tenant the resource belongs to (its friendly name when the scope has one), for a resource kept per tenant such as a database; null otherwise. Id stays the same
/// for as long as the same event lasts.
/// </summary>
public sealed record HealthEventSnapshot(
    string Id,
    string Resource,
    string State,
    string? Previous,
    string? Cause,
    DateTimeOffset Since,
    string? NodeId,
    string? GroupId,
    string? Summary = null,
    DateTimeOffset? ResolvedAt = null,
    string? Tenant = null);

/// <summary>
/// A message broker topic of the island it is listed under: Name is the full topic name, Service the service that publishes it (for a hub topic listed
/// by a short name, that name), or null for a topic that belongs to the island as a whole.
/// </summary>
public sealed record TopicSnapshot(string Name, string? Service);

/// <summary>
/// A worker reading a topic. Publisher is the id of the island that owns the topic, Consumer the id of the worker.
/// </summary>
public sealed record SubscriptionSnapshot(string Topic, string Publisher, string Consumer);

/// <summary>A scheduled job the pillar's file maps to services: System is the function's id, Job its name in the logs, Services the services of the island it starts work for.</summary>
public sealed record ScheduleSnapshot(string System, string Job, IReadOnlyList<string> Services);

/// <summary>
/// The topics an island publishes and the subscriptions its workers hold. Both empty means the island has no messaging, and no pier.
/// Schedules maps the island's scheduled jobs to the services they start work for: the boats of a scheduler sail by it.
/// </summary>
public sealed record MessagingSnapshot(
    IReadOnlyList<TopicSnapshot> Topics,
    IReadOnlyList<SubscriptionSnapshot> Subscriptions,
    IReadOnlyList<ScheduleSnapshot>? Schedules = null);

/// <summary>
/// An island (a pillar, a team, ...) or the hub island. IsLostFound marks the island that collects systems no group owns.
/// ConfigError is set when the group's registry file is broken and was skipped: the island is drawn as a "config error" island
/// with no buildings, and the text says what is wrong. It is null for every healthy island.
/// Incidents are the open incidents assigned to this group (empty when the sky is clear).
/// HasBridge says whether a bridge joins the island to the hub: in a hub-and-spoke town it has an API, or a call link crosses its coast; in a town
/// whose islands call each other directly, a call link to or from the hub's shared resources. HasRingBridge says whether a bridge joins the island's
/// back gate to the outer ring road: a third party to reach and, in a direct town, every call that does not involve the hub. Without a bridge the
/// island is reached only by boat (or by nothing at all). Messaging lists its topics and subscriptions; an island with neither has no pier. The renderer
/// builds only the connectors that these say exist. Assets are the island's resources that stand as basic buildings (see <see cref="AssetSnapshot"/>); null or empty: none.
/// </summary>
public sealed record GroupSnapshot(
    string Id,
    string DisplayName,
    string Color,
    bool IsHub,
    bool IsLostFound,
    string? ConfigError,
    IReadOnlyList<IncidentSnapshot> Incidents,
    bool HasBridge,
    bool HasRingBridge,
    MessagingSnapshot Messaging,
    IReadOnlyList<NodeSnapshot> Nodes,
    IReadOnlyList<AssetSnapshot>? Assets = null,
    PillarFlowSnapshot? Flow = null);

/// <summary>
/// What a whole pillar sends to the other pillars and receives from them through the broker, in messages a second averaged over WindowSeconds (the window of the source that reads it).
/// A side the environment does not measure is null; 0 means it was measured and nothing moved.
/// </summary>
public sealed record PillarFlowSnapshot(double? SentPerSecond, double? ReceivedPerSecond, int WindowSeconds);

/// <summary>
/// A third party outside the town (a credit bureau, a data warehouse). Node carries its health, worked out from our own calls to it:
/// request rate, error rate and latency of the calls that go out, with the vendor's own thresholds. CalledBy lists the ids of our systems that call it.
/// A vendor with several services has one VendorSnapshot for each, all with the same IslandId (and IslandName): they stand on one island. Without IslandId the
/// vendor is its own island. Internal marks the company's own services outside the monitored platform. Calls lists the ids of the town systems the building was
/// seen calling through the API gateway (null when none).
/// </summary>
public sealed record VendorSnapshot(
    NodeSnapshot Node,
    IReadOnlyList<string> CalledBy,
    string? IslandId = null,
    string? IslandName = null,
    bool Internal = false,
    IReadOnlyList<string>? Calls = null);

/// <summary>
/// Someone outside the town (an app, a partner) and the external systems it reaches. RequestsPerSecond is the traffic it brings in, the
/// share of each external system's rate that falls to it when several outside callers reach the same system.
/// </summary>
public sealed record ExternalCallerSnapshot(
    string Id,
    string Name,
    double RequestsPerSecond,
    IReadOnlyList<string> Calls);

/// <summary>
/// Traffic that crosses from one group to another (or to a vendor): the dependency overlay draws an arc for each.
/// From is a group id. To is a group id or a vendor id. RequestsPerSecond adds up the calls between the two; until a source reports each link's own rate,
/// a system's rate is shared evenly between the systems that call it.
/// </summary>
public sealed record DependencySnapshot(
    string From,
    string To,
    double RequestsPerSecond);

/// <summary>The town's headline numbers. DeadLetters adds up the dead-letter queues of every consumer that reports one.</summary>
public sealed record TownTotals(
    double RequestsPerSecond,
    double ErrorRate,
    double LatencyMs,
    int Degraded,
    int Down,
    int Incidents,
    double DeadLetters);

/// <summary>
/// The whole town at one moment. This is what is pushed to the browser.
/// Notices are problems with the configuration that did not stop the town: a reload that failed (the last good registry is still shown),
/// a call link that points nowhere and was dropped. The renderer lists them in the top bar.
/// RingCapacity is how many islands stand on the first ring (town.yaml), which the renderer lays the two rings out from.
/// Vendors are the third parties, ExternalCallers feed the airport, and Dependencies are the cross-group traffic the overlay draws.
/// Environment is the id of the environment this snapshot shows (EnvironmentName its display name); Environments lists every environment the server
/// serves. Tenants are the tenants of this environment, the unknown ones the data shows included; it is empty for an environment without tenants.
/// Topology says how islands reach each other: "hub-and-spoke" (every call between islands goes through the hub's gateway) or "direct".
/// Mode is "demo" (fake data, with the Break things panel and the story bar) or "live" (real sources; nothing to break).
/// View says which islands this snapshot shows. Without a filter it is empty and the whole town is here; with one, the groups, vendors, totals,
/// callers and dependencies hold only what is on screen, and View lists what was left out and the traffic that crosses the edge.
/// IncidentFreeSince is when the islands shown last had an open incident (or, when they never did, when the server started watching); it is null while
/// one of them has one open. IncidentsSeen says whether any of them has had one since the server started, so "N hours since the last incident" is
/// not claimed for a town that has simply not been watched for long.
/// OutsideRequestsPerSecond is the traffic no town system explains, summed over the APIs on screen: what reaches the airport. It is null while the environment
/// does not measure it (links.traffic), and the airport then adds up what the outside callers bring.
/// Cloud is what the environment calls its cloud (scope.cloud), for the words "not found in ..."; null: the renderer says "the inventory".
/// InternalVendorsLabel is the town's labels.internalVendors: what its own services outside the monitored platform are called.
/// Wall is the town's wall defaults (town.yaml wall), or null when it sets none.
/// TrafficDensity is the town's trafficDensity setting: how many cars appear, as a multiple of the usual number (1).
/// HealthEvents are the resources the cloud itself reports as Degraded or Unavailable right now, worst first (see <see cref="HealthEventSnapshot"/>); null when the environment reads none.
/// With an island filter it holds the events of the islands on screen and those that belong to no building. They count in TownTotals.Incidents too.
/// </summary>
public sealed record Snapshot(
    string TownId,
    string TownName,
    string GroupLabel,
    string Environment,
    DateTimeOffset GeneratedAt,
    double DayFraction,
    TownTotals Totals,
    IReadOnlyList<string> Notices,
    IReadOnlyList<GroupSnapshot> Groups,
    IReadOnlyList<VendorSnapshot> Vendors,
    IReadOnlyList<ExternalCallerSnapshot> ExternalCallers,
    IReadOnlyList<DependencySnapshot> Dependencies,
    int RingCapacity,
    string EnvironmentName,
    IReadOnlyList<EnvironmentInfo> Environments,
    IReadOnlyList<TenantInfo> Tenants,
    string Topology,
    string Mode,
    ViewInfo View,
    DateTimeOffset? IncidentFreeSince,
    bool IncidentsSeen,
    double? OutsideRequestsPerSecond = null,
    string? Cloud = null,
    double TrafficDensity = 1,
    IReadOnlyList<string>? Notes = null,
    IReadOnlyList<SourceFreshnessSnapshot>? Sources = null,
    IReadOnlyList<HealthEventSnapshot>? HealthEvents = null,
    string InternalVendorsLabel = "Internal services",
    WallSettingsSnapshot? Wall = null);

/// <summary>
/// The town's defaults for wall mode (town.yaml wall); each is null when the town did not say, and the page then uses its own default. An address parameter on the page
/// wins over these. Light is "dusk" or "day". The whole object is null when the town sets none.
/// </summary>
public sealed record WallSettingsSnapshot(double? HoldSeconds, double? OverviewSeconds, double? OverviewIslandSeconds, string? Light);

/// <summary>
/// How fresh one configured source is: Name is the source's name in the environment file, LastRead when it last reported anything (null: not yet since the server started),
/// IntervalSeconds how often it is asked, and Overdue says it has not reported within the limit that greys a building (see StaleAfter). FirstRoundDone says the source has finished at least one round of asking since the server started, whether it worked or not (readings saved from before the restart do not count); the page keeps the town greyed until every source says so. Null on the snapshot when no source is configured.
/// </summary>
public sealed record SourceFreshnessSnapshot(string Name, DateTimeOffset? LastRead, double IntervalSeconds, bool Overdue, bool FirstRoundDone = true);

/// <summary>An island the island filter left out. Vendor is true for a third party's island (the vendor id, or the shared island id of a group of its services).</summary>
public sealed record HiddenIsland(string Id, string DisplayName, bool Vendor = false);

/// <summary>
/// Traffic between a system on screen and an island the filter left out. NodeId is the system on screen. Incoming is false when it calls a system on
/// the hidden island and true when a system there calls it. RequestsPerSecond is the traffic on the link (the callee's rate, shared evenly between its callers).
/// </summary>
/// <summary>
/// One host that calls from the town go to and no rule explains: how many calls over the days link discovery remembers, which town systems made them,
/// and on how many different days it was seen. Hosts that are a third party's or on the ignore list are never listed. Calls are sampling-corrected estimates.
/// A gateway lists its busiest paths only; MorePaths says how many more there are.
/// </summary>
public sealed record UnknownHostSnapshot(string Host, double Calls, IReadOnlyList<string> Callers, int Days, bool Gateway = false, IReadOnlyList<UnknownPathSnapshot>? Paths = null, bool VendorsOnly = false, int MorePaths = 0);

/// <summary>
/// An entry of the town's _discovered/third-parties.yaml: Kind is vendor (a third party), internal (the company's own service) or ignore. Id is what Remove
/// asks for (the vendor's id, or the ignore pattern); Name is the name shown; Host is the host it stands for. CalledBy is who calls a vendor.
/// </summary>
public sealed record AddedHostSnapshot(string Id, string Name, string Host, string Kind, IReadOnlyList<string> CalledBy);

/// <summary>
/// What the panel sends to add a rule for a path on a gateway host: the system that path belongs to. Depth is how many parts of the path the rule keeps (1 to 3; 2 when left out) and
/// Gateway whether the calls go through the API gateway (true when left out).
/// </summary>
public sealed record AddRuleRequest(string Host, string Path, string Target, int? Depth = null, bool? Gateway = null);

/// <summary>What the panel sends to add a host. The server works out who called it from what link discovery saw.</summary>
public sealed record AddHostRequest(string Host, string Kind);
/// <summary>Hides the cloud health report with this id (see HealthEventSnapshot.Id).</summary>
public sealed record DismissHealthEventRequest(string Id);

/// <summary>
/// One path on a gateway host that no rule explains, with its calls. VendorsOnly is true when only vendor buildings (the town's internal services) made them.
/// A gateway host is one a links rule reads the path of; it is not a service, so it is listed by these paths.
/// </summary>
public sealed record UnknownPathSnapshot(string Path, double Calls, bool VendorsOnly);

public sealed record OffscreenLink(string NodeId, string IslandId, string IslandName, bool Incoming, double RequestsPerSecond);

/// <summary>
/// Which islands a snapshot shows. Islands is the filter that was asked for and found (empty when there is none and the whole town is shown),
/// Unknown the ids it named that the town does not have (they are ignored), Hidden the islands left out, and Links the traffic that crosses the
/// edge of the screen. The hub is always shown.
/// </summary>
public sealed record ViewInfo(
    IReadOnlyList<string> Islands,
    IReadOnlyList<string> Unknown,
    IReadOnlyList<HiddenIsland> Hidden,
    IReadOnlyList<OffscreenLink> Links);

/// <summary>Where a setting's value comes from: the system's own entry, its pillar's defaults, the app-wide defaults.yaml, or the built-in default.</summary>
[JsonConverter(typeof(JsonStringEnumConverter))]
public enum SettingLayer
{
    System,
    Pillar,
    App,
    BuiltIn,
}

/// <summary>
/// One effective setting of a system. Key is its name in the YAML (errors.amber), Value what the app uses, formatted for people (5%, 300 ms),
/// Layer which file layer it came from and Source that layer in words (pillars/ldg.yaml, defaults for api).
/// </summary>
public sealed record ConfigValue(string Key, string Value, SettingLayer Layer, string Source);

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum LinkKind
{
    System,
    Vendor,
}

/// <summary>
/// A system (or third party) another system is linked to, with the island it stands on. Found is true for a link only link discovery knows (no file
/// declares it) and LastSeen is then the last day the telemetry showed it (yyyy-MM-dd); a declared link has neither.
/// </summary>
public sealed record LinkRef(string Id, string Name, LinkKind Kind, string IslandId, string IslandName, bool Found = false, string? LastSeen = null);

/// <summary>
/// What the inspector shows beyond the live numbers: the system's links and its effective settings with where each came from.
/// Calls holds the systems it calls directly (third parties included) and CalledBy the systems that call it; GatewayCalls and GatewayCalledBy are
/// the same through the API gateway. OutsideCallers names the outside callers that reach it. ServiceTopics are the topics its service publishes.
/// File is the registry file the system is declared in.
/// </summary>
public sealed record SystemDetail(
    string Id,
    string Name,
    NodeKind Kind,
    string? Service,
    string IslandId,
    string IslandName,
    string File,
    IReadOnlyList<ConfigValue> Config,
    IReadOnlyList<LinkRef> Calls,
    IReadOnlyList<LinkRef> CalledBy,
    IReadOnlyList<LinkRef> GatewayCalls,
    IReadOnlyList<LinkRef> GatewayCalledBy,
    IReadOnlyList<string> OutsideCallers,
    IReadOnlyList<string> ServiceTopics,
    IReadOnlyList<SubscriptionSnapshot> Subscriptions,
    ScopeInfo? Scope = null);

/// <summary>
/// Where a system lives and what its telemetry calls it, as the environment's scope rules resolve it. Null on a system when the environment has no
/// scope rules. Subscription is the pillar's account (an Azure subscription, an AWS account, a GCP project) and Workspace the telemetry store (on Azure, a
/// Log Analytics workspace); both are null when the rules do not give one (WorkspaceVia: "id" when it was given as an id, "name" when it was found by its
/// name). They keep the names they first had, which are the wire format the browser reads, while the registry and the core say account and telemetry store.
/// InventoryState is "none" (no inventory source), "waiting" (not read yet), "read" or "failed". Problems are things the rules could not settle for this system.
/// </summary>
public sealed record ScopeInfo(
    string? Subscription,
    string? SubscriptionVia,
    string? Workspace,
    string? WorkspaceVia,
    string? ServiceCode,
    string? TelemetryRole,
    string? TelemetryRoleVia,
    IReadOnlyList<ScopeResource> Resources,
    int? Instances,
    IReadOnlyList<string> Problems,
    string InventoryState);

/// <summary>
/// A resource that belongs to a system. Tenant is the tenant's friendly name when the rules found one, else its id. Links are the addresses the
/// environment's <c>scope.links</c> make for it (a portal page, a runbook); null when the environment has none for this resource. Tags are the tags or labels the cloud provider keeps on the resource, as read (null when it has none); the Tags tab shows them.
/// </summary>
public sealed record ScopeResource(string Name, string Type, string? Region, string? Tenant, int? Instances, IReadOnlyList<ResourceLink>? Links = null, IReadOnlyDictionary<string, string>? Tags = null);

/// <summary>An address that opens a resource somewhere else (a cloud portal, a console), already filled in. The browser only shows it as a link.</summary>
public sealed record ResourceLink(string Name, string Url);

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum LogLevel
{
    Info,
    Warn,
    Error,
}

/// <summary>
/// What a system's Logs tab shows, read on demand and never part of its health: up to four separate sections (see <see cref="LogSection"/>) over the last
/// <see cref="Window"/>. Configured is false when the environment says nowhere to read from, so the tab says so instead of showing empty sections.
/// SlowOverMs is the latency line the slow requests are measured against (the system's own latency SLA). At is when it was read.
/// </summary>
public sealed record SystemLogs(DateTimeOffset At, bool Configured, string Window, double SlowOverMs, IReadOnlyList<LogSection> Sections);

/// <summary>
/// One section of the Logs tab. Id is "failed" (5xx requests), "slow" (requests over the SLA), "logs" (warnings and errors) or "exceptions", so that a flood
/// in one never hides another. Groups are newest first; a repeat is one group with a count. Links open the telemetry store's own search for this section,
/// already filtered to the system, from the environment's <c>logs.links</c> (one for each store); null when the environment has none for the section.
/// </summary>
public sealed record LogSection(string Id, IReadOnlyList<LogGroup> Groups, IReadOnlyList<ResourceLink>? Links = null, int More = 0);

/// <summary>Entries that say the same thing, grouped: Count of them, the newest at At. DurationMs and Result (a status code, say) are those of the newest entry, when the source has them.</summary>
public sealed record LogGroup(DateTimeOffset At, LogLevel? Level, string Text, int Count, double? DurationMs, string? Result);

/// <summary>One recorded frame in the day index: when it was taken, how many systems were not healthy (degraded and down together, dead letters not counted) and how many of those were down.</summary>
public sealed record HistoryPointSnapshot(DateTimeOffset At, int Unhealthy, int Down, bool Rebuilt = false);

/// <summary>
/// What the history of one environment holds. Enabled is false for a demo town and when history is switched off; then nothing else is filled. Days is how far back the town can
/// go, IntervalSeconds the gap between frames, Oldest and Newest the first and last frame, Frames how many there are and Bytes what they take on disk. Points lists every frame
/// from the start of the limit, for the time bar's strip.
/// </summary>
/// <summary>
/// Where the filling of the history's gaps from the cloud stands: whether the environment can fill at all, whether it is working now, how many hours are done of how many, and the hour in hand.
/// For a time that was asked about (<c>at</c>): Ahead is how many hours are built before its hour starts (0 when it is next or being built, null when it is not waiting), Building says it is the hour in hand,
/// and SecondsPerHour is how long an hour has taken lately (null until one was built), for an estimate.
/// </summary>
public sealed record HistoryFill(bool Available, bool Running, int Done, int Total, DateTimeOffset? Hour, string? Problem, int? Ahead = null, bool Building = false, double? SecondsPerHour = null);

public sealed record HistoryRange(
    bool Enabled,
    int Days,
    int IntervalSeconds,
    DateTimeOffset? Oldest,
    DateTimeOffset? Newest,
    int Frames,
    long Bytes,
    IReadOnlyList<HistoryPointSnapshot> Points);

/// <summary>
/// One stretch of one problem of one system in the saved history: the frames in a row (Frames of them, each IntervalMinutes long) in which the system had the same kind of problem at the same level.
/// Level is 1 urgent attention, 2 check if any impact, 3 keep an eye. First, Peak (reached at PeakAt) and Last are the figure that tells the problem (an error share, a throttled share, dead letters, a wait in seconds...),
/// null when the problem has none. Who is the tenant, container, queue or job it was mostly about.
/// </summary>
public sealed record WeekStretchSnapshot(string NodeId, string Name, string Kind, int Level, DateTimeOffset From, DateTimeOffset To, int Frames, double? First, double? Peak, DateTimeOffset? PeakAt, double? Last, string? Who);

/// <summary>A stretch of time the history has frames for, with no gap longer than two frame lengths. Ready is false while the frames' index lines have not yet been given their problems (the upgrade of older days is still running).</summary>
public sealed record WeekRunSnapshot(DateTimeOffset From, DateTimeOffset To, bool Ready);

/// <summary>Hours a system had a problem of any level in the week before.</summary>
public sealed record WeekNodeHoursSnapshot(string NodeId, double Hours);

/// <summary>The week before the one shown: how many hours the history covers, how many of them had a problem of any level in the pillar, and the same for each system.</summary>
public sealed record WeekPreviousSnapshot(double CoveredHours, double ProblemHours, IReadOnlyList<WeekNodeHoursSnapshot> ByNode);

/// <summary>
/// The last week of one pillar, read from the day index of the saved history only. Available is false when history is off for the environment or holds nothing. Runs say which times have frames (and which are not ready yet),
/// so a time with none is "no data". Stretches are the problems of the pillar's systems, oldest first; the browser cuts them by local day. SystemCount is how many systems the pillar has now. Previous is null when the history does not go back that far.
/// </summary>
public sealed record PillarWeekSnapshot(bool Available, string GroupId, DateTimeOffset? From, DateTimeOffset? To, int IntervalMinutes, int SystemCount, IReadOnlyList<WeekRunSnapshot> Runs, IReadOnlyList<WeekStretchSnapshot> Stretches, WeekPreviousSnapshot? Previous);

/// <summary>
/// The API catalogue of one environment, read on demand when the API explorer opens (never part of health): every API the town's gateways serve, each matched to
/// the system or third party its backend address belongs to. Configured is false when the environment has no <c>apis</c> block. Problems say why a gateway could not be read.
/// </summary>
public sealed record ApiCatalogueList(DateTimeOffset At, bool Configured, IReadOnlyList<ApiSummary> Apis, IReadOnlyList<string> Problems);

/// <summary>
/// One API. Id is what the other calls ask for. Gateways lists the gateways that serve it (by label); MissingFrom the gateways of the same group that do not, so a copy that is gone from
/// one region shows. SystemId is the town system its backend host belongs to (GroupId its group), ThirdPartyId a third party's id when the host is a vendor's; both null when nothing matches.
/// </summary>
public sealed record ApiSummary(string Id, string Name, string DisplayName, string? Path, string? BackendUrl, string? BackendHost, IReadOnlyList<string> Gateways,
    IReadOnlyList<string> MissingFrom, string? SystemId, string? GroupId, string? ThirdPartyId);

/// <summary>One API with its operations and the policy set on it. Differences say what is not the same on the gateways that serve it (empty when all agree or only one does). Notes say what could not be read, such as a schema, so a missing detail is explained.</summary>
public sealed record ApiDetail(ApiSummary Summary, IReadOnlyList<ApiOperationInfo> Operations, ApiPolicyInfo Policy, IReadOnlyList<string> Differences, IReadOnlyList<string> Notes);

/// <summary>One operation of an API as the gateway describes it: the call (method, URL template, parameters, request body) and the responses it can answer. Request has no representations when no body is described.</summary>
public sealed record ApiOperationInfo(string Id, string Name, string Method, string UrlTemplate, string? Description, IReadOnlyList<ApiParameterInfo> Parameters, ApiBodyInfo Request, IReadOnlyList<ApiResponseInfo> Responses);

/// <summary>The body of a request: its description and one representation for each content type.</summary>
public sealed record ApiBodyInfo(string? Description, IReadOnlyList<ApiRepresentation> Representations);

/// <summary>One response an operation can answer: the status code, what it means and the bodies it can carry.</summary>
public sealed record ApiResponseInfo(int StatusCode, string? Description, IReadOnlyList<ApiRepresentation> Representations);

/// <summary>A body in one content type: the type's name, an example when the gateway holds one, and the fields of the type a few levels deep (empty when its definition is not known).</summary>
public sealed record ApiRepresentation(string ContentType, string? TypeName, string? Example, IReadOnlyList<ApiField> Fields);

/// <summary>One field of a body type. Type is in words ("string (uuid)", "array of Contact"); Children are the fields of an object or of the items of an array.</summary>
public sealed record ApiField(string Name, string Type, bool Required, string? Description, IReadOnlyList<ApiField> Children);

/// <summary>One parameter of an operation. In is path, query or header.</summary>
public sealed record ApiParameterInfo(string Name, string In, string? Type, bool Required);

/// <summary>
/// The policy set directly on an API or operation, as XML with anything that looks like a secret masked; Xml is null when none is set (the gateway's own policy applies). Fragments are the
/// reusable pieces the policy includes, with their own XML (null when it could not be read).
/// </summary>
public sealed record ApiPolicyInfo(string? Xml, IReadOnlyList<ApiFragmentInfo> Fragments);

/// <summary>A reusable policy piece an API's policy includes by id.</summary>
public sealed record ApiFragmentInfo(string Id, string? Xml);
