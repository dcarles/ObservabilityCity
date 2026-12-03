using ObservabilityCity.Contracts;
using ObservabilityCity.Core.Registry;

namespace ObservabilityCity.Core.Sources;

/// <summary>
/// What one source knows about one node at one moment. <c>Calls</c> is how many requests the rate, error share and latency were measured over (a source
/// that counts them over a window says so here); the town compares it with the system's <c>minCalls</c> and calls a system with fewer quiet. Null: the
/// source does not count, so nothing is ever quiet.
/// </summary>
public sealed record NodeReading(
    DateTimeOffset At,
    bool Up,
    int InstancesTotal,
    int InstancesHealthy,
    double Load,
    double RequestsPerSecond,
    double ErrorRate,
    double LatencyMs,
    double? Cpu = null,
    double? Memory = null,
    double? Utilisation = null,
    double? Throttled = null,
    double? QueueDepth = null,
    double? OldestMessageSeconds = null,
    double? DeadLetters = null,
    IReadOnlyList<TenantReading>? Tenants = null,
    double? Calls = null,
    AppState? App = null,
    IReadOnlyList<JobReading>? Jobs = null,
    IReadOnlyList<RegionReading>? Regions = null,
    IReadOnlyList<QueueReading>? Queues = null,
    PillarFlowReading? Flow = null,
    IReadOnlyList<RouteReading>? Routes = null,
    double? Limit = null,
    IReadOnlyList<PartReading>? Parts = null)
{
    /// <summary>The key a pillar's flow is reported under: a reading with only <see cref="Flow"/> set, for a pillar and not for a node.</summary>
    public static string FlowKey(string groupId) => "flow:" + groupId;
}

/// <summary>One call a system serves: the HTTP method, the route as the telemetry names it, its requests a second over the source's window and the share of them that failed (0 to 1).</summary>
public sealed record RouteReading(string Method, string Route, double PerSecond, double ErrorRate);

/// <summary>What a pillar sends to the other pillars and receives from them, in messages a second over <paramref name="WindowSeconds"/>. A side nobody measures is null.</summary>
public sealed record PillarFlowReading(double? Sent, double? Received, int WindowSeconds);

/// <summary>One queue (or other broker entity) a consumer reads, with what waits in it and what is dead-lettered; a number the source cannot tell is null. OutPerSecond is how many messages a second the consumers took out of it over the source's window (null: not measured), which with the backlog says how long a new message waits. ProducerGroup and ProducerService say whose outbox it is, when the entity's name does: the island and the service that publish what the consumer reads.</summary>
public sealed record QueueReading(string Name, double? Backlog, double? DeadLetters, double? PerSecond = null, string? ProducerGroup = null, string? ProducerService = null,
    IReadOnlyList<MessageTypeReading>? Types = null, int TypesCut = 0, IReadOnlyList<DeadLetterRegionReading>? DeadLetterRegions = null, IReadOnlyList<QueueNamespaceReading>? Namespaces = null, double? OutPerSecond = null);

/// <summary>A namespace of the broker that holds a queue: the id the cloud gives it (for a link to the queue's page) and its region, when it has one.</summary>
public sealed record QueueNamespaceReading(string ResourceId, string? Region);

/// <summary>The dead letters of a queue in one region (the region of the broker's namespace that holds them). Only regions that hold some are listed, and only when the broker spans more than one region.</summary>
public sealed record DeadLetterRegionReading(string Region, double Count);

/// <summary>How many messages a second of one kind (the message type) a queue handled. Types is highest first; TypesCut counts the quietest kinds a queue had beyond the ceiling, which are left out.</summary>
public sealed record MessageTypeReading(string Type, double PerSecond);

/// <summary>
/// What one region of a service reports: how many instances it runs, and how busy its plan is, and Share is the part of the service's requests it took (0 to 1, the regions add up to 1; null when nothing measures it). Region is the label the scope rules gave (see <c>scope.regions</c>).
/// A field the source cannot tell is null.
/// </summary>
public sealed record RegionReading(string Region, int? Instances, double? Cpu, double? Memory, double? Share = null);

/// <summary>
/// One scheduled job as a log source saw it in one region: when it last ran, whether that run succeeded (null: unknown) and when its schedule says it runs
/// next (null: the logs did not say). The town works out from these whether the job is overdue.
/// </summary>
public sealed record JobReading(string Name, string? Region, DateTimeOffset? LastRun, bool? Succeeded, DateTimeOffset? Next);

/// <summary>
/// One tenant's database of a data store that keeps one per tenant: how much of its provisioned capacity it uses, how much it turns away and the
/// request rate it sees. TenantId is whatever the source found in the database name; the environment may not list it. Name is what the source
/// knows the tenant as (a tag on the database, say), so a tenant the environment does not list can still be shown by name. Limit is the capacity
/// provisioned for the database as a plain number in the store's unit (request units per second), when the source is asked to read it.
/// </summary>
public sealed record TenantReading(string TenantId, double? Utilisation, double? Throttled, double RequestsPerSecond, string? Name = null, double? Limit = null, bool? Idle = null,
    IReadOnlyList<PartReading>? Parts = null);

/// <summary>
/// One piece of a database that has its own capacity to run out of, as a source reads it: the shared pool (Kind Shared, empty name) or one piece with capacity of
/// its own (Kind Dedicated, named as the engine names it, for example a container). The numbers are the piece's own, not the database's: its share of its
/// capacity in use, its share of requests turned away, its request rate and the capacity it has. A number the source cannot tell is null.
/// A source that splits a database lists only the pieces it found; the database's own Utilisation and Throttled are then the worst of them.
/// </summary>
public sealed record PartReading(string Name, PartKind Kind, double? Utilisation, double? Throttled, double RequestsPerSecond, double? Limit = null, bool? Idle = null);

/// <summary>
/// One data source behind the town. The renderer never knows which one produced a number.
/// A source answers for every node it can, in a single batched call, and leaves out the rest.
/// </summary>
public interface IMetricSource
{
    string Name { get; }
    TimeSpan PollInterval { get; }

    /// <summary>How long one poll may take before the poller gives up on it. A real source takes it from its definition in the environment file.</summary>
    TimeSpan Timeout => TimeSpan.FromSeconds(Registry.RegistrySource.DefaultTimeoutSeconds);
    Task<IReadOnlyDictionary<string, NodeReading>> PollAsync(Registry.Registry registry, CancellationToken ct);
}

/// <summary>
/// A source that reads many things one by one can hand over each node's reading as soon as it has it, instead of all of them at the end, so the town fills
/// in as the reads finish. The poller uses this when a source offers it. <c>PollAsync</c> with a callback may still end in an error after it has published
/// what it could, and the poller counts that as a failed poll for the log only.
/// </summary>
public interface IProgressiveMetricSource : IMetricSource
{
    Task PollAsync(Registry.Registry registry, Action<IReadOnlyDictionary<string, NodeReading>> publish, CancellationToken ct);
}

/// <summary>
/// A source that can say, in one line, what its last round did (how many reads, how many failed, what it found). The poller writes the line to the log after each round, so a
/// slow or half-empty round can be seen without guessing. Null until the first round has finished.
/// </summary>
public interface IRoundNote
{
    string? RoundNote { get; }
}

/// <summary>
/// A source whose last round could not run yet (what it needs to read was not there, say) can ask for the next round sooner than its interval. Null: the normal interval.
/// The poller waits this long once, then goes back to the interval; a source that is still not ready asks again.
/// </summary>
public interface IRetrySoon
{
    TimeSpan? RetryIn { get; }
}
