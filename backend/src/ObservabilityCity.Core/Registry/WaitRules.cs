using System.Globalization;
using ObservabilityCity.Core.Sources;

namespace ObservabilityCity.Core.Registry;

/// <summary>The longest a new message may wait before a worker picks it up: the wait that turns the worker amber and the line past it, in seconds.</summary>
public sealed record WaitLine(double Amber, double Red);

/// <summary>A limit that holds for a time of day, every day: from <see cref="From"/> to <see cref="To"/> on the clock of <see cref="Zone"/> (a window may cross midnight).</summary>
public sealed record WaitWindow(TimeSpan From, TimeSpan To, TimeZoneInfo Zone, WaitLine Line)
{
    public bool Holds(DateTimeOffset at)
    {
        var local = TimeZoneInfo.ConvertTime(at, Zone).TimeOfDay;
        return From <= To ? local >= From && local < To : local >= From || local < To;
    }
}

/// <summary>What one layer of the cascade (the system, its pillar's defaults, the app defaults) says about the wait: a limit, daily windows with their own limit, or both.</summary>
public sealed record WaitLayer(WaitLine? Line, IReadOnlyList<WaitWindow> Windows);

/// <summary>
/// The wait limits of a system, most specific layer first. <see cref="At"/> walks the layers and takes the first that has something for that moment: a window that holds, else the layer's own limit.
/// A system with no layer that says anything has no limit, and its backlog is judged by the count as before.
/// </summary>
public sealed record WaitRules(IReadOnlyList<WaitLayer> Layers)
{
    public WaitLine? At(DateTimeOffset at)
    {
        foreach (var layer in Layers)
        {
            if (layer.Windows.FirstOrDefault(w => w.Holds(at)) is { } window) return window.Line;
            if (layer.Line is { } line) return line;
        }
        return null;
    }

    /// <summary>Whether any layer sets a limit or a window.</summary>
    public bool Any => Layers.Any(l => l.Line is not null || l.Windows.Count > 0);

    /// <summary>
    /// Reads one layer. Each problem is added to <paramref name="errors"/>, written with <paramref name="where"/> (for example <c>defaults.yaml worker</c>). A layer with a problem still returns what could be read.
    /// </summary>
    internal static WaitLayer Parse(WaitLimitFile? limit, List<WaitWindowFile>? windows, string where, List<string> errors)
    {
        var line = limit is null ? null : ParseLine(limit.Amber, limit.Red, $"{where} maxWait", errors);
        var parsed = new List<WaitWindow>();
        for (var i = 0; i < (windows?.Count ?? 0); i++)
        {
            var w = windows![i];
            var at = $"{where} maxWaitWindows[{i}]";
            var times = ParseAt(w.At, at, errors);
            var wl = ParseLine(w.Amber, w.Red, at, errors);
            TimeZoneInfo zone = TimeZoneInfo.Utc;
            if (!string.IsNullOrWhiteSpace(w.Zone))
            {
                try { zone = TimeZoneInfo.FindSystemTimeZoneById(w.Zone.Trim()); }
                catch (Exception e) when (e is TimeZoneNotFoundException or InvalidTimeZoneException)
                { errors.Add($"{at}: zone '{w.Zone}' is not a time zone of this machine. Use a name like Europe/London or UTC"); times = null; }
            }
            if (times is { } t && wl is not null) parsed.Add(new WaitWindow(t.From, t.To, zone, wl));
        }
        return new WaitLayer(line, parsed);
    }

    private static WaitLine? ParseLine(string? amber, string? red, string at, List<string> errors)
    {
        if (!SourceQuery.TryParseWindow(amber ?? "", out var a)) { errors.Add($"{at}: amber '{amber}' is not a number and a unit like 10m, 1h or 8h"); return null; }
        if (!SourceQuery.TryParseWindow(red ?? "", out var r)) { errors.Add($"{at}: red '{red}' is not a number and a unit like 10m, 1h or 8h"); return null; }
        if (r < a) { errors.Add($"{at}: red ({red}) is shorter than amber ({amber})"); return null; }
        return new WaitLine(a.TotalSeconds, r.TotalSeconds);
    }

    private static (TimeSpan From, TimeSpan To)? ParseAt(string? text, string at, List<string> errors)
    {
        var parts = (text ?? "").Split('-', StringSplitOptions.TrimEntries);
        if (parts.Length == 2 && TimeSpan.TryParseExact(parts[0], "h\\:mm", CultureInfo.InvariantCulture, out var from) && TimeSpan.TryParseExact(parts[1], "h\\:mm", CultureInfo.InvariantCulture, out var to)
            && from < TimeSpan.FromHours(24) && to < TimeSpan.FromHours(24) && from != to)
            return (from, to);
        errors.Add($"{at}: at '{text}' is not a daily time range like 01:00-05:00 (24-hour clock, two different times; a range may cross midnight, like 22:00-02:00)");
        return null;
    }
}

/// <summary>The wait limit as a file writes it: durations like 10m, 1h or 8h.</summary>
internal sealed class WaitLimitFile
{
    public string? Amber { get; set; }
    public string? Red { get; set; }
}

/// <summary>A daily window with its own limit: the time range (at), the time zone it is read in (zone, default UTC) and the limit.</summary>
internal sealed class WaitWindowFile
{
    public string? At { get; set; }
    public string? Zone { get; set; }
    public string? Amber { get; set; }
    public string? Red { get; set; }
}
