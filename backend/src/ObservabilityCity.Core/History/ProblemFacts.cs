using System.Text.Json;
using System.Text.Json.Nodes;
using ObservabilityCity.Contracts;

namespace ObservabilityCity.Core.History;

/// <summary>
/// One problem of one system in one frame, as the day index keeps it: which system, what kind of problem (the browser's <c>ProblemKind</c>), how much attention it deserves (1 urgent attention, 2 check if any impact,
/// 3 keep an eye), the one figure that tells it (an error share, a throttled share, a count of dead letters, a wait in seconds...) and who it is about (the worst tenant or container, the queue, the job).
/// </summary>
public sealed record ProblemFact(string Group, string Id, string Kind, int Level, double? Value, string? Who, double Rps);

/// <summary>
/// Reads the problems of a frame. It is the same list the browser's <c>problemsOfNode</c> finds (one problem for each system, plus its dead letters), kept short on purpose: only a number and a name for each, since the
/// words are the browser's. Both sides are proved by the cases in <c>shared-test-data/problem-facts</c>. A system that is fine by its own numbers has no entry.
/// </summary>
public static class ProblemFacts
{
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);
    private static readonly string[] Signals = ["requests", "errors", "latency", "instances", "cpu", "memory", "utilisation", "throttled", "backlog", "deadLetters"];

    /// <summary>How much attention a kind of problem deserves, from whether it is past its red line.</summary>
    public static int LevelOf(string kind, bool red) => kind switch
    {
        "down" => 1,
        "errors" or "throttled" => red ? 1 : 2,
        "slow" => red ? 1 : 2,
        "capacity" or "cpu" or "memory" or "wait" or "oldest" or "count" => red ? 2 : 3,
        "nodata" or "other" => 3,
        _ => 2, // instances, slow, jobs, missing apps and dead letters: worth asking about
    };

    /// <summary>The problems of every system in a frame's JSON, pillar by pillar.</summary>
    public static List<ProblemFact> Of(JsonNode snapshot)
    {
        var found = new List<ProblemFact>();
        if (snapshot["groups"] is not JsonArray groups) return found;
        foreach (var g in groups)
        {
            var groupId = g?["id"]?.GetValue<string>();
            if (groupId is null || g?["nodes"] is not JsonArray nodes) continue;
            foreach (var n in nodes)
            {
                if (n is null || !Candidate(n)) continue;
                NodeSnapshot? node;
                try { node = n.Deserialize<NodeSnapshot>(Web); }
                catch (JsonException) { continue; }
                if (node is not null) found.AddRange(Of(node, groupId));
            }
        }
        return found;
    }

    // Only a system that is not healthy, has dead letters or has a job that is not ok can have a problem: the others are not worth reading in full.
    private static bool Candidate(JsonNode n)
    {
        if (n["state"]?.ToString() is not "Healthy") return true;
        if (n["app"]?.ToString() == "Missing") return true;
        if ((n["deadLetters"]?.GetValueKind() == JsonValueKind.Number ? n["deadLetters"]!.GetValue<double>() : 0) > 0) return true;
        return n["jobs"] is JsonArray jobs && jobs.Any(j => j?["status"]?.ToString() is not "Ok");
    }

    private static bool Absent(NodeSnapshot n, string signal) => n.Absent?.Contains(signal) == true;
    private static bool Unmonitored(NodeSnapshot n) => Signals.All(s => Absent(n, s)) && !(n.Kind == NodeKind.Function && !Absent(n, "jobs"));
    private static double Use(NodeSnapshot n) => Math.Max(Math.Max(Absent(n, "cpu") ? 0 : n.Cpu ?? 0, Absent(n, "memory") ? 0 : n.Memory ?? 0), Absent(n, "utilisation") ? 0 : n.Utilisation ?? 0);

    /// <summary>The problems of one system.</summary>
    public static List<ProblemFact> Of(NodeSnapshot n, string groupId)
    {
        var found = new List<ProblemFact>();
        if (Unmonitored(n)) return found;
        ProblemFact Make(string kind, bool red, double? value, string? who) => new(groupId, n.Id, kind, LevelOf(kind, red), value, who, n.RequestsPerSecond);

        if (n.App == AppState.Missing) found.Add(Make("missing", true, null, null));
        else if (n.State == HealthState.Stale) found.Add(Make("nodata", false, null, null));
        else if (n.State == HealthState.Down) found.Add(Make("down", true, null, null));
        else
        {
            var first = Conditions(n).OrderByDescending(c => c.Red).ThenByDescending(c => c.Overshoot).FirstOrDefault();
            if (first is not null) found.Add(Make(first.Kind, first.Red, first.Value, first.Who));
            else if (n.State == HealthState.Degraded) found.Add(Make("other", false, null, null));
        }
        if (n.State != HealthState.Stale && !Absent(n, "deadLetters") && (n.DeadLetters ?? 0) > 0)
        {
            var queue = n.Queues?.Where(q => (q.DeadLetters ?? 0) > 0).OrderByDescending(q => q.DeadLetters).FirstOrDefault();
            found.Add(Make("deadLetters", false, n.DeadLetters, queue?.Name));
        }
        return found;
    }

    private sealed record Condition(string Kind, bool Red, double Overshoot, double? Value, string? Who);

    // the first condition that holds for a system that is not down, with the same lines the browser reads (see problems.ts)
    private static List<Condition> Conditions(NodeSnapshot n)
    {
        var c = new List<Condition>();
        if (!Absent(n, "instances") && n.InstancesTotal > 0 && n.InstancesHealthy < n.InstancesTotal && n.InstancesHealthy > 0)
            c.Add(new("instances", false, (double)(n.InstancesTotal - n.InstancesHealthy) / n.InstancesTotal * 2, n.InstancesTotal - n.InstancesHealthy, null));
        if (!Absent(n, "errors") && n.ErrorRate >= n.ErrorAmber)
            c.Add(new("errors", n.ErrorRate >= n.ErrorRed, n.ErrorAmber > 0 ? n.ErrorRate / n.ErrorAmber : 1, n.ErrorRate, null));
        if (!Absent(n, "throttled") && (n.Throttled ?? 0) >= n.ThrottleAmber && (n.Throttled ?? 0) > 0)
        {
            var hot = n.Tenants?.Where(u => (u.Throttled ?? 0) >= n.ThrottleAmber && (u.Throttled ?? 0) > 0).OrderByDescending(u => u.Throttled).FirstOrDefault();
            var part = (hot?.Parts ?? n.Parts)?.Where(p => (p.Throttled ?? 0) > 0).OrderByDescending(p => p.Throttled).FirstOrDefault();
            var value = hot?.Throttled ?? n.Throttled!.Value;
            c.Add(new("throttled", n.Throttled!.Value >= n.ThrottleRed, n.ThrottleAmber > 0 ? n.Throttled.Value / n.ThrottleAmber : 1, value,
                hot is null ? part?.Name : part is null ? hot.Name : $"{hot.Name} · {part.Name}"));
        }
        var use = Use(n);
        if (use >= n.ResourceAmber)
        {
            var cpu = Absent(n, "cpu") ? 0 : n.Cpu ?? 0;
            var mem = Absent(n, "memory") ? 0 : n.Memory ?? 0;
            var cap = Absent(n, "utilisation") ? 0 : n.Utilisation ?? 0;
            var which = cap >= cpu && cap >= mem ? "capacity" : cpu >= mem ? "cpu" : "memory";
            c.Add(new(which, use >= n.ResourceRed, n.ResourceAmber > 0 ? use / n.ResourceAmber : 1, use, null));
        }
        var byWait = n.WaitAmberSeconds is not null && (n.Queues?.Any(q => q.Backlog is not null && q.OutPerSecond is not null) ?? false) && !Absent(n, "backlog");
        if (byWait)
        {
            var over = n.Queues!.Where(q => q.Stalled == true || (q.WaitSeconds is { } w && w >= n.WaitAmberSeconds)).ToList();
            if (over.Count > 0)
            {
                var stalled = over.FirstOrDefault(q => q.Stalled == true);
                var slowest = over.Where(q => q.Stalled != true).OrderByDescending(q => q.WaitSeconds ?? 0).FirstOrDefault();
                var red = stalled is not null || (slowest?.WaitSeconds ?? 0) >= (n.WaitRedSeconds ?? double.PositiveInfinity);
                c.Add(new("wait", red, stalled is not null ? 4 : n.WaitAmberSeconds > 0 ? (slowest?.WaitSeconds ?? 0) / n.WaitAmberSeconds!.Value : 1, slowest?.WaitSeconds, (stalled ?? slowest)?.Name));
            }
        }
        else if (!Absent(n, "backlog") && (n.OldestMessageSeconds ?? 0) >= n.BacklogAmber && (n.OldestMessageSeconds ?? 0) > 0)
            c.Add(new("oldest", n.OldestMessageSeconds >= n.BacklogRed, n.BacklogAmber > 0 ? n.OldestMessageSeconds!.Value / n.BacklogAmber : 1, n.OldestMessageSeconds, null));
        if (!byWait && !Absent(n, "backlog") && n.BacklogCountAmber is { } countAmber && (n.QueueDepth ?? 0) >= countAmber)
            c.Add(new("count", n.BacklogCountRed is { } countRed && n.QueueDepth >= countRed, n.QueueDepth!.Value / countAmber, n.QueueDepth, null));
        if (!Absent(n, "latency") && n.LatencyMs > n.SlaLatencyMs)
            c.Add(new("slow", n.UrgentLatencyMs is { } urgent && n.LatencyMs >= urgent, n.SlaLatencyMs > 0 ? n.LatencyMs / n.SlaLatencyMs : 1, n.LatencyMs, null));
        foreach (var j in n.Jobs ?? [])
            if (j.Status != JobStatus.Ok) c.Add(new("job", false, 2, null, j.Name));
        return c;
    }
}
