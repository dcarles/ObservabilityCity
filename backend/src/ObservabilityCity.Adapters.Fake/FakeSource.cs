using System.Collections.Concurrent;
using ObservabilityCity.Contracts;
using ObservabilityCity.Core.Registry;
using ObservabilityCity.Core.Sources;

namespace ObservabilityCity.Adapters.Fake;

public sealed class FakeOptions
{
    /// <summary>Real seconds that one simulated day takes.</summary>
    public double DayLengthSeconds { get; set; } = 120;
    public TimeSpan PollInterval { get; set; } = TimeSpan.FromSeconds(1);
}

/// <summary>
/// Generates a healthy, gently noisy town with a daily traffic cycle and autoscaling, then layers
/// scenario effects on top. It answers for every node, so it can stand in for unwired systems later.
/// </summary>
public sealed class FakeSource(
    IReadOnlyDictionary<string, FakeProfile> profiles,
    FakeOptions options,
    TimeProvider clock,
    IReadOnlyList<Story>? stories = null) : IMetricSource, IFakeControl, IIncidentSource
{
    // The autoscaler aims for this share of capacity, so nominal load sits mid-way and spikes push it over.
    private const double TargetUtilisation = 0.65;

    private readonly DateTimeOffset _start = clock.GetUtcNow();
    private readonly ConcurrentDictionary<string, int> _instances = new();
    private readonly ConcurrentDictionary<string, double> _backlog = new(); // messages a consumer has fallen behind by
    private readonly ConcurrentDictionary<string, double> _deadLetters = new();
    private readonly ConcurrentDictionary<string, DateTimeOffset> _incidentStart = new();
    private DateTimeOffset _lastPoll;
    private readonly object _gate = new();
    private readonly List<FakeEffect> _effects = [];
    private int _nextId;
    private double _dayLength = options.DayLengthSeconds;
    private double _dayBase = 0.3; // the time of day at _dayBaseTime, as a fraction of the day
    private DateTimeOffset _dayBaseTime = clock.GetUtcNow();

    public StoryPlayer Story { get; } = new(stories ?? [], clock);

    /// <summary>The effects set by hand and the ones the story has in force now.</summary>
    private List<FakeEffect> AllEffects() =>
        Effects.Concat(Story.Effects().Select(e => new FakeEffect(e.Id, e.Target, e.Kind, e.Intensity))).ToList();

    string IIncidentSource.Name => "fake";
    public string Name => "fake";
    public TimeSpan PollInterval => options.PollInterval;

    public bool Calm { get; set; }

    public IReadOnlyList<FakeEffect> Effects
    {
        get { lock (_gate) return _effects.ToList(); }
    }

    public FakeEffect Add(string target, FakeEffectKind kind, double intensity)
    {
        if ((target.Contains('#') || target.Contains('/')) && (kind != FakeEffectKind.Saturate || target.EndsWith('#') || target.StartsWith('#') || target.EndsWith('/') || target.StartsWith('/')))
            throw new ArgumentException($"'{target}': only DB saturated can be aimed at one tenant or part, as store#tenant, store/part or store#tenant/part", nameof(target));
        var e = new FakeEffect($"fx{Interlocked.Increment(ref _nextId)}", target, kind, Math.Clamp(intensity, 0, 1));
        lock (_gate) _effects.Add(e);
        if (kind == FakeEffectKind.Incident) _incidentStart[e.Id] = clock.GetUtcNow();
        return e;
    }

    public bool Remove(string id)
    {
        lock (_gate) return _effects.RemoveAll(e => e.Id == id) > 0;
    }

    public void Clear()
    {
        lock (_gate) _effects.Clear();
    }

    public bool SetIntensity(string id, double intensity)
    {
        lock (_gate)
        {
            var i = _effects.FindIndex(e => e.Id == id);
            if (i < 0) return false;
            _effects[i] = _effects[i] with { Intensity = Math.Clamp(intensity, 0, 1) };
            return true;
        }
    }

    public void Reset()
    {
        Story.Stop();
        DayLengthSeconds = options.DayLengthSeconds;
        lock (_gate) _effects.Clear();
        _backlog.Clear();
        _deadLetters.Clear();
        _instances.Clear();
    }

    /// <summary>Position in the simulated day, 0 to 1. Frozen while Calm.</summary>
    public double DayFraction
    {
        get
        {
            if (Calm) return 0.5;
            lock (_gate) return (_dayBase + (clock.GetUtcNow() - _dayBaseTime).TotalSeconds / _dayLength) % 1.0;
        }
    }

    public double DayLengthSeconds
    {
        get { lock (_gate) return _dayLength; }
        set
        {
            lock (_gate)
            {
                var now = clock.GetUtcNow();
                _dayBase = (_dayBase + (now - _dayBaseTime).TotalSeconds / _dayLength) % 1.0;
                _dayBaseTime = now;
                _dayLength = Math.Clamp(value, 5, 3600);
            }
        }
    }

    /// <summary>Severity for an Incident effect's intensity: 0.85 and up is sev 1, then 0.6, 0.35, and sev 4 below.</summary>
    public static int SeverityOf(double intensity) => intensity >= 0.85 ? 1 : intensity >= 0.6 ? 2 : intensity >= 0.35 ? 3 : 4;

    public IReadOnlyList<Incident> Current(Registry registry)
    {
        var nodeGroup = registry.AllNodes.ToDictionary(n => n.Id, n => n.GroupId);
        return AllEffects().Where(e => e.Kind == FakeEffectKind.Incident)
            .SelectMany(e => registry.Groups
                .Where(g => e.Target == "*" || e.Target == g.Id || nodeGroup.GetValueOrDefault(e.Target) == g.Id)
                .Select(g => new Incident($"{e.Id}-{g.Id}", g.Id, SeverityOf(e.Intensity), $"Simulated sev{SeverityOf(e.Intensity)} incident", _incidentStart.GetOrAdd(e.Id, _ => clock.GetUtcNow()))))
            .ToList();
    }

    public Task<IReadOnlyDictionary<string, NodeReading>> PollAsync(Registry registry, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var t = (now - _start).TotalSeconds;
        var effects = AllEffects();
        var result = new Dictionary<string, NodeReading>();
        var dt = _lastPoll == default ? 0 : Math.Clamp((now - _lastPoll).TotalSeconds, 0, 5);
        _lastPoll = now;

        // A vendor that is down or failing makes the calls our systems send it fail too; that is also how its health would be read for real.
        var vendorTrouble = registry.Vendors.ToDictionary(v => v.Node.Id, v => VendorTrouble(effects.Where(e => Applies(e, v.Node)).ToList()));
        double CallerTrouble(string id) => registry.Vendors.Where(v => v.CalledBy.Contains(id)).Select(v => 0.4 * vendorTrouble[v.Node.Id]).DefaultIfEmpty(0).Max();

        var consumers = registry.ConsumerIds;
        var tenants = TenantsOf(registry.ActiveEnvironment);
        foreach (var node in registry.AllNodes.Concat(registry.Vendors.Select(v => v.Node)))
        {
            var isVendor = node.GroupId == RegistryVendor.GroupId;
            var p = FakeProfiles.Fill(profiles.GetValueOrDefault(node.Id), node.Kind);
            if (isVendor)
            {
                // a third party is one opaque service: no instances or CPU to see, only the calls we make to it
                p.MinInstances = p.MaxInstances = 1;
                p.PerInstanceRps = p.Rps!.Value * 2;
            }
            var perInstanceRps = p.PerInstanceRps!.Value; // Fill gives every profile one
            var fx = effects.Where(e => Applies(e, node)).ToList();
            if (fx.Any(e => e.Kind == FakeEffectKind.Stale)) continue; // the source says nothing about this node

            // Daily cycle: quiet at night, busy mid-afternoon.
            var cycle = Calm ? 0.8 : 0.55 + 0.45 * (0.5 - 0.5 * Math.Cos(2 * Math.PI * (DayFraction - 0.2)));
            var noise = Calm ? 1.0 : 1 + 0.07 * Wobble(node.Id, t, 11) + 0.03 * Wobble(node.Id, t, 3.1);

            var trafficFx = fx.Where(e => e.Kind == FakeEffectKind.Traffic).Sum(e => 4 * e.Intensity);
            var down = fx.Any(e => e.Kind == FakeEffectKind.Down);
            var rps = down ? 0 : p.Rps!.Value * cycle * noise * (1 + trafficFx);

            // Autoscale one step per poll toward what the load needs.
            var isStore = node.Kind == NodeKind.Database;
            var wanted = isStore ? p.MinInstances!.Value : (int)Math.Clamp(Math.Ceiling(rps / (perInstanceRps * TargetUtilisation)), p.MinInstances!.Value, p.MaxInstances!.Value);
            var current = _instances.GetOrAdd(node.Id, _ => Math.Max(wanted, p.MinInstances.Value));
            if (!Calm) current += Math.Sign(wanted - current);
            else current = Math.Max(p.MinInstances.Value, (int)Math.Ceiling(p.Rps!.Value * 0.8 / (perInstanceRps * TargetUtilisation)));
            _instances[node.Id] = current;

            var unhealthyShare = down ? 1.0 : Math.Clamp(fx.Where(e => e.Kind == FakeEffectKind.UnhealthyInstances).Sum(e => e.Intensity), 0, 1);
            var unhealthy = (int)Math.Ceiling(current * unhealthyShare - 1e-9);
            var healthy = Math.Max(0, current - unhealthy);

            var errorFx = fx.Where(e => e.Kind == FakeEffectKind.Errors).Select(e => 0.03 + 0.30 * e.Intensity).DefaultIfEmpty(0).Max();
            var errors = Math.Clamp(p.ErrorRate!.Value * (Calm ? 1 : 1 + 0.4 * Wobble(node.Id, t, 7)) + errorFx + CallerTrouble(node.Id), 0, 1);

            var latencyFx = fx.Where(e => e.Kind == FakeEffectKind.Latency).Sum(e => 9 * e.Intensity);
            // Latency rises a little when instances are saturated, and with load on a degraded fleet.
            var saturation = healthy > 0 ? Math.Min(2.0, rps / (healthy * perInstanceRps)) : 2.0;
            var latency = p.LatencyMs!.Value * (1 + latencyFx) * (0.9 + 0.2 * saturation) * (Calm ? 1 : 1 + 0.05 * Wobble(node.Id, t, 5));

            double? cpu = null, memory = null, utilisation = null, throttled = null, errorThrottle = null;
            double load = down ? 0 : saturation;
            List<TenantReading>? tenantReadings = null;
            List<PartReading>? ownParts = null;
            double? ownLimit = null;
            if (!down && isStore)
            {
                // A data store is provisioned for a ceiling, so what matters is how much of it is used and what gets turned away.
                var provisioned = p.Rps!.Value * 1.6;
                var saturate = fx.Where(e => e.Kind == FakeEffectKind.Saturate && e.Tenant is null && e.Part is null).Sum(e => 0.6 * e.Intensity);
                utilisation = Math.Clamp(rps / provisioned + saturate, 0, 1.2);
                throttled = utilisation > 0.95 ? Math.Min(0.6, (utilisation.Value - 0.95) * 2.4) : 0;
                if (node.TenantPattern is not null && tenants.Count > 0)
                {
                    // one database for each tenant: it has its own share of the traffic and its own use of its own capacity
                    var weights = tenants.ToDictionary(tn => tn.Id, tn => TenantWeight(tn));
                    var sum = weights.Values.Sum();
                    tenantReadings = [];
                    foreach (var tn in tenants)
                    {
                        var skew = 0.8 + 0.4 * (StableHash(node.Id + "/" + tn.Id) % 100) / 100.0;
                        var own = fx.Where(e => e.Kind == FakeEffectKind.Saturate && e.Tenant == tn.Id && e.Part is null).Sum(e => 0.6 * e.Intensity);
                        var u = Math.Clamp(rps / provisioned * skew + saturate + own, 0, 1.2);
                        var th = u > 0.95 ? Math.Min(0.6, (u - 0.95) * 2.4) : 0;
                        var limit = FakeLimits[StableHash(node.Id + "/" + tn.Id + "/limit") % FakeLimits.Length];
                        var tenantRps = rps * weights[tn.Id] / sum;
                        List<PartReading>? parts = null;
                        if (p.Parts is { Count: > 0 } names)
                        {
                            // the database's shared pool and each piece with capacity of its own: a part can run out while the others are fine
                            double PartUse(string? name)
                            {
                                var hit = fx.Where(e => e.Kind == FakeEffectKind.Saturate && e.Part is not null && string.Equals(e.Part, name, StringComparison.OrdinalIgnoreCase) && (e.Tenant is null || e.Tenant == tn.Id)).Sum(e => 0.9 * e.Intensity);
                                return Math.Clamp(rps / provisioned * skew * (name is null ? 1 : 0.7) + saturate + own + hit, 0, 1.2);
                            }
                            double Throttle(double use) => use > 0.95 ? Math.Min(0.6, (use - 0.95) * 2.4) : 0;
                            parts = [new PartReading("", PartKind.Shared, PartUse(null), Throttle(PartUse(null)), tenantRps * 0.7, limit)];
                            foreach (var name in names)
                                parts.Add(new PartReading(name, PartKind.Dedicated, PartUse(name), Throttle(PartUse(name)), tenantRps * 0.3 / names.Count, limit));
                            u = parts.Max(x => x.Utilisation!.Value);
                            th = parts.Max(x => x.Throttled!.Value);
                        }
                        tenantReadings.Add(new TenantReading(tn.Id, u, th, tenantRps, Limit: limit, Parts: parts));
                    }
                    // the store's own numbers follow its customers; the snapshot builder works out the same from the units
                    var customers = tenantReadings.Where(r => tenants.First(tn => tn.Id == r.TenantId).Kind != TenantKind.Test).ToList();
                    if (customers.Count > 0)
                    {
                        utilisation = customers.Max(r => r.Utilisation);
                        throttled = customers.Max(r => r.Throttled);
                        // a dedicated container turning requests away only fails the calls that use it: the shared pool's own figure drives the store's errors
                        errorThrottle = customers.Max(r => r.Parts is { Count: > 0 } ps ? ps[0].Throttled ?? 0 : r.Throttled ?? 0);
                    }
                }
                else if (node.TenantPattern is null && p.Parts is { Count: > 0 } ownNames)
                {
                    // a database with no tenant databases, split into parts: its shared pool and each piece with capacity of its own, as a tenant's database is
                    ownLimit = FakeLimits[StableHash(node.Id + "/limit") % FakeLimits.Length];
                    double PartUse(string? name)
                    {
                        var hit = fx.Where(e => e.Kind == FakeEffectKind.Saturate && e.Part is not null && string.Equals(e.Part, name, StringComparison.OrdinalIgnoreCase)).Sum(e => 0.9 * e.Intensity);
                        return Math.Clamp(rps / provisioned * (name is null ? 1 : 0.7) + saturate + hit, 0, 1.2);
                    }
                    double Throttle(double use) => use > 0.95 ? Math.Min(0.6, (use - 0.95) * 2.4) : 0;
                    ownParts = [new PartReading("", PartKind.Shared, PartUse(null), Throttle(PartUse(null)), rps * 0.7, ownLimit)];
                    foreach (var name in ownNames)
                        ownParts.Add(new PartReading(name, PartKind.Dedicated, PartUse(name), Throttle(PartUse(name)), rps * 0.3 / ownNames.Count, ownLimit));
                    utilisation = ownParts.Max(x => x.Utilisation!.Value);
                    throttled = ownParts.Max(x => x.Throttled!.Value);
                    // a dedicated container turning requests away only fails the calls that use it: the shared pool's own figure drives the errors
                    errorThrottle = ownParts[0].Throttled;
                }
                load = utilisation!.Value;
                errors = Math.Clamp(errors + (errorThrottle ?? throttled!.Value) * 0.2, 0, 1);
            }
            else if (!down && !isVendor)
            {
                var cpuFx = fx.Where(e => e.Kind == FakeEffectKind.HighCpu).Sum(e => 0.55 * e.Intensity);
                var memFx = fx.Where(e => e.Kind == FakeEffectKind.HighMemory).Sum(e => 0.5 * e.Intensity);
                var kindMem = node.Kind == NodeKind.Worker ? 0.46 : 0.38;
                cpu = Math.Clamp(0.1 + 0.5 * saturation + cpuFx + (Calm ? 0 : 0.03 * Wobble(node.Id, t, 4.3)), 0.02, 1.0);
                memory = Math.Clamp(kindMem + memFx + (Calm ? 0 : 0.05 * Wobble(node.Id, t, 53)), 0.05, 1.0);
            }

            double? queueDepth = null, oldest = null, deadLetters = null;
            if (node.Kind == NodeKind.Worker && consumers.Contains(node.Id))
            {
                // A consumer: messages arrive at the request rate and leave at what its healthy instances can take.
                var slow = fx.Where(e => e.Kind == FakeEffectKind.Backlog).Sum(e => 0.95 * e.Intensity);
                var serviceRate = down ? 0 : healthy * perInstanceRps * (1 - Math.Clamp(slow, 0, 0.95));
                var arrival = down ? p.Rps!.Value * cycle : rps;
                var behind = _backlog.GetValueOrDefault(node.Id);
                behind = Math.Clamp(behind + (arrival - serviceRate) * dt, 0, 250_000);
                if (arrival <= serviceRate) behind = Math.Max(0, behind - 0.05 * behind * dt); // catches up faster once it can
                _backlog[node.Id] = behind;
                queueDepth = Math.Round(behind + arrival * 0.04);
                oldest = Math.Round(behind / Math.Max(1.0, serviceRate), 1);

                var poison = fx.Where(e => e.Kind == FakeEffectKind.Poison).Sum(e => 8 * e.Intensity);
                var dead = _deadLetters.GetValueOrDefault(node.Id);
                dead = Math.Max(0, dead * (1 - 0.004 * dt) + (poison + errors * rps * 0.02) * dt);
                _deadLetters[node.Id] = dead;
                deadLetters = Math.Round(dead);
            }

            // A function runs two jobs. With errors on, its first job fails its last run; with the app down, its jobs are overdue.
            var jobs = node.Kind != NodeKind.Function ? null : FakeJobs(node, now, fx.Any(e => e.Kind == FakeEffectKind.Errors), down);
            result[node.Id] = new NodeReading(now, !down, current, healthy, load, rps, errors, latency, cpu, memory, utilisation, throttled, queueDepth, oldest, deadLetters, tenantReadings,
                App: node.Kind == NodeKind.Function ? AppState.Running : null, Jobs: jobs, Regions: RegionsOf(p.Regions, down ? 0 : current, cpu, memory),
                Routes: node.Kind == NodeKind.Api && !down ? FakeRoutes(node, rps, errors) : null,
                Limit: ownLimit, Parts: ownParts);
        }

        // What each pillar with messaging sends and receives, as a broker would report it: the traffic of the services that publish and of the workers that read, over a five minute window
        foreach (var g in registry.Groups.Where(g => !g.IsHub && (registry.Topics.Any(x => x.GroupId == g.Id) || registry.Subscriptions.Any(x => x.ConsumerGroupId == g.Id))))
        {
            double Rate(IEnumerable<string> ids) => ids.Select(id => result.TryGetValue(id, out var r) ? r.RequestsPerSecond : 0).Sum();
            var published = g.Nodes.Where(n => registry.Topics.Any(x => x.GroupId == g.Id && x.Service is not null && x.Service == n.Service)).Select(n => n.Id);
            var read = registry.Subscriptions.Where(x => x.ConsumerGroupId == g.Id).Select(x => x.ConsumerId).Distinct();
            result[NodeReading.FlowKey(g.Id)] = new NodeReading(now, true, 0, 0, 0, 0, 0, 0, Flow: new PillarFlowReading(Math.Round(Rate(published), 3), Math.Round(Rate(read), 3), 300));
        }

        return Task.FromResult<IReadOnlyDictionary<string, NodeReading>>(result);
    }

    /// <summary>
    /// The calls an API serves, as span metrics would report them: a fixed set of routes for the service (the same on every run), each with its part of the requests, mostly reads
    /// and a few writes, and failures a little likelier on writes. The parts add up to the API's rate.
    /// </summary>
    private static List<RouteReading> FakeRoutes(RegistryNode node, double rps, double errors)
    {
        var name = (node.Service ?? node.Id[(node.Id.IndexOf('.') + 1)..]).ToLowerInvariant();
        (string Method, string Route, double Weight)[] shape =
        [
            ("GET", $"{name}/{{id}}", 38), ("GET", name, 22), ("GET", $"{name}/{{id}}/status", 12), ("POST", name, 14), ("PUT", $"{name}/{{id}}", 8), ("DELETE", $"{name}/{{id}}", 2), ("PATCH", $"{name}/{{id}}/flags", 4),
        ];
        // each service leans a little differently, but always the same way
        var lean = shape.Select((r, i) => r.Weight * (0.75 + 0.5 * (((StableHash(node.Id) & 0x7fffffff) >> i) % 7) / 6.0)).ToArray();
        var total = lean.Sum();
        return shape.Select((r, i) => new RouteReading(r.Method, r.Route, rps * lean[i] / total, Math.Clamp(errors * (r.Method == "GET" ? 0.8 : 1.6), 0, 1))).ToList();
    }

    /// <summary>
    /// A service in several regions: the instances divided by weight (each region keeps at least one while the service is up), the busiest region
    /// running hottest, and each region's share of the requests. Null for a service in fewer than two.
    /// </summary>
    private static List<RegionReading>? RegionsOf(Dictionary<string, double>? weights, int instances, double? cpu, double? memory)
    {
        if (weights is not { Count: >= 2 }) return null;
        var total = weights.Values.Sum();
        var top = weights.Values.Max() / total;
        var left = instances;
        var ordered = weights.OrderByDescending(w => w.Value).ToList();
        var result = new List<RegionReading>();
        for (var i = 0; i < ordered.Count; i++)
        {
            var (name, weight) = (ordered[i].Key, ordered[i].Value);
            var share = weight / total;
            var n = instances == 0 ? 0 : i == ordered.Count - 1 ? Math.Max(0, left) : Math.Clamp((int)Math.Round(instances * share), 1, Math.Max(1, left - (ordered.Count - 1 - i)));
            left -= n;
            var heat = 0.7 + 0.6 * share / top;
            result.Add(new RegionReading(name, n, cpu is null ? null : Math.Clamp(cpu.Value * heat, 0.02, 1), memory is null ? null : Math.Clamp(memory.Value * (0.9 + 0.2 * share / top), 0.05, 1), share));
        }
        return result;
    }

    private static List<JobReading> FakeJobs(RegistryNode node, DateTimeOffset now, bool failing, bool down) =>
        new[] { "daily", "hourly" }.Select((name, i) => new JobReading(name, null,
            now.AddMinutes(down ? -90 : -(10 + 7 * i)), !(failing && i == 0), now.AddMinutes(down ? -30 : 50 - 7 * i))).ToList();

    /// <summary>How badly a vendor is failing, 0 to 1: all of it when down, else the error effects' rate.</summary>
    private static double VendorTrouble(List<FakeEffect> fx) =>
        fx.Any(e => e.Kind == FakeEffectKind.Down) ? 1 : fx.Where(e => e.Kind == FakeEffectKind.Errors).Select(e => 0.03 + 0.30 * e.Intensity).DefaultIfEmpty(0).Max();

    private static bool Applies(FakeEffect e, RegistryNode n) =>
        (e.Scope == "*" || e.Scope == n.Id || e.Scope == n.GroupId) && (e.Tenant is null || n.TenantPattern is not null);

    /// <summary>The tenants of the environment, then the ones the fake source "finds" in the data that the environment does not list.</summary>
    private static List<(string Id, TenantKind Kind)> TenantsOf(RegistryEnvironment? env) =>
        env is null ? [] : env.Tenants.Select(t => (t.Id, t.Kind)).Concat(env.UndeclaredTenants.Select(id => (id, TenantKind.Unknown))).ToList();

    /// <summary>How much traffic a tenant brings, relative to the others: customers differ a little, a test tenant brings next to none.</summary>
    private static double TenantWeight((string Id, TenantKind Kind) t) => t.Kind switch
    {
        TenantKind.Test => 0.08,
        TenantKind.Unknown => 0.5,
        _ => 1 + 0.6 * (StableHash(t.Id) % 100) / 100.0,
    };

    /// <summary>Smooth, repeatable wobble in -1..1 that differs per node.</summary>
    /// <summary>The sizes a made-up tenant database can be provisioned at, so the town shows different limits side by side.</summary>
    private static readonly double[] FakeLimits = [4000, 10000, 20000];

    private static double Wobble(string id, double t, double period)
    {
        var h = StableHash(id);
        return 0.6 * Math.Sin(t / period + h % 97) + 0.4 * Math.Sin(t / (period * 0.37) + h % 31);
    }

    private static int StableHash(string s)
    {
        var h = 17;
        foreach (var c in s) h = unchecked(h * 31 + c);
        return Math.Abs(h);
    }
}
