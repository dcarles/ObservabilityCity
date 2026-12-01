using System.Text.Json;
using ObservabilityCity.Contracts;

namespace ObservabilityCity.Core.History;

/// <summary>
/// The last week of one pillar, read from the saved history: an hourly look at the frame that was current then, counting how many of the pillar's systems were not healthy, down, or had
/// dead letters, and which systems were in trouble most. The week before is read the same way, for "better or worse than last week". Reading a frame is reading its JSON, so no frame is built again
/// and nothing is guessed: a gap in the history is a gap here.
/// </summary>
public static class PillarWeek
{
    public static readonly TimeSpan Span = TimeSpan.FromDays(7);
    public static readonly TimeSpan Step = TimeSpan.FromHours(1);
    private const int MaxHotspots = 5;

    public static PillarWeekSnapshot Build(HistoryReader reader, string groupId, DateTimeOffset now, TimeSpan? span = null, TimeSpan? step = null)
    {
        var gap = step ?? Step;
        var length = span ?? Span;
        var from = now - length;
        var samples = new List<WeekSampleSnapshot>();
        var nodes = new Dictionary<string, Tally>(StringComparer.Ordinal);
        var previous = new Dictionary<string, int>(StringComparer.Ordinal);
        int previousSamples = 0, previousHealthy = 0;
        var seen = new HashSet<DateTimeOffset>();
        for (var at = from - length; at <= now; at += gap)
        {
            if (reader.FrameAtOrBefore(at) is not { } frame || frame.At < at - gap || !seen.Add(frame.At)) continue;
            if (Look(frame.Json, groupId) is not { } look) continue;
            if (at < from)
            {
                previousSamples++;
                if (!look.Any(n => n.Unhealthy)) previousHealthy++;
                foreach (var n in look.Where(n => n.Unhealthy)) previous[n.Id] = previous.GetValueOrDefault(n.Id) + 1;
                continue;
            }
            samples.Add(new WeekSampleSnapshot(frame.At, look.Count(n => n.Unhealthy), look.Count(n => n.Down), look.Count(n => n.Dead), look.Where(n => n.Unhealthy).Select(n => n.Name).ToList()));
            foreach (var n in look)
            {
                if (!nodes.TryGetValue(n.Id, out var t)) nodes[n.Id] = t = new Tally(n.Name);
                t.Add(n);
            }
        }
        var hot = nodes.Select(kv => (Id: kv.Key, T: kv.Value)).Where(x => x.T.Unhealthy + x.T.Dead > 0)
            .OrderByDescending(x => x.T.Unhealthy).ThenByDescending(x => x.T.Down).ThenByDescending(x => x.T.Dead).ThenBy(x => x.T.Name, StringComparer.Ordinal).ThenBy(x => x.Id, StringComparer.Ordinal)
            .Take(MaxHotspots)
            .Select(x => new WeekHotspotSnapshot(x.Id, x.T.Name, x.T.Looks, x.T.Unhealthy, x.T.Down, x.T.Dead, x.T.Episodes, x.T.Reason, Math.Round(x.T.Rps / Math.Max(1, x.T.Looks), 1), previousSamples > 0 ? previous.GetValueOrDefault(x.Id) : null)).ToList();
        return new PillarWeekSnapshot(samples.Count > 0, groupId, samples.Count > 0 ? samples[0].At : null, samples.Count > 0 ? samples[^1].At : null, (int)gap.TotalMinutes, samples, hot, previousSamples, previousHealthy);
    }

    private sealed record NodeLook(string Id, string Name, bool Unhealthy, bool Down, bool Dead, string? Reason, double Rps);

    private sealed class Tally(string name)
    {
        public string Name { get; } = name;
        public int Looks, Unhealthy, Down, Dead, Episodes;
        public double Rps;
        public string? Reason;
        private bool _was;

        public void Add(NodeLook n)
        {
            Looks++;
            Rps += n.Rps;
            if (n.Unhealthy) { Unhealthy++; if (!_was) Episodes++; if (n.Reason is not null) Reason = n.Reason; }
            if (n.Down) Down++;
            if (n.Dead) Dead++;
            _was = n.Unhealthy;
        }
    }

    /// <summary>The systems of one pillar in a frame, or null when the frame has no such pillar.</summary>
    private static List<NodeLook>? Look(string json, string groupId)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (!doc.RootElement.TryGetProperty("groups", out var groups) || groups.ValueKind != JsonValueKind.Array) return null;
            foreach (var g in groups.EnumerateArray())
            {
                if (!string.Equals(Text(g, "id"), groupId, StringComparison.OrdinalIgnoreCase)) continue;
                var list = new List<NodeLook>();
                if (g.TryGetProperty("nodes", out var nodes) && nodes.ValueKind == JsonValueKind.Array)
                    foreach (var n in nodes.EnumerateArray())
                    {
                        var state = Text(n, "state");
                        var dead = n.TryGetProperty("deadLetters", out var d) && d.ValueKind == JsonValueKind.Number && d.GetDouble() > 0;
                        var rps = n.TryGetProperty("requestsPerSecond", out var r) && r.ValueKind == JsonValueKind.Number ? r.GetDouble() : 0;
                        list.Add(new NodeLook(Text(n, "id") ?? "", Text(n, "name") ?? Text(n, "id") ?? "", state is "Degraded" or "Down", state == "Down", dead, Text(n, "reason"), rps));
                    }
                return list;
            }
            return null;
        }
        catch (JsonException) { return null; }
    }

    private static string? Text(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
}
