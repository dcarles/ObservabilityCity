using ObservabilityCity.Adapters.Fake;
using ObservabilityCity.Contracts;
using ObservabilityCity.Core.History;
using ObservabilityCity.Core.Links;
using ObservabilityCity.Core.Logs;
using ObservabilityCity.Core.Registry;
using ObservabilityCity.Core.Scope;
using ObservabilityCity.Core.Snapshots;
using ObservabilityCity.Core.Sources;
using ObservabilityCity.Host;
using Microsoft.AspNetCore.SignalR;

var builder = WebApplication.CreateBuilder(args);

// The adapters this build has: every module found in adapters/ beside the program (Adapters:Path moves the folder). A live environment starts
// one source for each source its file defines. The host knows no platform by name; no module for it means its kinds are unknown. They are loaded
// before the towns, because each module reads and checks the settings of its own kinds' sources.
var adapterFolder = builder.Configuration["Adapters:Path"] ?? Path.Combine(AppContext.BaseDirectory, "adapters");
var plugins = AdapterLoader.LoadFrom(adapterFolder);
foreach (var problem in plugins.Problems) Console.Error.WriteLine(problem);
var sourceCatalog = new AdapterCatalog(plugins.Modules);

// A town whose files every other file depends on being sound stops the server, as before; an extra town that is broken is left out and reported.
var townFolders = RegistryPath.ResolveAll(builder.Configuration);
var loaded = new List<(string Folder, Registry Registry)>();
foreach (var folder in townFolders)
{
    try { loaded.Add((folder, RegistryLoader.LoadResilient(folder, sourceCatalog))); }
    catch (Exception e) when (loaded.Count > 0)
    {
        Console.Error.WriteLine($"Town {folder} left out: {e.Message.ReplaceLineEndings(" ")}");
    }
}
foreach (var (_, registry) in loaded)
    foreach (var notice in registry.Notices) Console.Error.WriteLine($"Registry notice ({registry.Town.Id}): {notice}");

// `dotnet run --project src/ObservabilityCity.Host -- --write-schema` refreshes the registry's editor schemas and exits.
if (args.Contains("--write-schema"))
{
    foreach (var (folder, registry) in loaded)
    {
        RegistrySchema.Write(registry, folder, sourceCatalog);
        Console.WriteLine($"Schemas written to {Path.Combine(folder, RegistrySchema.FolderName)}");
    }
    return;
}

var fakeOptions = builder.Configuration.GetSection("Fake").Get<FakeOptions>() ?? new FakeOptions();
var snapshotInterval = TimeSpan.FromSeconds(builder.Configuration.GetValue("Snapshot:IntervalSeconds", 2.0));
// viewers are sent a snapshot when something changed, and at least this often so the feed shows it is alive (0 sends every tick)
var keepAliveSeconds = builder.Configuration.GetValue("Snapshot:KeepAliveSeconds", 15.0);
var staleAfter = TimeSpan.FromSeconds(builder.Configuration.GetValue("Snapshot:StaleAfterSeconds", 30.0));
// The history section: how far back a live town can be taken and where the frames are kept (see HistoryOptions)
var historyOptions = builder.Configuration.GetSection("History").Get<HistoryOptions>() ?? new HistoryOptions();

Console.WriteLine($"Adapters: {string.Join(", ", sourceCatalog.Modules)}");
foreach (var (_, registry) in loaded)
    foreach (var environment in registry.Environments)
        foreach (var problem in sourceCatalog.Check(environment)) Console.Error.WriteLine(problem);

// The log for what happens before the host is built and by objects made outside it (the reading cache, which says when it cannot save), with the levels the Logging section sets.
var startupLogs = LoggerFactory.Create(b => b.AddConfiguration(builder.Configuration.GetSection("Logging")).AddSimpleConsole());

// One runtime for each environment of each town (a town without environments has the one, "demo"): its own source, readings and snapshots.
var townRuntimes = new List<TownRuntime>();
var hostedByTown = new List<(TownRuntime Town, List<EnvironmentRuntime> Runtimes)>();
foreach (var (folder, registry) in loaded)
{
    if (townRuntimes.Any(t => t.Id == registry.Town.Id))
    {
        Console.Error.WriteLine($"Town {folder} left out: another town already has the id '{registry.Town.Id}'.");
        continue;
    }
    var registries = new RegistryHolder(registry, sourceCatalog);
    // A demo town runs on the fake source and can be steered (Break things, stories). A live town has no fake source at all and no /api/fake.
    // The mode is read once, when the server starts: change town.yaml and restart to switch.
    var demo = registry.Town.IsDemo;
    var mode = registry.Town.Mode;
    var fakeProfiles = demo ? FakeProfiles.Load(folder) : new Dictionary<string, FakeProfile>();
    var (stories, storyNotices) = demo ? StoryFiles.Load(folder) : ([], []);
    foreach (var notice in storyNotices) Console.Error.WriteLine($"Registry notice ({registry.Town.Id}): {notice}");
    var environmentIds = registry.Environments.Count > 0 ? registry.Environments.Select(e => e.Id).ToList() : [Registry.DemoEnvironmentId];
    var runtimes = new List<EnvironmentRuntime>();
    foreach (var environmentId in environmentIds)
    {
        // link discovery saves under the town's folder, one folder for each environment; a town without a links block has none
        var discovered = registry.Environments.FirstOrDefault(e => e.Id == environmentId)?.Links is not null
            ? new DiscoveredLinks(Path.Combine(folder, RegistryReloader.DiscoveredFolder, "links", environmentId)) : null;
        var view = new EnvironmentRegistry(registries, environmentId, discovered, kinds: sourceCatalog);
        var fake = demo ? new FakeSource(fakeProfiles, fakeOptions, TimeProvider.System, stories) : null;
        // a live environment polls what its file defines; a demo town has the fake source and nothing else
        var set = fake is not null || registry.Environments.FirstOrDefault(e => e.Id == environmentId) is not { } environment
            ? new SourceSet(fake is null ? [] : [fake], [])
            : sourceCatalog.Build(environment, folder);
        foreach (var problem in set.Problems) Console.Error.WriteLine($"Source notice ({registry.Town.Id}): {problem}");
        var state = new LatestState();
        // a live town carries on from the last readings after a restart (the town's freshness rule still decides whether they count); a demo town has none
        var readings = fake is null ? new ReadingCache(Path.Combine(folder, RegistryReloader.DiscoveredFolder, "readings", environmentId), startupLogs.CreateLogger<ReadingCache>()) : null;
        if (readings is not null)
            foreach (var source in set.Sources) state.Update(source.Name, readings.Load(source.Name));
        var store = new SnapshotStore();
        var snapshots = new SnapshotBuilder(view, state, TimeProvider.System)
        {
            IncidentSources = fake is null ? [] : [fake],
            HealthSources = set.Sources.OfType<IHealthEventSource>().ToList(),
            Environment = environmentId,
            Traffic = discovered?.Traffic,
            ScopeSource = set.Scope,
            FixedAssets = demo ? FakeAssets.Load(folder) : null,
            Mode = mode,
            StaleAfter = staleAfter,
            SourceIntervals = set.Sources.Where(s => s is not IHealthEventSource).GroupBy(s => s.Name).ToDictionary(g => g.Key, g => g.First().PollInterval),
            SourceLateAfter = (registry.Environments.FirstOrDefault(e => e.Id == environmentId)?.Sources ?? []).Where(s => s.LateAfterSeconds is not null).ToDictionary(s => s.Name, s => TimeSpan.FromSeconds(s.LateAfterSeconds!.Value)),
            // a demo town has its own sped-up day; a live one shows the real time of day
            DayFraction = fake is null ? () => TimeProvider.System.GetLocalNow().TimeOfDay.TotalDays : () => fake.DayFraction,
        };
        var scopeStore = set.Scope ?? new ScopeStore();
        ILogSource logs = fake is null ? new QueryLogSource(set.Sources, view, scopeStore, TimeProvider.System) : new FakeLogSource(state, TimeProvider.System, staleAfter);
        ObservabilityCity.Core.Apis.ApiCatalogue apis = fake is null
            ? new ObservabilityCity.Core.Apis.ApiCatalogue(view, scopeStore, name => set.Sources.OfType<ObservabilityCity.Core.Apis.IApiCatalogueSource>().FirstOrDefault(s => s.Name == name), TimeProvider.System)
            : DemoApis(view);
        // only a live environment has a past worth keeping; a demo town's data is made up
        // the environment's folder holds one folder for each store, and each holds its day folders and its own index folder
        var historyFolder = Path.Combine(historyOptions.FolderFor(folder, registry.Town.Id), environmentId);
        var history = fake is null && historyOptions.Enabled ? new FileHistoryStore(Path.Combine(historyFolder, "recorded"), historyOptions.Interval, startupLogs.CreateLogger<FileHistoryStore>()) : null;
        var rebuiltHistory = history is null ? null : new FileHistoryStore(Path.Combine(historyFolder, "rebuilt"), historyOptions.Interval, startupLogs.CreateLogger<FileHistoryStore>());
        // each environment may keep its own number of days (history.days in its file); the rest of the History section is the app's
        var envHistory = historyOptions.ForDays(registry.Environments.FirstOrDefault(e => e.Id == environmentId)?.HistoryDays);
        runtimes.Add(new EnvironmentRuntime(registry.Town.Id, environmentId, view, fake, state, snapshots, store, logs, set.Sources, set.Problems, scopeStore, discovered, readings) { Apis = apis, History = history, RebuiltHistory = rebuiltHistory, HistorySettings = history is null ? null : envHistory });
    }
    var town = new TownRuntime(registry.Town.Id, registry.Town.Name, folder, registries, new EnvironmentSet(runtimes, registry.DefaultEnvironmentId, registry.Town.Id));
    townRuntimes.Add(town);
    hostedByTown.Add((town, runtimes));
}
var defaultTown = builder.Configuration["Registry:DefaultTown"] is { Length: > 0 } wanted && townRuntimes.Any(t => t.Id == wanted) ? wanted : townRuntimes[0].Id;
var towns = new TownSet(townRuntimes, defaultTown);

builder.Services.AddSingleton(towns);
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<IslandViews>();
// Polling:AlwaysOn keeps every environment polling whether or not a browser looks at it (the way tests and a pre-warmed hosted server want it)
var alwaysOn = builder.Configuration.GetValue("Polling:AlwaysOn", false);
foreach (var (town, runtimes) in hostedByTown)
{
    foreach (var rt in runtimes) rt.Demand.AlwaysOn = alwaysOn;
    var holder = town.Registry;
    builder.Services.AddSingleton<IHostedService>(sp => new RegistryReloader(
        holder, town.Folder, TimeSpan.FromSeconds(builder.Configuration.GetValue("Registry:WatchSeconds", 5.0)), sp.GetRequiredService<ILogger<RegistryReloader>>()));
    foreach (var rt in runtimes)
    {
        // AddHostedService would keep only the first of each type, so these are added as plain services
        builder.Services.AddSingleton<IHostedService>(sp => new SourcePoller(rt.Sources, rt.Registry, rt.State, sp.GetRequiredService<ILogger<SourcePoller>>(), rt.Readings, demand: rt.Gate));
        if (rt.Discovered is not null && rt.Sources.OfType<IDependencySource>().FirstOrDefault(s => s.CanReadDependencies && ((IMetricSource)s).Name == rt.Registry.Current.ActiveEnvironment?.Links?.Source) is { } dependencies)
            builder.Services.AddSingleton<IHostedService>(sp => new LinkDiscoveryRunner(dependencies, rt.Scope, rt.Registry, rt.Discovered, TimeProvider.System, sp.GetRequiredService<ILogger<LinkDiscoveryRunner>>(), rt.Gate));
        if (rt.Discovered is not null && rt.Registry.Current.ActiveEnvironment?.Links?.Traffic is not null
            && rt.Sources.OfType<IDependencySource>().FirstOrDefault(s => s.CanReadDependencies && ((IMetricSource)s).Name == rt.Registry.Current.ActiveEnvironment.Links.Source) is { } trafficSource)
            builder.Services.AddSingleton<IHostedService>(sp => new LinkTrafficRunner(trafficSource, rt.Scope, rt.Registry, rt.Discovered.Traffic, TimeProvider.System, sp.GetRequiredService<ILogger<LinkTrafficRunner>>(), trafficSource as IRateHistory, rt.Gate));
        if (rt.History is { } frames)
            builder.Services.AddSingleton<IHostedService>(sp => new HistoryRecorder(frames, rt.Store, rt.HistorySettings ?? historyOptions, rt.Gate, TimeProvider.System, sp.GetRequiredService<ILogger<HistoryRecorder>>(), rt.RebuiltHistory));
        if (rt.History is { } recordedFrames && rt.RebuiltHistory is { } rebuiltFrames && rt.Fake is null)
        {
            var pastFrames = new PastFrameBuilder(rt.Builder, rt.State, rt.Registry, rt.Sources, startupLogs.CreateLogger<PastFrameBuilder>());
            var rebuilder = new HistoryRebuilder(recordedFrames, rebuiltFrames, pastFrames, historyOptions.Interval, TimeProvider.System, startupLogs.CreateLogger<HistoryRebuilder>());
            if (rebuilder.CanRebuildFrom(rt.Sources))
            {
                rt.Filler = new HistoryFiller(rebuilder, rt.Sources, rt.HistorySettings ?? historyOptions, rt.Gate, TimeProvider.System, startupLogs.CreateLogger<HistoryFiller>());
                builder.Services.AddSingleton<IHostedService>(rt.Filler);
            }
        }
        builder.Services.AddSingleton<IHostedService>(sp => new SnapshotPublisher(rt.Builder, rt.Store,
            new SignalRSnapshotNotifier(sp.GetRequiredService<IHubContext<TownHub>>(), town.Environments, sp.GetRequiredService<IslandViews>()),
            snapshotInterval, sp.GetRequiredService<ILogger<SnapshotPublisher>>(), keepAliveSeconds > 0 ? TimeSpan.FromSeconds(keepAliveSeconds) : null));
    }
}
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter()));
builder.Services.AddSignalR();
builder.Services.AddOpenApi("v1", o =>
{
    o.OpenApiVersion = Microsoft.OpenApi.OpenApiSpecVersion.OpenApi3_0;
    o.AddSchemaTransformer<RequireAllPropertiesTransformer>();
    o.AddDocumentTransformer<TidyDocumentTransformer>();
});

var app = builder.Build();

// Before every endpoint, the hub included: a request from a site that is not ours is refused (see OriginGuard). Hosting also filters the Host header through AllowedHosts in appsettings.json.
app.UseMiddleware<OriginGuard>((IReadOnlyCollection<string>)(builder.Configuration.GetSection("Security:AllowedOrigins").Get<string[]>() ?? []));

app.MapGet("/api/health", () => Results.Ok(new { status = "ok", town = towns.Default.Registry.Current.Town.Name }))
   .ExcludeFromDescription();

// The towns the server runs. Which one an endpoint answers for is the ?town= of its address, and which environment of it the ?env=; without them, the defaults.
app.MapGet("/api/towns", (TownSet all) => all.Infos)
   .Produces<TownSummary[]>()
   .WithName("GetTowns");

app.MapGet("/api/environments", (EnvironmentSet envs) =>
        !envs.Exists ? EnvironmentNotFound(envs, null) : Results.Ok(envs.All.Select(e => new EnvironmentInfo(e.Id, e.Registry.Current.ActiveEnvironment?.Name ?? e.Id, e.Id == envs.Default.Id))))
   .Produces<EnvironmentInfo[]>()
   .WithName("GetEnvironments");

// ?islands=a,b shows only those islands (and the hub); totals, third parties and traffic then count only what is on screen.
app.MapGet("/api/snapshot/latest", (EnvironmentSet envs, string? env, string? islands) =>
        envs.Find(env) is not { } rt ? EnvironmentNotFound(envs, env)
        : rt.Store.Latest is not { } s ? Results.StatusCode(StatusCodes.Status503ServiceUnavailable)
        : IslandViews.Parse(islands is null ? null : [islands]) is { Count: > 0 } filter ? Results.Ok(rt.Builder.Build(filter))
        : Results.Ok(s))
   .Produces<Snapshot>()
   .WithName("GetLatestSnapshot");

// What the inspector shows beyond the live numbers: links, and the settings in force with the layer each came from.
app.MapGet("/api/systems/{id}", (string id, EnvironmentSet envs, string? env) =>
        envs.Find(env) is not { } rt ? EnvironmentNotFound(envs, env)
        : SystemDetails.Of(rt.Registry.Current, id) is { } detail ? Results.Ok(detail with { Scope = ScopeInfos.Of(rt.Registry.Current, rt.Scope, id) })
        : Results.NotFound(new { error = $"No system '{id}'." }))
   .Produces<SystemDetail>()
   .WithName("GetSystem");

// The hosts the town's calls go to that no rule explains, grouped by host, for the Unknown hosts panel. Empty when link discovery is off.
app.MapGet("/api/unknown-hosts", (EnvironmentSet envs, string? env) =>
        envs.Find(env) is not { } rt ? EnvironmentNotFound(envs, env)
        : Results.Ok(rt.Discovered is { } found ? found.UnknownHosts(rt.Registry.Current.ActiveEnvironment?.Links?.MinDays ?? LinkDiscovery.DefaultMinDays) : []))
   .Produces<IReadOnlyList<UnknownHostSnapshot>>()
   .WithName("GetUnknownHosts");

// The hosts added from the Unknown hosts panel (kept in _discovered/third-parties.yaml of the town), and adding and removing them. A change saves the file and
// loads the town again at once, so the building (or the missing host) shows without a restart.
static ObservabilityCity.Core.Apis.ApiCatalogue DemoApis(IRegistryProvider view)
{
    var source = new FakeApiCatalogueSource(view);
    return new ObservabilityCity.Core.Apis.ApiCatalogue(view, new ScopeStore(), _ => source, TimeProvider.System,
        new ObservabilityCity.Core.Apis.ApiCatalogueOverrides(FakeApiCatalogueSource.Config, FakeApiCatalogueSource.Gateways, FakeApiCatalogueSource.HostSystem(view)));
}

static async Task<IResult> ReadApis<T>(EnvironmentSet envs, string? env, CancellationToken ct, Func<EnvironmentRuntime, CancellationToken, Task<T?>> read) where T : class
{
    if (envs.Find(env) is not { } rt) return EnvironmentNotFound(envs, env);
    // a slow gateway must not hold the request and its connection for the HTTP client's 100 seconds
    using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
    limit.CancelAfter(Program.LogsTimeout);
    try { return await read(rt, limit.Token) is { } found ? Results.Ok(found) : Results.NotFound(new { error = "No such API." }); }
    catch (OperationCanceledException) when (!ct.IsCancellationRequested)
    {
        return Results.Json(new { error = $"Reading the APIs took longer than {Program.LogsTimeout.TotalSeconds:0} seconds and was stopped." }, statusCode: StatusCodes.Status502BadGateway);
    }
    catch (Exception e) when (e is not OperationCanceledException)
    {
        return Results.Json(new { error = e.Message.ReplaceLineEndings(" ") }, statusCode: StatusCodes.Status502BadGateway);
    }
}

static IReadOnlyList<AddedHostSnapshot> AddedList(string folder) => AddedHosts.Read(folder).Select(a => new AddedHostSnapshot(a.Id, a.Name, a.Host, a.Kind, a.CalledBy)).ToList();

app.MapGet("/api/added-hosts", (EnvironmentSet envs, TownSet towns) =>
        !envs.Exists || towns.Find(envs.TownId) is not { } town ? Results.NotFound(new { error = "No such town." }) : Results.Ok(AddedList(town.Folder)))
   .Produces<IReadOnlyList<AddedHostSnapshot>>()
   .WithName("GetAddedHosts");

app.MapPost("/api/added-hosts", (AddHostRequest request, EnvironmentSet envs, TownSet towns, string? env) =>
    {
        if (envs.Find(env) is not { } rt || towns.Find(envs.TownId) is not { } town) return EnvironmentNotFound(envs, env);
        var host = (request.Host ?? "").Trim();
        if (!AddedHosts.IsHostName(host)) return Results.BadRequest(new { error = $"'{host}' is not a plain host name." });
        if (!AddedHosts.Kinds.Contains(request.Kind)) return Results.BadRequest(new { error = $"Kind must be {string.Join(", ", AddedHosts.Kinds)}." });
        var callers = new List<string>();
        if (request.Kind != AddedHosts.IgnoreKind)
        {
            var registry = rt.Registry.Current;
            var townSystems = registry.AllNodes.Select(n => n.Id).ToHashSet(StringComparer.Ordinal);
            var seen = rt.Discovered?.UnknownHosts(0).FirstOrDefault(h => string.Equals(h.Host, host, StringComparison.OrdinalIgnoreCase));
            callers = (seen?.Callers ?? []).Where(townSystems.Contains).ToList();
            if (callers.Count == 0) return Results.BadRequest(new { error = $"No system of the town was seen calling {host}, so there is nobody for it to be a third party of." });
            var id = AddedHosts.VendorId(host);
            if (registry.Vendors.Any(v => v.Node.Id == id) && !AddedHosts.Read(town.Folder).Any(a => a.Id == id))
                return Results.Conflict(new { error = $"third-parties.yaml already has '{id}'." });
        }
        AddedHosts.Add(town.Folder, new AddHost(host, request.Kind, callers));
        town.Registry.ReloadFrom(town.Folder);
        foreach (var e in town.Environments.All) if (e.Discovered is { } found) LinkDiscoveryRunner.Reclassify(found, e.Registry.Current);
        return Results.Ok(AddedList(town.Folder));
    })
   .Produces<IReadOnlyList<AddedHostSnapshot>>()
   .WithName("AddHost");

// Hides one cloud health report (open or resolved) until the server restarts. The id is the one the snapshot gives; ids hold slashes, so it travels in the body.
app.MapPost("/api/health-events/dismiss", (DismissHealthEventRequest request, EnvironmentSet envs, string? env) =>
    {
        if (envs.Find(env) is not { } rt) return EnvironmentNotFound(envs, env);
        var found = rt.Builder.HealthSources.Any(h => h.Dismiss(request.Id ?? ""));
        return found ? Results.Ok(new { dismissed = request.Id }) : Results.NotFound(new { error = "No such health report is listed." });
    })
   .WithName("DismissHealthEvent");

// A rule for the paths of a gateway host that no rule explains: the system they belong to. The rule matches the first parts of the path (as many as the
// panel asks, two unless it says) and marks the calls as going through the gateway unless the panel says they do not.
app.MapPost("/api/added-rules", (AddRuleRequest request, EnvironmentSet envs, TownSet towns, string? env) =>
    {
        if (envs.Find(env) is not { } rt || towns.Find(envs.TownId) is not { } town) return EnvironmentNotFound(envs, env);
        var seen = rt.Discovered?.UnknownHosts(0).FirstOrDefault(h => h.Gateway && string.Equals(h.Host, request.Host, StringComparison.OrdinalIgnoreCase));
        if (seen is null || !(seen.Paths ?? []).Any(p => p.Path == request.Path))
            return Results.BadRequest(new { error = $"{request.Path} on {request.Host} is not one of the paths no rule explains." });
        if (!rt.Registry.Current.AllNodes.Any(n => n.Id == request.Target)) return Results.BadRequest(new { error = $"'{request.Target}' is not a system of the town." });
        var depth = request.Depth ?? AddedHosts.DefaultDepth;
        if (depth is < AddedHosts.MinDepth or > AddedHosts.MaxDepth)
            return Results.BadRequest(new { error = $"A rule keeps {AddedHosts.MinDepth} to {AddedHosts.MaxDepth} parts of the path, not {depth}." });
        AddedHosts.AddRule(town.Folder, new AddRule(seen.Host, request.Path, request.Target, depth, request.Gateway ?? true));
        town.Registry.ReloadFrom(town.Folder);
        foreach (var e in town.Environments.All) if (e.Discovered is { } found) LinkDiscoveryRunner.Reclassify(found, e.Registry.Current);
        return Results.Ok(AddedList(town.Folder));
    })
   .Produces<IReadOnlyList<AddedHostSnapshot>>()
   .WithName("AddRule");

app.MapDelete("/api/added-hosts", (string id, EnvironmentSet envs, TownSet towns) =>
    {
        if (!envs.Exists || towns.Find(envs.TownId) is not { } town) return Results.NotFound(new { error = "No such town." });
        if (!AddedHosts.Remove(town.Folder, id)) return Results.NotFound(new { error = $"'{id}' is not in the discovered third parties." });
        town.Registry.ReloadFrom(town.Folder);
        return Results.Ok(AddedList(town.Folder));
    })
   .Produces<IReadOnlyList<AddedHostSnapshot>>()
   .WithName("RemoveAddedHost");

// What the Logs tab of one system shows: 5xx requests, slow requests, warnings and errors, exceptions. Read on demand when the tab opens, never polled,
// never part of health. With `at` (a past time) it shows the window that ended then, for a page that looks at the past. A source that cannot be reached is a 502 with the reason.
app.MapGet("/api/systems/{id}/logs", async (string id, EnvironmentSet envs, string? env, DateTimeOffset? at, CancellationToken ct) =>
    {
        if (envs.Find(env) is not { } rt) return EnvironmentNotFound(envs, env);
        var registry = rt.Registry.Current;
        var node = registry.AllNodes.FirstOrDefault(n => n.Id == id) ?? registry.Vendors.FirstOrDefault(v => v.Node.Id == id)?.Node;
        if (node is null) return Results.NotFound(new { error = $"No system '{id}'." });
        // a slow workspace must not hold the request and its connection for the HTTP client's 100 seconds
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(LogsTimeout);
        try { return Results.Ok(at is { } past && past < DateTimeOffset.UtcNow ? await rt.Logs.AtAsync(node, past, limit.Token) : await rt.Logs.RecentAsync(node, limit.Token)); }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return Results.Json(new { error = $"The logs query took longer than {LogsTimeout.TotalSeconds:0} seconds and was stopped." }, statusCode: StatusCodes.Status502BadGateway);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            return Results.Json(new { error = e.Message.ReplaceLineEndings(" ") }, statusCode: StatusCodes.Status502BadGateway);
        }
    })
   .Produces<SystemLogs>()
   .WithName("GetSystemLogs");

// The API explorer: the APIs of the town's gateways (read on demand from the environment's `apis` source and kept for a while), each matched to the system its backend address belongs to.
// A source that cannot be reached is a 502 with the reason; an environment with no `apis` block answers "not configured" (Configured false).
app.MapGet("/api/apis", (EnvironmentSet envs, string? env, CancellationToken ct) => ReadApis(envs, env, ct, async (rt, token) => await rt.Apis.ListAsync(token)))
   .Produces<ApiCatalogueList>()
   .WithName("GetApis");

app.MapGet("/api/api-detail", (EnvironmentSet envs, string id, string? env, CancellationToken ct) => ReadApis(envs, env, ct, (rt, token) => rt.Apis.DetailAsync(id, token)))
   .Produces<ApiDetail>()
   .WithName("GetApiDetail");

app.MapGet("/api/api-operation-policy", (EnvironmentSet envs, string id, string operation, string? env, CancellationToken ct) => ReadApis(envs, env, ct, (rt, token) => rt.Apis.OperationPolicyAsync(id, operation, token)))
   .Produces<ApiPolicyInfo>()
   .WithName("GetApiOperationPolicy");

// Demo steering for the fake generator: the Break things panel and the story bar are built on this.
// With several towns, only a demo town answers: asking a live town for a fake call is a plain 404.
if (townRuntimes.Any(t => t.Environments.Default.Fake is not null))
{
var fx = app.MapGroup("/api/fake").ExcludeFromDescription();
fx.AddEndpointFilter(async (ctx, next) =>
{
    var envs = ctx.Arguments.OfType<EnvironmentSet>().FirstOrDefault();
    var env = ctx.HttpContext.Request.Query["env"].ToString();
    return envs is { Exists: true } && envs.Find(env) is { Fake: null }
        ? Results.NotFound(new { error = "This town runs on live readings: there is nothing to steer." })
        : await next(ctx);
});
fx.MapGet("/", (EnvironmentSet envs, string? env) =>
    envs.Find(env) is { } rt
        ? Results.Ok(new { calm = rt.Fake!.Calm, dayLengthSeconds = rt.Fake!.DayLengthSeconds, effects = rt.Fake!.Effects, story = rt.Fake!.Story.State() })
        : EnvironmentNotFound(envs, env));
fx.MapPost("/effects", (EffectRequest r, EnvironmentSet envs, string? env) =>
{
    if (envs.Find(env) is not { } rt) return EnvironmentNotFound(envs, env);
    if (r.Target is null) return Results.BadRequest("target is required");
    try { return Results.Ok(rt.Fake!.Add(r.Target, r.Kind, r.Intensity)); }
    catch (ArgumentException e) { return Results.BadRequest(e.Message); }
});
fx.MapPut("/effects/{id}", (string id, IntensityRequest r, EnvironmentSet envs, string? env) =>
    envs.Find(env) is not { } rt ? EnvironmentNotFound(envs, env) : rt.Fake!.SetIntensity(id, r.Intensity) ? Results.NoContent() : Results.NotFound());
fx.MapDelete("/effects/{id}", (string id, EnvironmentSet envs, string? env) =>
    envs.Find(env) is not { } rt ? EnvironmentNotFound(envs, env) : rt.Fake!.Remove(id) ? Results.NoContent() : Results.NotFound());
fx.MapDelete("/effects", (EnvironmentSet envs, string? env) =>
{
    if (envs.Find(env) is not { } rt) return EnvironmentNotFound(envs, env);
    rt.Fake!.Clear();
    return Results.NoContent();
});
fx.MapPost("/reset", (EnvironmentSet envs, string? env) =>
{
    if (envs.Find(env) is not { } rt) return EnvironmentNotFound(envs, env);
    rt.Fake!.Reset();
    return Results.NoContent();
});
fx.MapPost("/calm", (CalmRequest r, EnvironmentSet envs, string? env) =>
{
    if (envs.Find(env) is not { } rt) return EnvironmentNotFound(envs, env);
    rt.Fake!.Calm = r.On;
    return Results.Ok(new { calm = rt.Fake!.Calm });
});

fx.MapPost("/day", (DayRequest r, EnvironmentSet envs, string? env) =>
{
    if (envs.Find(env) is not { } rt) return EnvironmentNotFound(envs, env);
    if (!(r.Seconds >= 5)) return Results.BadRequest("a day takes at least 5 seconds");
    rt.Fake!.DayLengthSeconds = r.Seconds;
    return Results.Ok(new { dayLengthSeconds = rt.Fake!.DayLengthSeconds });
});

// Stories: timelines of the same effects. One plays at a time; its effects go away when it stops or the panel is reset.
fx.MapGet("/stories", (EnvironmentSet envs, string? env) =>
    envs.Find(env) is not { } rt ? EnvironmentNotFound(envs, env)
    : Results.Ok(rt.Fake!.Story.Library.Select(s => new StorySummary(
        s.Id, s.Name, s.Description, s.Duration,
        s.Steps.Select((st, i) => new StoryStepSummary(i, st.At, st.Caption, st.Camera)).ToList()))));
fx.MapGet("/story", (EnvironmentSet envs, string? env) =>
    envs.Find(env) is { } rt ? Results.Ok(rt.Fake!.Story.State()) : EnvironmentNotFound(envs, env));
fx.MapPost("/story/play", (PlayRequest r, EnvironmentSet envs, string? env) =>
    envs.Find(env) is not { } rt ? EnvironmentNotFound(envs, env)
    : r.Id is not null && rt.Fake!.Story.Play(r.Id, r.Speed) ? Results.Ok(rt.Fake!.Story.State())
    : Results.NotFound(new { error = $"No story '{r.Id}'.", stories = envs.Default.Fake!.Story.Library.Select(s => s.Id) }));
fx.MapPost("/story/pause", (EnvironmentSet envs, string? env) => StoryAction(envs, env, p => p.Pause()));
fx.MapPost("/story/resume", (EnvironmentSet envs, string? env) => StoryAction(envs, env, p => p.Resume()));
fx.MapPost("/story/stop", (EnvironmentSet envs, string? env) => StoryAction(envs, env, p => p.Stop()));
fx.MapPost("/story/seek", (SeekRequest r, EnvironmentSet envs, string? env) => StoryAction(envs, env, p => p.Seek(r.Seconds)));
fx.MapPost("/story/speed", (SpeedRequest r, EnvironmentSet envs, string? env) => StoryAction(envs, env, p => p.SetSpeed(r.Speed)));

static IResult StoryAction(EnvironmentSet envs, string? env, Action<StoryPlayer> act)
{
    if (envs.Find(env) is not { } rt) return EnvironmentNotFound(envs, env);
    act(rt.Fake!.Story);
    return Results.Ok(rt.Fake!.Story.State());
}
}

static IResult EnvironmentNotFound(EnvironmentSet envs, string? env) =>
    envs.Exists
        ? Results.NotFound(new { error = $"No environment '{env}'.", environments = envs.All.Select(e => e.Id) })
        : Results.NotFound(new { error = $"No town '{envs.TownId}'.", towns = Array.Empty<string>() });

// The time bar's reads: what is recorded, one frame, and a few frames in a row for playback. Frames are served as the stored snapshot, not parsed again.
HistoryEndpoints.Map(app, historyOptions);

app.MapHub<TownHub>("/hubs/town");

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}

app.Run();

record EffectRequest(string? Target, FakeEffectKind Kind, double Intensity);
record CalmRequest(bool On);
record IntensityRequest(double Intensity);
record DayRequest(double Seconds);
record PlayRequest(string? Id, double? Speed);
record SeekRequest(double Seconds);
record SpeedRequest(double Speed);
record StorySummary(string Id, string Name, string? Description, double Duration, IReadOnlyList<StoryStepSummary> Steps);
record StoryStepSummary(int Index, double At, string? Caption, string? Camera);

// Lets tests use WebApplicationFactory<Program>.
public partial class Program
{
    /// <summary>How long the on-demand logs query of one system may run.</summary>
    internal static readonly TimeSpan LogsTimeout = TimeSpan.FromSeconds(30);
}
