using System.Text.Json;
using System.Text.RegularExpressions;
using ObservabilityCity.Contracts;
using ObservabilityCity.Core.Registry;
using ObservabilityCity.Core.Scope;
using ObservabilityCity.Core.Sources;
using TownRegistry = ObservabilityCity.Core.Registry.Registry;

namespace ObservabilityCity.Adapters.Azure;

/// <summary>
/// The message broker's backlog and dead letters, read from the platform metrics of its namespaces split by entity name. The adapter knows no
/// metric and no naming convention: the environment's <c>entities</c> block says which rule finds the namespaces, which metric is the backlog and
/// which the dead letters, and which patterns turn an entity's name into the pillar and service that read it. Each entity's numbers go to the
/// system that consumes it; a system's backlog is what waits in all its entities, in every namespace (one for each region). A namespace that cannot
/// be read fails the poll, so a number made from only some of the namespaces never reaches the town.
/// With a <c>typesQuery</c> (a Log Analytics query returning <c>queue</c>, <c>type</c> and <c>calls</c>) each queue also lists the kinds of message it handled and how many a second,
/// highest first, up to <see cref="TypeCeiling"/> kinds; a recording keeps them in a sibling <c>name.types.json</c>.
/// <c>file:name.json</c> replays recorded series (<c>{ "&lt;namespace name&gt;": [ { "entity", "metric", "aggregation", "points": [...] } ] }</c>).
/// </summary>
public sealed class ServiceBusSource(
    string name, string environmentId, RegistrySource definition, AzureMonitorReader reader, ScopeStore store, string? recording, TimeProvider time, LogAnalyticsReader? logs = null, ScopeRules? rules = null) : IPastMetricSource, IPastReadStats, IMetricSource
{
    public string Name => name;
    public TimeSpan PollInterval => definition.PollInterval;
    public TimeSpan Timeout => definition.Timeout;
    public TimeSpan Window { get; } = SourceQuery.WindowOf(definition);
    private readonly AzureSettings _settings = AzureSettings.Of(definition);

    /// <summary>The most kinds of message listed for one queue; the quietest beyond it are counted, not listed.</summary>
    public const int TypeCeiling = 200;

    /// <summary>How many entities the last poll found that no pattern claimed or no system consumes. They are left out; this is for the log and for tests.</summary>
    public int Unclaimed { get; private set; }

    public Task<IReadOnlyDictionary<string, NodeReading>> PollAsync(TownRegistry registry, CancellationToken ct) => PollCore(registry, time.GetUtcNow(), false, ct);

    public bool CanReadPast => recording is null;

    /// <summary>
    /// The broker's numbers as they were at a past time. Each namespace's hour is read in one call and kept, so every frame of that hour costs nothing more (a whole day is over the 8 MB Azure answers with). The
    /// kinds of message of each queue are not rebuilt (the types query has no past form yet); a rebuilt queue lists none.
    /// </summary>
    public Task<IReadOnlyDictionary<string, NodeReading>> PollAtAsync(TownRegistry registry, DateTimeOffset at, CancellationToken ct) => PollCore(registry, at, true, ct);

    private readonly Dictionary<(string Namespace, DateTimeOffset Day, TimeSpan Length), Task<IReadOnlyList<EntitySeries>>> _days = [];
    private readonly List<(string Namespace, DateTimeOffset Day, TimeSpan Length)> _order = [];

    private async Task<IReadOnlyDictionary<string, NodeReading>> PollCore(TownRegistry registry, DateTimeOffset at, bool bulk, CancellationToken ct)
    {
        var config = _settings.Entities!;
        var view = registry.ForEnvironment(environmentId);
        if (store.Inventory is null) await store.WaitForReadAsync(Timeout / 2, ct);
        var resolution = store.Resolve(view);
        var namespaces = resolution.Systems.SelectMany(s => s.Resources).Where(r => r.Rule == config.Resources).DistinctBy(r => r.Id).ToList();
        if (namespaces.Count == 0) return new Dictionary<string, NodeReading>();

        var recorded = recording is null ? null : ReadRecording(await File.ReadAllTextAsync(recording, ct));
        var errors = new List<string>();
        var read = new List<EntitySeries>();
        var gate = new SemaphoreSlim(4);
        await Task.WhenAll(namespaces.Select(async ns =>
        {
            await gate.WaitAsync(ct);
            try
            {
                var series = recorded is not null ? recorded.GetValueOrDefault(ns.Name) ?? [] : bulk ? await ReadNamespaceDay(config, ns, at, ct) : await ReadNamespace(config, ns, at, ct, Window);
                lock (read) read.AddRange(series.Select(s => s with { Region = ns.Region, NamespaceId = ns.Id }));
            }
            catch (Exception e) when (e is not OperationCanceledException || !ct.IsCancellationRequested) { lock (errors) errors.Add(e.Message); }
            finally { gate.Release(); }
        }));
        if (errors.Count > 0)
            throw new HttpRequestException($"{errors.Count} of {namespaces.Count} namespace reads failed, so no backlog was reported this time; the first: {errors[0]}");

        // an entity's number in one namespace, then the sum over the namespaces that hold an entity of the same name
        var backlog = Reduced(read, config.Backlog);
        var dead = Reduced(read, config.DeadLetter);
        // where the dead letters are, only worth saying when the broker's namespaces are in more than one region
        var spansRegions = namespaces.Select(n => n.Region).Where(r => !string.IsNullOrWhiteSpace(r)).Distinct(StringComparer.OrdinalIgnoreCase).Count() > 1;
        var deadByRegion = spansRegions ? ReducedByRegion(read, config.DeadLetter) : null;
        var arrived = Reduced(read, config.Throughput);
        var taken = Reduced(read, config.Outgoing);
        // the namespaces that hold each entity (the same name can be in the namespace of every region), for the link to the queue's own page
        var held = read.Where(s => s.NamespaceId is not null).GroupBy(s => s.Entity, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => (IReadOnlyList<QueueNamespaceReading>)g.DistinctBy(s => s.NamespaceId, StringComparer.OrdinalIgnoreCase).Select(s => new QueueNamespaceReading(s.NamespaceId!, s.Region)).ToList(), StringComparer.Ordinal);
        var patterns = config.Patterns.Select(p => (Regex: new Regex(p.Match, RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1)), p.Consumer)).ToList();
        var byNode = new Dictionary<string, (double Waiting, double Dead, bool HasWaiting, bool HasDead)>();
        var queues = new Dictionary<string, List<QueueReading>>();
        var unclaimed = 0;
        // Azure sends no point for a counter in a minute when nothing happened, so a queue it read (it has a backlog figure) with no incoming or outgoing figure had none: 0 a second.
        // Only when that metric came back for some other queue, so a metric Azure does not answer at all stays unknown instead of reading as a stall.
        double? Rate(Dictionary<string, double> counts, string entity, bool read) =>
            counts.TryGetValue(entity, out var n) ? Math.Round(n / Window.TotalSeconds, 3) : read && counts.Count > 0 ? 0 : null;
        foreach (var entity in backlog.Keys.Union(dead.Keys).Union(arrived.Keys).Union(taken.Keys).Order(StringComparer.Ordinal))
        {
            var claim = Claim(registry, patterns, entity);
            if (claim is null) { unclaimed++; continue; }
            _seen[entity] = claim;
        }
        var types = !bulk && _settings.TypesQuery is { } typesQuery ? TypesByQueue(await ReadTypes(typesQuery, resolution, ct), Window) : null;
        foreach (var (entity, claim) in _seen.OrderBy(kv => kv.Key, StringComparer.Ordinal))
        {
            var node = claim.Node;
            var (w, d, hw, hd) = byNode.GetValueOrDefault(node.Id);
            if (backlog.TryGetValue(entity, out var b)) { w += b; hw = true; }
            if (dead.TryGetValue(entity, out var x)) { d += x; hd = true; }
            byNode[node.Id] = (w, d, hw, hd);
            if (!queues.TryGetValue(node.Id, out var own)) queues[node.Id] = own = [];
            // an entity Azure sent nothing for this time keeps its place in the list (with no numbers), so a quiet queue neither vanishes nor ages
            own.Add(new QueueReading(entity, backlog.TryGetValue(entity, out var qb) ? Math.Round(qb, 3) : null, dead.TryGetValue(entity, out var qd) ? Math.Round(qd) : null,
                Rate(arrived, entity, backlog.ContainsKey(entity)), claim.ProducerGroup, claim.ProducerService,
                types is null ? null : types.GetValueOrDefault(entity).Types ?? [], types?.GetValueOrDefault(entity).Cut ?? 0,
                deadByRegion is null || !deadByRegion.TryGetValue(entity, out var regions) ? null : regions.Where(r => Math.Round(r.Value) > 0).OrderBy(r => r.Key, StringComparer.OrdinalIgnoreCase).Select(r => new DeadLetterRegionReading(r.Key, Math.Round(r.Value))).ToList(),
                held.GetValueOrDefault(entity), Rate(taken, entity, backlog.ContainsKey(entity))));
        }
        Unclaimed = unclaimed;
        var result = byNode.ToDictionary(kv => kv.Key, kv => new NodeReading(at, true, 0, 0, 0, 0, 0, 0,
            QueueDepth: kv.Value.HasWaiting ? Math.Round(kv.Value.Waiting) : null, DeadLetters: kv.Value.HasDead ? Math.Round(kv.Value.Dead) : null, Queues: queues[kv.Key]));
        foreach (var (groupId, flow) in PillarFlows(registry, config.Flows, arrived, Window))
            result[NodeReading.FlowKey(groupId)] = new NodeReading(at, true, 0, 0, 0, 0, 0, 0, Flow: flow);
        return result;
    }

    /// <summary>
    /// What each pillar sends and receives, from the entities the <c>flows</c> patterns pick out: the messages that arrived in them over the window, as a rate, added up
    /// when several entities (the same name in every region, or several patterns) belong to one pillar. A pillar none of the entities names is not listed; a side no entity
    /// was found for is null. The entity's name says only the pillar, never the other end, so these are totals, not pairs.
    /// </summary>
    public static IReadOnlyDictionary<string, PillarFlowReading> PillarFlows(TownRegistry registry, IReadOnlyList<EntityFlow>? flows, IReadOnlyDictionary<string, double> arrived, TimeSpan window)
    {
        var result = new Dictionary<string, PillarFlowReading>();
        if (flows is null || flows.Count == 0) return result;
        var seconds = (int)Math.Round(window.TotalSeconds);
        foreach (var flow in flows)
        {
            var regex = new Regex(flow.Match, RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
            foreach (var (entity, count) in arrived.OrderBy(kv => kv.Key, StringComparer.Ordinal))
            {
                var match = regex.Match(entity);
                if (!match.Success || GroupWords.Captured(match, GroupWords.Group) is not { Success: true } code) continue; // (?<group>...), or its older name (?<pillar>...)
                var group = registry.Groups.FirstOrDefault(g => !g.IsHub && Is(g, code.Value));
                if (group is null) continue;
                var rate = count / window.TotalSeconds;
                var before = result.GetValueOrDefault(group.Id) ?? new PillarFlowReading(null, null, seconds);
                result[group.Id] = flow.Direction == EntityFlow.Sent ? before with { Sent = (before.Sent ?? 0) + rate } : before with { Received = (before.Received ?? 0) + rate };
            }
        }
        return result;
    }

    private async Task<IReadOnlyList<TypeRow>> ReadTypes(string query, Resolution resolution, CancellationToken ct)
    {
        if (recording is not null)
        {
            var sibling = Path.ChangeExtension(recording, ".types.json");
            return File.Exists(sibling) ? LogAnalyticsReader.ParseTypes(await File.ReadAllTextAsync(sibling, ct)) : [];
        }
        if (logs is null) throw new InvalidOperationException("the types query cannot be sent: the source has no login for Log Analytics");
        return await logs.QueryTypesAsync(LogAnalyticsSource.Workspace(name, definition, resolution), SourceQuery.Render(query, definition, environmentId, rules ?? ScopeRules.None, []), Window, ct);
    }

    /// <summary>
    /// The kinds of message each queue handled, from the rows of the types query: calls of the same queue and kind added up (a queue can come back in several rows), a rate over the window, highest first and
    /// by name among equals. A queue lists at most <see cref="TypeCeiling"/> kinds; Cut counts the quietest ones left out. A kind with no calls is not listed.
    /// </summary>
    public static Dictionary<string, (IReadOnlyList<MessageTypeReading> Types, int Cut)> TypesByQueue(IEnumerable<TypeRow> rows, TimeSpan window)
    {
        var result = new Dictionary<string, (IReadOnlyList<MessageTypeReading>, int)>(StringComparer.Ordinal);
        foreach (var queue in rows.GroupBy(r => r.Queue, StringComparer.Ordinal))
        {
            var all = queue.GroupBy(r => r.Type, StringComparer.Ordinal).Select(g => (Type: g.Key, Calls: g.Sum(r => Math.Max(0, r.Calls)))).Where(t => t.Calls > 0)
                .OrderByDescending(t => t.Calls).ThenBy(t => t.Type, StringComparer.Ordinal).ToList();
            result[queue.Key] = (all.Take(TypeCeiling).Select(t => new MessageTypeReading(t.Type, Math.Round(t.Calls / window.TotalSeconds, 3))).ToList(), Math.Max(0, all.Count - TypeCeiling));
        }
        return result;
    }

    /// <summary>What the source has worked out about each entity it has seen: whose it is to read and, when the name says, who publishes it. Kept between polls.</summary>
    private readonly Dictionary<string, EntityClaim> _seen = new(StringComparer.Ordinal);

    private sealed record EntityClaim(RegistryNode Node, string? ProducerGroup, string? ProducerService);

    /// <summary>Each entity's number, added up over the points of each of its series the way the metric says, then summed over the namespaces.</summary>
    private static Dictionary<string, double> Reduced(IEnumerable<EntitySeries> all, EntityMetric? metric)
    {
        var sums = new Dictionary<string, double>(StringComparer.Ordinal);
        if (metric is null) return sums;
        foreach (var series in all.Where(s => s.Metric.Equals(metric.Metric, StringComparison.OrdinalIgnoreCase) && s.Aggregation.Equals(metric.Aggregation, StringComparison.OrdinalIgnoreCase)))
            if (AzureMonitorReader.Reduce(series.Points, metric.Aggregation) is { } value) sums[series.Entity] = sums.GetValueOrDefault(series.Entity) + Math.Max(0, value);
        return sums;
    }

    /// <summary>Each entity's number in each region, the way <see cref="Reduced"/> reads it: the entity's number in the namespaces of one region added up. A series with no region is left out.</summary>
    private static Dictionary<string, Dictionary<string, double>> ReducedByRegion(IEnumerable<EntitySeries> all, EntityMetric? metric)
    {
        var result = new Dictionary<string, Dictionary<string, double>>(StringComparer.Ordinal);
        if (metric is null) return result;
        foreach (var series in all.Where(s => !string.IsNullOrWhiteSpace(s.Region) && s.Metric.Equals(metric.Metric, StringComparison.OrdinalIgnoreCase) && s.Aggregation.Equals(metric.Aggregation, StringComparison.OrdinalIgnoreCase)))
            if (AzureMonitorReader.Reduce(series.Points, metric.Aggregation) is { } value)
            {
                if (!result.TryGetValue(series.Entity, out var regions)) result[series.Entity] = regions = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
                regions[series.Region!] = regions.GetValueOrDefault(series.Region!) + Math.Max(0, value);
            }
        return result;
    }

    /// <summary>
    /// Whose an entity is: the first pattern that matches its name decides. The consumer is the system of the pattern's kind whose service code the group <c>service</c> names, in the
    /// pillar the group <c>group</c> (older name <c>pillar</c>) names, or in any pillar when the pattern has no such group (then the code must belong to one system only).
    /// The groups <c>producerGroup</c> (older name <c>producerPillar</c>) and <c>producer</c> name the publisher the same way, and the entity is then a route from that service to the consumer.
    /// </summary>
    private static EntityClaim? Claim(TownRegistry registry, List<(Regex Regex, string Consumer)> patterns, string entity)
    {
        foreach (var (regex, consumer) in patterns)
        {
            var match = regex.Match(entity);
            if (!match.Success) continue;
            var service = match.Groups["service"].Value;
            var pillars = registry.Groups.Where(g => !g.IsHub).ToList();
            if (GroupWords.Captured(match, GroupWords.Group) is { Success: true } named) pillars = pillars.Where(g => Is(g, named.Value)).ToList();
            var found = pillars.SelectMany(g => g.Nodes)
                .Where(n => n.Kind.ToString().Equals(consumer, StringComparison.OrdinalIgnoreCase) && (n.ServiceCode ?? n.Service)?.Equals(service, StringComparison.OrdinalIgnoreCase) == true).ToList();
            if (found.Count != 1) return null; // none, or the code is shared by several pillars: not claimed rather than guessed
            string? group = null, publisher = null;
            // the sender's pillar is the one the pattern names with producerGroup; a pattern that names a sender service without a pillar means one in the consumer's own pillar (the first code of a queue name is the pillar that reads it)
            if (match.Groups["producer"] is { Success: true } producer
                && (GroupWords.Captured(match, GroupWords.ProducerGroup) is { Success: true } producerGroup
                    ? registry.Groups.FirstOrDefault(g => !g.IsHub && Is(g, producerGroup.Value))
                    : pillars.FirstOrDefault(g => g.Nodes.Contains(found[0]))) is { } from
                && from.Nodes.FirstOrDefault(n => (n.ServiceCode ?? n.Service)?.Equals(producer.Value, StringComparison.OrdinalIgnoreCase) == true)?.Service is { } name)
                (group, publisher) = (from.Id, name);
            return new EntityClaim(found[0], group, publisher);
        }
        return null;
    }

    private static bool Is(RegistryGroup g, string pillar) => pillar.Equals(g.Code ?? g.Id, StringComparison.OrdinalIgnoreCase) || pillar.Equals(g.Id, StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// How much time one read of a namespace's queues covers when the past is rebuilt: two hours. 538 queues at a one-minute grain are about 1.6 MB an hour, and Azure answers no more than 8 MB;
    /// a read that is too big is made again in pieces of <see cref="AzureMonitorSource.SmallChunk"/> and that namespace stays on them.
    /// </summary>
    public static readonly TimeSpan PastChunk = TimeSpan.FromHours(2);

    private readonly HashSet<string> _small = [];
    private int _hits;
    private int _splits;

    /// <summary>What was read for the past since the last call, for the log of a rebuilt hour.</summary>
    public PastReadStats TakeStats()
    {
        var (calls, bytes) = reader.TakeCounts();
        return new PastReadStats(calls, Interlocked.Exchange(ref _hits, 0), bytes / 1_048_576.0, Interlocked.Exchange(ref _splits, 0));
    }

    /// <summary>The entities' series for the window ending at <paramref name="at"/>, cut out of the namespace's one read of its chunk of time (from the window before its first frame to its end).</summary>
    private async Task<IReadOnlyList<EntitySeries>> ReadNamespaceDay(EntitiesConfig config, ResolvedResource ns, DateTimeOffset at, CancellationToken ct)
    {
        bool small;
        lock (_days) small = _small.Contains(ns.Id);
        var length = small ? AzureMonitorSource.SmallChunk : PastChunk;
        var day = AzureMonitorSource.MetricChunk(at.AddTicks(-1), length);
        var key = (ns.Id, day, length);
        Task<IReadOnlyList<EntitySeries>> read;
        lock (_days)
        {
            if (!_days.TryGetValue(key, out read!))
            {
                _days[key] = read = ReadNamespace(config, ns, day + length, ct, length + Window);
                _order.Add(key);
                AzureMonitorSource.Trim(_days, _order, k => k.Day);
            }
            else Interlocked.Increment(ref _hits);
        }
        var from = at - Window;
        IReadOnlyList<EntitySeries> whole;
        try { whole = await read; }
        catch (Exception e)
        {
            Forget(key, read); // a read that failed is asked again next time, not remembered as failed
            if (small || !AzureMonitorSource.IsTooLarge(e) || ct.IsCancellationRequested) throw;
            lock (_days) _small.Add(ns.Id);
            Interlocked.Increment(ref _splits);
            return await ReadNamespaceDay(config, ns, at, ct); // the same read in pieces of an hour
        }
        return whole.Select(s =>
        {
            if (s.Times is null || s.Times.Count != s.Points.Count || s.Times.Any(t => t == DateTimeOffset.MinValue)) return s;
            var keep = Enumerable.Range(0, s.Points.Count).Where(i => s.Times[i] >= from && s.Times[i] < at).ToList();
            return s with { Points = keep.Select(i => s.Points[i]).ToList(), Times = keep.Select(i => s.Times[i]).ToList() };
        }).ToList();
    }

    private void Forget((string Namespace, DateTimeOffset Day, TimeSpan Length) key, Task<IReadOnlyList<EntitySeries>> read)
    {
        lock (_days)
            if (_days.TryGetValue(key, out var kept) && ReferenceEquals(kept, read)) { _days.Remove(key); _order.Remove(key); }
    }

    private async Task<IReadOnlyList<EntitySeries>> ReadNamespace(EntitiesConfig config, ResolvedResource ns, DateTimeOffset at, CancellationToken ct, TimeSpan window)
    {
        var all = new List<EntitySeries>();
        foreach (var group in new[] { config.Backlog, config.DeadLetter, config.Throughput, config.Outgoing }.Where(m => m is not null).GroupBy(m => m!.Aggregation))
        {
            // Azure Monitor has no "last": it is asked for the maximum of each grain, and the newest grain's point is the one the entity reads
            var asked = group.Key.Equals("last", StringComparison.OrdinalIgnoreCase) ? "maximum" : group.Key;
            var call = new MetricCall(null, asked, null, config.Interval is { } i ? AzureMonitorReader.Iso(i) : AzureMonitorReader.Interval);
            var read = await reader.ReadByDimensionAsync(ns.Id, call, group.Select(m => m!.Metric).Distinct(StringComparer.OrdinalIgnoreCase).ToList(), config.Dimension, at, window, ct);
            all.AddRange(asked == group.Key ? read : read.Select(r => r with { Aggregation = group.Key }));
        }
        return all;
    }

    public static IReadOnlyDictionary<string, IReadOnlyList<EntitySeries>> ReadRecording(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var result = new Dictionary<string, IReadOnlyList<EntitySeries>>(StringComparer.OrdinalIgnoreCase);
        foreach (var ns in doc.RootElement.EnumerateObject())
            result[ns.Name] = ns.Value.EnumerateArray().Select(e => new EntitySeries(
                e.GetProperty("entity").GetString() ?? "",
                e.GetProperty("metric").GetString() ?? "",
                e.TryGetProperty("aggregation", out var a) ? a.GetString() ?? "average" : "average",
                e.GetProperty("points").EnumerateArray().Select(p => p.GetDouble()).ToList())).ToList();
        return result;
    }
}

public sealed class ServiceBusSourceFactory(HttpClient? http = null, TimeProvider? time = null) : IMetricSourceFactory
{
    public const string SourceKind = "servicebus";

    public string Kind => SourceKind;

    public IMetricSource Create(SourceContext context)
    {
        if (AzureSettings.Of(context.Source).Entities is null)
            throw new InvalidOperationException("it has no entities block. Say which scope.resources rule finds the namespaces, which metrics are the backlog and the dead letters, and the name patterns (see docs/config-reference.md)");
        var connection = context.Source.Connection ?? "";
        string? recording = null;
        if (connection.StartsWith(ResourceGraphSourceFactory.RecordingPrefix, StringComparison.OrdinalIgnoreCase))
        {
            var file = connection[ResourceGraphSourceFactory.RecordingPrefix.Length..].Trim();
            recording = Path.IsPathRooted(file) || context.RegistryFolder is null ? file : Path.Combine(context.RegistryFolder, file);
            if (!File.Exists(recording)) throw new InvalidOperationException($"the recording {file} does not exist");
        }
        return new ServiceBusSource(context.Source.Name, context.EnvironmentId, context.Source, new AzureMonitorReader(http ?? Shared, context.Credential),
            context.Scope ?? new ScopeStore(), recording, time ?? TimeProvider.System, new LogAnalyticsReader(http ?? Shared, context.Credential), context.Rules);
    }

    private static readonly HttpClient Shared = new();
}
