using ObservabilityCity.Contracts;

namespace ObservabilityCity.Core.Registry;

/// <summary>Everything the registry folder says about one town.</summary>
public sealed partial record Registry(
    TownInfo Town,
    IReadOnlyList<RegistryGroup> Groups,
    IReadOnlyList<ExternalCaller> ExternalCallers)
{
    public IEnumerable<RegistryNode> AllNodes => Groups.SelectMany(g => g.Nodes);

    /// <summary>How many islands fit on the first ring (town.yaml ringCapacity). The town holds up to <see cref="MaxPillars"/> pillars on two rings.</summary>
    public int RingCapacity { get; init; } = DefaultRingCapacity;

    /// <summary>The folder of the town's group files, relative to the registry folder: groups, or pillars, its older name.</summary>
    public string GroupFolder { get; init; } = GroupWords.OlderFolder;

    /// <summary>The database engines the company defined in town.yaml (databaseEngines). Empty when it defined none.</summary>
    public IReadOnlyList<DatabaseEngine> DatabaseEngines { get; init; } = [];

    /// <summary>The engine a database says it runs on, or null when it says none.</summary>
    public DatabaseEngine? EngineOf(RegistryNode node) => node.Engine is null ? null : DatabaseEngines.FirstOrDefault(e => e.Id == node.Engine);

    public const int DefaultRingCapacity = 12;
    public const int MinRingCapacity = 6;
    public const int MaxRingCapacity = 18;

    /// <summary>Two rings of <paramref name="ringCapacity"/>, less the place the airport takes in the second.</summary>
    public static int MaxPillars(int ringCapacity) => ringCapacity * 2 - 1;

    /// <summary>Third parties outside the town. They are not part of any group: they stand on offshore islands.</summary>
    public IReadOnlyList<RegistryVendor> Vendors { get; init; } = [];

    /// <summary>Every topic in the town: the pillars' and the hub's own. This is the one map from a topic's name to its owner; nothing reads the owner from the name.</summary>
    public IReadOnlyList<RegistryTopic> Topics { get; init; } = [];

    /// <summary>Every worker's subscription to a topic. A worker consumes only what it subscribes to.</summary>
    public IReadOnlyList<RegistrySubscription> Subscriptions { get; init; } = [];

    /// <summary>Things worth fixing that do not stop the town, such as an island nothing connects to. A strict load keeps them too; they are not errors.</summary>
    public IReadOnlyList<string> Warnings { get; init; } = [];

    /// <summary>The workers that consume at least one topic. Only these have a queue and a dead-letter queue.</summary>
    public IReadOnlySet<string> ConsumerIds => Subscriptions.Select(s => s.ConsumerId).ToHashSet();

    /// <summary>
    /// The environments of this town (environments/*.yaml). Empty when the folder has none: the town then has one environment, "demo", without tenants.
    /// </summary>
    public IReadOnlyList<RegistryEnvironment> Environments { get; init; } = [];

    /// <summary>The environment this registry is the view of (see <c>ForEnvironment</c>), or null for the whole town.</summary>
    public RegistryEnvironment? ActiveEnvironment { get; init; }

    /// <summary>The environment shown when none is asked for: the one marked default, else the first, else "demo".</summary>
    public string DefaultEnvironmentId => (Environments.FirstOrDefault(e => e.IsDefault) ?? Environments.FirstOrDefault())?.Id ?? DemoEnvironmentId;

    /// <summary>The environment of a town that has no environments folder.</summary>
    public const string DemoEnvironmentId = "demo";

    /// <summary>Problems a resilient load worked around (a skipped pillar file, a dropped call link). Always empty after a strict load.</summary>
    public IReadOnlyList<string> Notices { get; init; } = [];

    /// <summary>Every individual problem a resilient load worked around, in full (Notices keeps one line per skipped file). Empty exactly when a strict load would succeed.</summary>
    public IReadOnlyList<string> Problems { get; init; } = [];

    /// <summary>The line in its file of a problem in <see cref="Problems"/> whose text does not say it (a mistake an adapter found in a source's settings), by the problem's text.</summary>
    public IReadOnlyDictionary<string, int> ProblemLines { get; init; } = new Dictionary<string, int>();
}

/// <summary>A database engine of the company: Id is what pillar files write, Name is what is shown, Type is one of <see cref="DatabaseTypes"/>.</summary>
public sealed record DatabaseEngine(string Id, string Name, string Type, string? PartLabel = null);

/// <summary>A scheduled job of a function and the services (of the same pillar) it starts work for. SystemId is the function's full id.</summary>
public sealed record RegistrySchedule(string SystemId, string Job, IReadOnlyList<string> Services);

/// <summary>
/// A message broker topic and its owner. GroupId is the island that publishes it. Service is the service that publishes it (for a hub topic listed by a short
/// name, that name), or null for a topic that belongs to the island as a whole. Name is the topic's own name in the file, or the one the town's
/// messaging.topicTemplate (hubTopicTemplate for the hub) makes of a service.
/// </summary>
public sealed record RegistryTopic(string Name, string GroupId, string? Service);

/// <summary>
/// A topic as a registry file lists it. Name null: the short form, a service whose topic the town's template names. Name set: the topic's own name, with
/// the service that publishes it, or none. Line is where it is written.
/// </summary>
internal sealed record TopicDecl(string? Name, string? Service, int Line = 0);

/// <summary>A worker reading a topic. PublisherGroupId is the island that owns the topic.</summary>
public sealed record RegistrySubscription(string Topic, string PublisherGroupId, string ConsumerId, string ConsumerGroupId);

/// <summary>Mode is <see cref="TownModes.Demo"/> or <see cref="TownModes.Live"/>; a town that does not say is live.</summary>
public sealed record TownInfo(string Id, string Name, string GroupLabel, string Topology, string Mode = TownModes.Live, double TrafficDensity = TownTraffic.Usual,
    MessagingConvention? Messaging = null, string InternalVendorsLabel = TownLabels.DefaultInternalVendors, WallSettings? Wall = null)
{
    public MessagingConvention MessagingRules => Messaging ?? MessagingConvention.Default;
    public bool IsDemo => Mode == TownModes.Demo;
}

/// <summary>The town's defaults for wall mode (town.yaml wall). A value that is null was not set: the app's own default applies.</summary>
public sealed record WallSettings(double? HoldSeconds, double? OverviewSeconds, double? OverviewIslandSeconds, string? Light)
{
    public const double MinHoldSeconds = 0.5;
    public static readonly string[] Lights = ["dusk", "day"];
}

/// <summary>The words a town can change. The default is plain, so no town's wording is built in.</summary>
public static class TownLabels
{
    public const string DefaultInternalVendors = "Internal services";
}

/// <summary>
/// The town's messaging convention, from town.yaml: how a topic listed by its service is named.
/// The default names a topic after its service alone. A topic listed by its own name does not use the templates.
/// </summary>
public sealed record MessagingConvention(string TopicTemplate, string HubTopicTemplate)
{
    public static readonly MessagingConvention Default = new("{service}", "{service}");

    // the group's id is {group} in a template, or {pillar}, its older name; both may stand in one template
    private const string GroupHole = "{" + GroupWords.Group + "}", PillarHole = "{" + GroupWords.Pillar + "}";

    public string TopicName(string pillar, string service) => TopicTemplate.Replace(GroupHole, pillar).Replace(PillarHole, pillar).Replace("{service}", service);
    public string HubTopicName(string service) => HubTopicTemplate.Replace("{service}", service);

    /// <summary>
    /// Whether a name could be one that <see cref="TopicTemplate"/> makes for a service of <paramref name="pillar"/>. Only a template with both <c>{group}</c>
    /// (or <c>{pillar}</c>) and <c>{service}</c> can say; without the group any group could own the name, so this is false.
    /// </summary>
    public bool CouldBeTopicOf(string pillar, string name)
    {
        if (!(TopicTemplate.Contains(GroupHole) || TopicTemplate.Contains(PillarHole)) || !TopicTemplate.Contains("{service}")) return false;
        var pattern = "^" + System.Text.RegularExpressions.Regex.Escape(TopicTemplate)
            .Replace(System.Text.RegularExpressions.Regex.Escape(GroupHole), System.Text.RegularExpressions.Regex.Escape(pillar))
            .Replace(System.Text.RegularExpressions.Regex.Escape(PillarHole), System.Text.RegularExpressions.Regex.Escape(pillar))
            .Replace(System.Text.RegularExpressions.Regex.Escape("{service}"), ".+") + "$";
        return System.Text.RegularExpressions.Regex.IsMatch(name, pattern);
    }
}

/// <summary>The range of the town.yaml trafficDensity setting: a multiple of the usual number of cars.</summary>
public static class TownTraffic
{
    public const double Usual = 1;
    public const double Min = 0.25;
    public const double Max = 10;
}

/// <summary>Whether a town is a demo (fake data, steered from the Break things panel and the story bar) or live (real sources only, nothing to break).</summary>
public static class TownModes
{
    public const string Demo = "demo";
    public const string Live = "live";
    public static readonly string[] All = [Demo, Live];
}

/// <summary>An island. The hub is a group too, flagged IsHub.</summary>
public sealed record RegistryGroup(
    string Id,
    string DisplayName,
    string Color,
    bool IsHub,
    IReadOnlyList<RegistryNode> Nodes,
    string? ConfigError = null)
{
    /// <summary>The topics this island publishes, as written in its file. The loader turns them into topics.</summary>
    internal IReadOnlyList<TopicDecl> TopicDecls { get; init; } = [];

    /// <summary>The subscriptions as written in its file, before they are checked against the rest of the town.</summary>
    internal IReadOnlyList<(string Topic, string Consumer, int Line)> SubscriptionDecls { get; init; } = [];

    /// <summary>The pillar id of the island that collects systems no pillar owns.</summary>
    public const string LostFoundId = "lost-found";

    public bool IsLostFound => Id == LostFoundId;

    /// <summary>The scheduled jobs the pillar's file maps to services (<c>scheduler:</c>), one entry for each job.</summary>
    public IReadOnlyList<RegistrySchedule> Schedules { get; init; } = [];

    /// <summary>The pillar's code in the scope rules' {pillar} (<c>scope.code</c> in its file). Null: the pillar id.</summary>
    public string? Code { get; init; }
}

/// <summary>A third party (a credit bureau, a data warehouse). Its Node uses the group id <see cref="GroupId"/>; CalledBy lists our systems that call it.</summary>
public sealed record RegistryVendor(RegistryNode Node, IReadOnlyList<string> CalledBy)
{
    /// <summary>Host names (and everything under them) that belong to this vendor, so link discovery knows a call to one is not an unexplained address.</summary>
    public IReadOnlyList<string> Domains { get; init; } = [];

    /// <summary>The island this vendor's building stands on: the vendor id for a group of services, null for a vendor that is its own island (the building's id is used).</summary>
    public string? IslandId { get; init; }

    /// <summary>Name of the island when several services share it.</summary>
    public string? IslandName { get; init; }

    /// <summary>The company's own service outside the monitored platform, not a third party.</summary>
    public bool Internal { get; init; }

    /// <summary>The addresses that mean a call to this building (a service of a vendor island).</summary>
    public IReadOnlyList<VendorMatch> Matches { get; init; } = [];

    /// <summary>The telemetry names this building's own calls are recorded under, so link discovery can see which town systems it calls.</summary>
    public IReadOnlyList<string> Roles { get; init; } = [];

    /// <summary>Ids of the town systems this building was seen calling (through the gateway), filled in per environment from what link discovery found.</summary>
    public IReadOnlyList<string> Calls { get; init; } = [];

    /// <summary>The group id every vendor id starts with (ext.snowflake).</summary>
    public const string GroupId = "ext";
}

/// <summary>A host (and everything under it) with an optional pattern the path must match.</summary>
public sealed record VendorMatch(string Host, string? Path);

/// <summary>Someone outside the town (an app, a partner) and the external systems it calls.</summary>
public sealed record ExternalCaller(string Id, string Name, IReadOnlyList<string> Calls);

/// <summary>A building with its settings already resolved through the defaults cascade.</summary>
public sealed record RegistryNode(
    string Id,
    string Name,
    string GroupId,
    NodeKind Kind,
    string? Service,
    bool External,
    double SlaLatencyMs,
    double ErrorAmber,
    double ErrorRed,
    double ResourceAmber,
    double ResourceRed,
    double ThrottleAmber,
    double ThrottleRed,
    double BacklogAmber,
    double BacklogRed,
    IReadOnlyList<string> Calls)
{
    /// <summary>The fewest calls in a source's window that make the error share and latency worth judging. A system below it is quiet. Always at least 1: a window with no calls says nothing.</summary>
    public int MinCalls { get; init; } = 1;
    /// <summary>The line of a threshold that is turned off: above any share, so nothing ever reaches it.</summary>
    public const double NeverLine = 2.0;
    /// <summary>CPU, memory and utilisation are shown but never judged (<c>resources: off</c>): both lines sit at <see cref="NeverLine"/>.</summary>
    public bool ResourcesOff { get; init; }

    /// <summary>The number of messages waiting that turns a consumer amber and red, for a broker that reports counts and not ages. Null: the count is not judged.</summary>
    public double? BacklogCountAmber { get; init; }

    /// <summary>How many times its latency line the latency may reach before the executive summary calls it urgent (<c>urgentLatencyMultiple</c>). Null: the summary only says it is slow. Nothing else follows it.</summary>
    public double? UrgentLatencyMultiple { get; init; }
    public double? BacklogCountRed { get; init; }

    /// <summary>How long a new message may wait before a worker picks it up, from the system, its pillar's defaults and the app defaults (see <see cref="WaitRules"/>). Null: no layer says, so the count is judged as before.</summary>
    public WaitRules? MaxWait { get; init; }

    /// <summary>For a data store with one database per tenant: its name with {tenant} where the tenant id goes. Null for everything else.</summary>
    public string? TenantPattern { get; init; }

    /// <summary>The environments this system is deployed in (<c>environments</c> in its file). Empty: every environment.</summary>
    public IReadOnlyList<string> Environments { get; init; } = [];

    /// <summary>For a database: the id of the engine it runs on (a key of town.yaml databaseEngines). Null when it says none.</summary>
    public string? Engine { get; init; }

    /// <summary>Whether link discovery looks for the calls this system makes (<c>discoverLinks</c>, through the defaults cascade). Only an API or a worker makes calls worth finding.</summary>
    public bool DiscoverLinks { get; init; } = true;

    /// <summary>The links in <see cref="Calls"/> that link discovery found and no file declares, each with the last day it was seen. Empty for a registry without discovery.</summary>
    public IReadOnlyDictionary<string, DateOnly> FoundCalls { get; init; } = new Dictionary<string, DateOnly>();

    /// <summary>The same for <see cref="GatewayCalls"/>.</summary>
    public IReadOnlyDictionary<string, DateOnly> FoundGatewayCalls { get; init; } = new Dictionary<string, DateOnly>();

    /// <summary>Systems on other islands this one reaches through the API gateway. Only the dependency overlay and the cars' origins use them.</summary>
    public IReadOnlyList<string> GatewayCalls { get; init; } = [];

    /// <summary>Signal to source name (or none) set on the system or its pillar, the system's taking precedence. Empty when the environment's choice stands.</summary>
    public IReadOnlyDictionary<string, string> Signals { get; init; } = new Dictionary<string, string>();

    /// <summary>The name this system's resources carry for its service (<c>serviceCode</c>). Null: the service name, else none.</summary>
    public string? ServiceCode { get; init; }

    /// <summary>
    /// The code the interface shows for this system's service: <c>serviceCode</c> when there is one and it is not just the service's own name. Null otherwise.
    /// </summary>
    public string? ShownServiceCode => ServiceCode is { Length: > 0 } code && !code.Equals(Service, StringComparison.OrdinalIgnoreCase) ? code : null;

    /// <summary>What the telemetry calls this system (<c>telemetry.role</c>). Null: derived from the environment's template, if it has one.</summary>
    public string? TelemetryRole { get; init; }

    /// <summary>The role as the files spell it: api, worker, db, cache, function, gateway, broker or egress.</summary>
    public string RoleName => Kind == NodeKind.Database ? "db" : Kind.ToString().ToLowerInvariant();

    /// <summary>The registry file the system is declared in (ldg.yaml, hub.yaml, third-parties.yaml).</summary>
    public string SourceFile { get; init; } = "";

    /// <summary>For each setting (slaLatencyMs, errors.amber, ...) which layer its value came from. Empty for a node made in code.</summary>
    public IReadOnlyDictionary<string, SettingOrigin> Origins { get; init; } = new Dictionary<string, SettingOrigin>();
}

/// <summary>The layer of the defaults cascade a setting's value was taken from, and the file that layer is in (null for the built-in defaults).</summary>
public sealed record SettingOrigin(SettingLayer Layer, string? File);

/// <summary>Raised when a registry file is wrong. The message names the file and the id.</summary>
public sealed class RegistryException(string message) : Exception(message);

/// <summary>A customer or a test tenant of an environment.</summary>
public sealed record RegistryTenant(string Id, string Name, TenantKind Kind);

/// <summary>Where one signal of an environment comes from.</summary>
public sealed record RegistrySource(string Name, string Kind, string? Connection)
{
    /// <summary>The login it uses, by name from the environment's credentials. Null: the adapter's usual login.</summary>
    public string? Credential { get; init; }

    /// <summary>How often it is asked, and how long one ask may take. Null: the default (<see cref="DefaultPollSeconds"/>, <see cref="DefaultTimeoutSeconds"/>).</summary>
    public double? PollSeconds { get; init; }
    public double? TimeoutSeconds { get; init; }

    /// <summary>For a job source: how long after its schedule says it should run a job may go without a newer run before it counts as late. Null: twice the poll interval (never less than the stale limit). A value below that is ignored, since a reading may lag that much anyway.</summary>
    public double? LateAfterSeconds { get; init; }

    /// <summary>For a source that sends a query: the query template (see <see cref="SourceQuery"/>) and how far back it looks. Null: the adapter's own, or none.</summary>
    public string? Query { get; init; }
    public string? Window { get; init; }

    /// <summary>
    /// The source's other keys, which the module of its kind reads (see <see cref="Sources.SourceKindInfo.Settings"/>). The core keeps them as they were
    /// written, with their lines. <see cref="SourceSettings.None"/> for a source with no such keys.
    /// </summary>
    public Sources.SourceSettings Settings { get; init; } = Sources.SourceSettings.None;

    /// <summary>What the module of the source's kind made of <see cref="Settings"/> when the registry was loaded with it; null without the module. The source reads it.</summary>
    public object? Typed { get; init; }

    public const double DefaultPollSeconds = 30;
    public const double DefaultTimeoutSeconds = 10;

    public TimeSpan PollInterval => TimeSpan.FromSeconds(PollSeconds ?? DefaultPollSeconds);
    public TimeSpan Timeout => TimeSpan.FromSeconds(TimeoutSeconds ?? DefaultTimeoutSeconds);
}

/// <summary>
/// Settings of a broker source that name the support tool a consumer's dead letters open in (the Azure adapter's <c>entities.deadLetterLink</c>, say).
/// The core builds each queue's link from them and never needs to know whose settings they are.
/// </summary>
public interface IDeadLetterLinkSettings
{
    /// <summary>The address for every region, or null.</summary>
    EntityLink? DeadLetterLink { get; }

    /// <summary>The address for each region that has its own tool, or null.</summary>
    IReadOnlyList<EntityRegionLink>? DeadLetterLinks { get; }
}

/// <summary>
/// Settings of a broker source that name the address of a queue's own page in the cloud portal (the Azure adapter's <c>entities.queueLink</c>, say).
/// The core builds a link for each namespace that holds the queue from it and never needs to know whose settings they are.
/// </summary>
public interface IQueueLinkSettings
{
    /// <summary>The address template of a queue's page, or null.</summary>
    EntityLink? QueueLink { get; }
}

/// <summary>An address that opens a consumer's dead letters elsewhere (a support tool): its name and a URL template over <see cref="Snapshots.DeadLetterLinks.Variables"/>.</summary>
public sealed record EntityLink(string Name, string Url);

/// <summary>The support-tool address for the dead letters of one region (matched ignoring case against the region of the broker's namespace).</summary>
public sealed record EntityRegionLink(string Region, EntityLink Link);

/// <summary>A way to sign in, named in the environment file. Secrets are not here: ClientSecretEnv names the variable that holds one.</summary>
public sealed record RegistryCredential(string Name, string Kind, string? TenantId, string? ClientId, string? ClientSecretEnv);

/// <summary>
/// One environment: dev, staging, prod. Pillars and systems are shared; the environment brings its own sources and tenants and leaves out
/// the systems that are not deployed there. UndeclaredTenants are for the fake source only.
/// </summary>
public sealed record RegistryEnvironment(
    string Id,
    string Name,
    bool IsDefault,
    IReadOnlyList<RegistrySource> Sources,
    IReadOnlyList<RegistryTenant> Tenants,
    IReadOnlySet<string> Excluded,
    IReadOnlyList<string> UndeclaredTenants)
{
    /// <summary>The database a tenant has in a store with this pattern.</summary>
    public static string DatabaseName(string pattern, string tenantId) => pattern.Replace(TenantToken, tenantId);

    public const string TenantToken = "{tenant}";

    /// <summary>Ways to sign in, by name. The one called "default" is the adapter's usual login unless the file says otherwise.</summary>
    public IReadOnlyList<RegistryCredential> Credentials { get; init; } = [];

    /// <summary>The source each signal is pointed at in this environment (a source name, or none). Signals not listed use the source called metrics or messaging.</summary>
    public IReadOnlyDictionary<string, string> Signals { get; init; } = new Dictionary<string, string>();

    /// <summary>How this environment maps pillars and systems onto the cloud (<c>scope:</c>). Empty when the file has none.</summary>
    public ScopeRules Scope { get; init; } = ScopeRules.None;

    /// <summary>How this environment finds the calls its systems make (<c>links:</c>). Null: it does not, and the links are the declared ones.</summary>
    public ObservabilityCity.Core.Links.LinkDiscovery? Links { get; init; }

    /// <summary>Where the Logs tab of a system reads from (<c>logs:</c>). Null: the environment has no logs to show, and the tab says so.</summary>
    public ObservabilityCity.Core.Logs.LogsConfig? Logs { get; init; }

    /// <summary>Where the API explorer reads the gateways' APIs from (<c>apis:</c>). Null: the environment has no API explorer data, and it says so.</summary>
    public ObservabilityCity.Core.Apis.ApiCatalogueConfig? Apis { get; init; }

    /// <summary>How many days back this environment keeps its history (<c>history.days:</c>). Null: the app's own History:Days is used.</summary>
    public int? HistoryDays { get; init; }
}
