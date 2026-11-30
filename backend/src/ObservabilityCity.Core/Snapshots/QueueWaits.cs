using System.Globalization;
using ObservabilityCity.Core.Registry;
using ObservabilityCity.Core.Sources;

namespace ObservabilityCity.Core.Snapshots;

/// <summary>
/// How long a message arriving now waits in a queue before a consumer picks it up: the messages waiting divided by the messages a second the consumers take out. It is the same
/// for a queue that never empties and for one that drains, and a big batch on fast workers is a short wait, so the count alone never decides. Messages waiting and none taken out is a stall.
/// </summary>
internal static class QueueWaits
{
    /// <summary>The wait in seconds (null: not known, or stalled) and whether the queue is stalled. A queue with nothing waiting does not wait. A queue whose rate or backlog is not measured is not known.</summary>
    public static (double? Seconds, bool Stalled) Of(QueueReading q)
    {
        if (q.Backlog is not { } waiting || q.OutPerSecond is not { } rate) return (null, false);
        if (waiting <= 0) return (0, false);
        if (rate <= 0) return waiting < 1 ? (0, false) : (null, true);
        return (waiting / rate, false);
    }

    /// <summary>Whether the system can be judged by the wait: a limit holds at the time of the reading and at least one queue has both numbers. Otherwise the count is judged, as it always was.</summary>
    public static bool Judges(RuleInput i) => i.Node.MaxWait?.At(i.Reading.At) is not null && (i.Reading.Queues?.Any(q => q.Backlog is not null && q.OutPerSecond is not null) ?? false);

    /// <summary>The queues over the amber limit, the stalled ones first (the most waiting first), then the longest waits.</summary>
    public static IReadOnlyList<(QueueReading Queue, double? Seconds, bool Stalled)> Over(RuleInput i)
    {
        if (i.Node.MaxWait?.At(i.Reading.At) is not { } line) return [];
        return (i.Reading.Queues ?? []).Select(q => { var (seconds, stalled) = Of(q); return (Queue: q, Seconds: seconds, Stalled: stalled); })
            .Where(x => x.Stalled || x.Seconds >= line.Amber)
            .OrderByDescending(x => x.Stalled).ThenByDescending(x => x.Stalled ? x.Queue.Backlog ?? 0 : x.Seconds ?? 0).ToList();
    }

    /// <summary>The line for the reason: up to three queues with their wait, and how many more there are.</summary>
    public static string Words(RuleInput i)
    {
        var over = Over(i);
        var line = i.Node.MaxWait!.At(i.Reading.At)!;
        var shown = over.Take(3).Select(x => x.Stalled
            ? $"{x.Queue.Name}: {Count(x.Queue.Backlog!.Value)} waiting, none being processed"
            : $"{x.Queue.Name}: a new message waits about {Span(x.Seconds!.Value)} (limit {Span(line.Amber)})").ToList();
        if (over.Count > shown.Count) shown.Add($"{over.Count - shown.Count} more queues");
        return string.Join("; ", shown);
    }

    private static string Count(double n) => Math.Round(n).ToString("N0", CultureInfo.InvariantCulture);

    /// <summary>A span in the words a person says it: seconds, minutes, hours with a decimal, or days.</summary>
    public static string Span(double seconds)
    {
        if (seconds < 1) return $"{Math.Round(seconds * 1000).ToString(CultureInfo.InvariantCulture)} ms";
        if (seconds < 90) return $"{Math.Round(seconds).ToString(CultureInfo.InvariantCulture)} s";
        if (seconds < 90 * 60) return $"{Math.Round(seconds / 60).ToString(CultureInfo.InvariantCulture)} min";
        var hours = seconds / 3600;
        if (hours < 48) return $"{Trim(hours)} h";
        return $"{Trim(hours / 24)} days";
    }

    private static string Trim(double value) => value.ToString("0.#", CultureInfo.InvariantCulture);
}
