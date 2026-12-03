using System.Globalization;
using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging;

namespace ObservabilityCity.Core.History;

/// <summary>One frame of the day index: when it was taken, how many systems were not healthy (degraded and down, dead letters not counted) and how many of those were down.</summary>
public sealed record HistoryPoint(DateTimeOffset At, int Unhealthy, int Down);

/// <summary>One frame of the day index with its problems (see <see cref="ProblemFacts"/>); Problems is null for a frame whose index line was written before problems were kept, until the upgrade reaches its day.</summary>
public sealed record IndexedFrame(DateTimeOffset At, IReadOnlyList<ProblemFact>? Problems);

/// <summary>What the store holds: the oldest and newest frame, how many there are and what they take on disk.</summary>
public sealed record HistorySummary(DateTimeOffset? Oldest, DateTimeOffset? Newest, int Frames, long Bytes);

/// <summary>
/// Frames of one environment, kept as plain files. One gzip file for each hour (<c>2026-11-21/10.jsonl.gz</c> in the store's own folder, hours in UTC): its first line is a whole snapshot and each
/// later line only what changed since the one before (see <see cref="SnapshotPatch"/>). Every frame is its own gzip member appended to the file, so a crash loses at most the
/// frame being written. A small index for each day (<c>index/2026-11-21.jsonl</c>, in the same folder) lists every frame with its counts, so the time bar loads without opening an hour file; a
/// missing or damaged index is rebuilt from the hour files. Frames older than the limit are deleted whole, never the hour being written.
/// </summary>
public sealed class FileHistoryStore
{
    private const string IndexFolder = "index";

    private readonly string _root;
    private readonly TimeSpan _interval;
    private readonly ILogger? _log;
    private readonly object _gate = new();
    private DateTimeOffset _hour;
    private JsonNode? _previous;

    public FileHistoryStore(string root, TimeSpan interval, ILogger? log = null)
    {
        _root = root;
        _interval = interval;
        _log = log;
    }

    public string Root => _root;

    /// <summary>How far apart frames are saved.</summary>
    public TimeSpan Interval => _interval;

    private static string DayName(DateTimeOffset at) => at.UtcDateTime.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    private static DateTimeOffset HourOf(DateTimeOffset at) => new(at.Year, at.Month, at.Day, at.Hour, 0, 0, TimeSpan.Zero);
    private string HourFile(DateTimeOffset hour) => Path.Combine(_root, DayName(hour), hour.UtcDateTime.ToString("HH", CultureInfo.InvariantCulture) + ".jsonl.gz");
    /// <summary>The day folders sit beside the index folder, so a folder is a day's only when it is named like one.</summary>
    private static bool IsDayFolder(string folder) => DateTimeOffset.TryParseExact(Path.GetFileName(folder), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);
    private string IndexFile(string day) => Path.Combine(_root, IndexFolder, day + ".jsonl");

    /// <summary>Saves one frame. The first frame of an hour (or after a restart) is a whole snapshot, the others hold the changes. Returns true when this frame started a new hour.</summary>
    public bool Append(DateTimeOffset at, JsonNode snapshot, int unhealthy, int down)
    {
        at = at.ToUniversalTime();
        lock (_gate)
        {
            var hour = HourOf(at);
            var newHour = hour != _hour;
            var file = HourFile(hour);
            Directory.CreateDirectory(Path.GetDirectoryName(file)!);
            var line = new JsonObject { ["t"] = at.ToString("O", CultureInfo.InvariantCulture) };
            if (newHour || _previous is null) line["f"] = snapshot.DeepClone();
            else line["p"] = SnapshotPatch.Diff(_previous, snapshot);
            using (var stream = new FileStream(file, FileMode.Append, FileAccess.Write, FileShare.Read))
            using (var gzip = new GZipStream(stream, CompressionLevel.Optimal))
            {
                var bytes = Encoding.UTF8.GetBytes(line.ToJsonString() + "\n");
                gzip.Write(bytes, 0, bytes.Length);
            }
            _hour = hour;
            _previous = snapshot.DeepClone();
            AppendIndex(at, unhealthy, down, snapshot);
            return newHour;
        }
    }

    private void AppendIndex(DateTimeOffset at, int unhealthy, int down, JsonNode snapshot)
    {
        var file = IndexFile(DayName(at));
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.AppendAllText(file, IndexLine(at, unhealthy, down, snapshot));
    }

    /// <summary>
    /// One line of the day index: the frame's time and counts, and in <c>p</c> its problems, a short entry for each (<c>g</c> pillar, <c>i</c> system, <c>k</c> kind, <c>l</c> attention level 1 to 3, <c>v</c> the figure, <c>w</c> who, <c>q</c> requests a second).
    /// <c>p</c> is always there, empty when all is well, so a line without it is known to be an old one.
    /// </summary>
    private string IndexLine(DateTimeOffset at, int unhealthy, int down, JsonNode snapshot)
    {
        var problems = new JsonArray();
        try
        {
            foreach (var f in ProblemFacts.Of(snapshot))
            {
                var o = new JsonObject { ["g"] = f.Group, ["i"] = f.Id, ["k"] = f.Kind, ["l"] = f.Level };
                if (f.Value is { } v && double.IsFinite(v)) o["v"] = Math.Round(v, 4);
                if (f.Who is not null) o["w"] = f.Who;
                if (f.Rps > 0) o["q"] = Math.Round(f.Rps, 1);
                problems.Add(o);
            }
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or FormatException)
        {
            _log?.LogWarning(e, "Could not read the problems of the frame at {At}", at);
        }
        var line = new JsonObject { ["t"] = at.ToString("O", CultureInfo.InvariantCulture), ["u"] = unhealthy, ["x"] = down, ["p"] = problems };
        return line.ToJsonString() + "\n";
    }

    private static IEnumerable<JsonObject> Lines(string file)
    {
        using var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        using var gzip = new GZipStream(stream, CompressionMode.Decompress);
        using var reader = new StreamReader(gzip, Encoding.UTF8);
        while (reader.ReadLine() is { } text)
        {
            if (text.Length == 0) continue;
            var line = TryParse(text, out var broken);
            if (broken) yield break; // a frame cut off by a crash ends the file
            if (line is not null) yield return Renamed(line);
        }
    }

    // Hours saved before two fields were renamed (the latency and its SLA, once named for the 99th percentile) still hold the old names, in whole frames and in the paths of the changes.
    private static readonly Dictionary<string, string> OlderNames = new(StringComparer.Ordinal) { ["p99Ms"] = "latencyMs", ["slaP99Ms"] = "slaLatencyMs" };

    private static JsonObject Renamed(JsonObject line)
    {
        if (line["f"] is { } whole) Rename(whole);
        else if (line["p"] is JsonArray ops)
            foreach (var op in ops)
                if (op?["p"] is JsonArray path && path.Count > 0 && path[^1] is JsonValue last && last.TryGetValue<string>(out var key) && OlderNames.TryGetValue(key, out var now))
                    path[^1] = now;
        return line;
    }

    private static void Rename(JsonNode node)
    {
        if (node is JsonArray list) { foreach (var item in list) if (item is not null) Rename(item); }
        else if (node is JsonObject o)
        {
            foreach (var (older, now) in OlderNames)
                if (o.Remove(older, out var value) && !o.ContainsKey(now)) o[now] = value;
            foreach (var (_, child) in o.ToList()) if (child is not null) Rename(child);
        }
    }

    private static JsonObject? TryParse(string text, out bool broken)
    {
        try
        {
            broken = false;
            return JsonNode.Parse(text) as JsonObject;
        }
        catch (JsonException)
        {
            broken = true;
            return null;
        }
    }

    private static bool TimeOf(JsonObject line, out DateTimeOffset at)
    {
        at = default;
        return line["t"] is JsonValue v && v.TryGetValue<string>(out var text) && DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out at);
    }

    /// <summary>Every frame of one hour, in order: its time and its whole snapshot (rebuilt from the whole one and the changes).</summary>
    private IEnumerable<(DateTimeOffset At, JsonNode Snapshot)> Hour(DateTimeOffset hour)
    {
        var file = HourFile(hour);
        if (!File.Exists(file)) yield break;
        JsonNode? current = null;
        using (var lines = Lines(file).GetEnumerator())
        {
            while (true)
            {
                bool more;
                try { more = lines.MoveNext(); }
                catch (Exception e) when (e is InvalidDataException or IOException) { yield break; }
                if (!more) yield break;
                var line = lines.Current;
                if (!TimeOf(line, out var at)) continue;
                if (line["f"] is { } whole) current = whole.DeepClone();
                else if (line["p"] is JsonArray ops && current is not null) current = SnapshotPatch.Apply(current, ops);
                else continue;
                yield return (at, current);
            }
        }
    }

    /// <summary>The newest frame at or before this time, as the snapshot's JSON text, unless it is older than two frame gaps (then there was no data at that moment).</summary>
    public (DateTimeOffset At, string Json)? FrameAtOrBefore(DateTimeOffset at)
    {
        at = at.ToUniversalTime();
        for (var hour = HourOf(at); hour >= HourOf(at) - TimeSpan.FromHours(1); hour -= TimeSpan.FromHours(1))
        {
            (DateTimeOffset At, JsonNode Snapshot)? found = null;
            foreach (var frame in Hour(hour))
            {
                if (frame.At > at) break;
                found = frame;
            }
            if (found is { } f) return at - f.At <= _interval * 2 ? (f.At, f.Snapshot.ToJsonString()) : null;
        }
        return null;
    }

    /// <summary>Up to <paramref name="count"/> frames from this time on (the first frame at or after it), each with its snapshot as JSON text.</summary>
    public IReadOnlyList<(DateTimeOffset At, string Json)> FramesFrom(DateTimeOffset from, int count)
    {
        from = from.ToUniversalTime();
        var result = new List<(DateTimeOffset, string)>();
        var last = DateTimeOffset.UtcNow.AddHours(1);
        for (var hour = HourOf(from); hour <= last && result.Count < count; hour += TimeSpan.FromHours(1))
        {
            foreach (var frame in Hour(hour))
            {
                if (frame.At < from) continue;
                result.Add((frame.At, frame.Snapshot.ToJsonString()));
                if (result.Count >= count) break;
            }
        }
        return result;
    }

    private static DateTimeOffset? FileHour(string file)
    {
        var day = Path.GetFileName(Path.GetDirectoryName(file)!);
        var hour = Path.GetFileNameWithoutExtension(Path.GetFileNameWithoutExtension(file));
        return DateTimeOffset.TryParseExact($"{day} {hour}", "yyyy-MM-dd HH", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var at) ? at : null;
    }

    /// <summary>Every frame from this time on, from the day index (damaged lines are skipped). A missing index is rebuilt first.</summary>
    public IReadOnlyList<HistoryPoint> Points(DateTimeOffset since)
    {
        since = since.ToUniversalTime();
        EnsureIndex();
        var folder = Path.Combine(_root, IndexFolder);
        if (!Directory.Exists(folder)) return [];
        var points = new List<HistoryPoint>();
        foreach (var file in Directory.EnumerateFiles(folder, "*.jsonl").Order(StringComparer.Ordinal))
        {
            if (string.CompareOrdinal(Path.GetFileNameWithoutExtension(file), DayName(since)) < 0) continue;
            foreach (var text in ReadAllLinesShared(file))
            {
                try
                {
                    if (JsonNode.Parse(text) is JsonObject o && TimeOf(o, out var at) && at >= since)
                        points.Add(new HistoryPoint(at, o["u"]?.GetValue<int>() ?? 0, o["x"]?.GetValue<int>() ?? 0));
                }
                catch (Exception e) when (e is JsonException or InvalidOperationException or FormatException) { /* a damaged line is left out */ }
            }
        }
        return points.OrderBy(p => p.At).ToList();
    }

    private static IEnumerable<string> ReadAllLinesShared(string file)
    {
        using var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        using var reader = new StreamReader(stream, Encoding.UTF8);
        var lines = new List<string>();
        while (reader.ReadLine() is { } text) if (text.Length > 0) lines.Add(text);
        return lines;
    }

    public HistorySummary Summary(DateTimeOffset since)
    {
        var points = Points(since);
        var bytes = 0L;
        if (Directory.Exists(_root)) bytes += Directory.EnumerateFiles(_root, "*", SearchOption.AllDirectories).Sum(f => new FileInfo(f).Length);
        return new HistorySummary(points.Count == 0 ? null : points[0].At, points.Count == 0 ? null : points[^1].At, points.Count, bytes);
    }

    /// <summary>Makes an index for every day that has hour files and none (or a damaged one that has fewer frames than its hours), by reading the hour files.</summary>
    public void EnsureIndex()
    {
        var recorded = _root;
        if (!Directory.Exists(recorded)) return;
        lock (_gate)
        {
            foreach (var dayFolder in Directory.EnumerateDirectories(recorded).Where(IsDayFolder))
            {
                var day = Path.GetFileName(dayFolder);
                var index = IndexFile(day);
                if (File.Exists(index) && IndexIsComplete(index, dayFolder)) continue;
                try { RebuildDay(dayFolder, index); }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException)
                {
                    _log?.LogWarning(e, "Could not rebuild the history index for {Day}", day);
                }
            }
        }
    }

    // An index is complete when it names a frame in the last hour file of its day (a cheap check; a gap in the middle of an index that is otherwise intact is not worth a scan).
    private bool IndexIsComplete(string index, string dayFolder)
    {
        var lastHour = Directory.EnumerateFiles(dayFolder, "*.jsonl.gz").Select(FileHour).Where(h => h is not null).Select(h => h!.Value).DefaultIfEmpty().Max();
        if (lastHour == default) return true;
        try
        {
            var lines = ReadAllLinesShared(index).ToList();
            if (lines.Count == 0) return false;
            var last = JsonNode.Parse(lines[^1]) as JsonObject;
            return last is not null && TimeOf(last, out var at) && at >= lastHour;
        }
        catch (Exception e) when (e is JsonException or IOException) { return false; }
    }

    private void RebuildDay(string dayFolder, string index)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(index)!);
        var text = new StringBuilder();
        foreach (var file in Directory.EnumerateFiles(dayFolder, "*.jsonl.gz").Order(StringComparer.Ordinal))
        {
            if (FileHour(file) is not { } hour) continue;
            foreach (var (at, snapshot) in Hour(hour))
            {
                var (unhealthy, down) = Counts(snapshot);
                text.Append(IndexLine(at, unhealthy, down, snapshot));
            }
        }
        File.WriteAllText(index, text.ToString());
    }

    /// <summary>
    /// Gives every day whose index lines were written before problems were kept (no <c>p</c>) its problems, by reading that day's hour files once, newest day first so the days the week needs come first. The day being written is
    /// done under the store's lock so no frame is lost; the older days are not touched by anything else. Returns how many days were done. Safe to run beside the recorder.
    /// </summary>
    public int UpgradeIndex(Action<int, int>? progress = null, CancellationToken ct = default)
    {
        if (!Directory.Exists(_root)) return 0;
        var days = Directory.EnumerateDirectories(_root).Where(IsDayFolder).OrderByDescending(d => d, StringComparer.Ordinal).ToList();
        var todo = days.Where(d => IndexNeedsUpgrade(IndexFile(Path.GetFileName(d)))).ToList();
        var done = 0;
        foreach (var dayFolder in todo)
        {
            ct.ThrowIfCancellationRequested();
            var day = Path.GetFileName(dayFolder);
            try
            {
                var started = DateTimeOffset.UtcNow;
                if (day == DayName(_hour)) { lock (_gate) RebuildDay(dayFolder, IndexFile(day)); }
                else RebuildDay(dayFolder, IndexFile(day));
                done++;
                _log?.LogInformation("Added problems to the history index of {Day} ({Done} of {Total}, {Seconds:F1} s)", day, done, todo.Count, (DateTimeOffset.UtcNow - started).TotalSeconds);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidDataException)
            {
                _log?.LogWarning(e, "Could not add problems to the history index of {Day}", day);
            }
            progress?.Invoke(done, todo.Count);
        }
        return done;
    }

    private static bool IndexNeedsUpgrade(string index)
    {
        if (!File.Exists(index)) return true;
        try { return ReadAllLinesShared(index).Any(l => !l.Contains("\"p\":", StringComparison.Ordinal)); }
        catch (IOException) { return false; }
    }

    /// <summary>The frames from this time on with their problems, oldest first, read from the day index only. A frame whose line is an old one has null Problems.</summary>
    public IReadOnlyList<IndexedFrame> IndexedFrames(DateTimeOffset since)
    {
        since = since.ToUniversalTime();
        var folder = Path.Combine(_root, IndexFolder);
        if (!Directory.Exists(folder)) return [];
        var frames = new List<IndexedFrame>();
        foreach (var file in Directory.EnumerateFiles(folder, "*.jsonl").Order(StringComparer.Ordinal))
        {
            if (string.CompareOrdinal(Path.GetFileNameWithoutExtension(file), DayName(since)) < 0) continue;
            IEnumerable<string> lines;
            try { lines = ReadAllLinesShared(file); }
            catch (IOException) { continue; }
            foreach (var text in lines)
            {
                try
                {
                    using var doc = JsonDocument.Parse(text);
                    var root = doc.RootElement;
                    if (!root.TryGetProperty("t", out var t) || !DateTimeOffset.TryParse(t.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) || at < since) continue;
                    if (!root.TryGetProperty("p", out var p) || p.ValueKind != JsonValueKind.Array) { frames.Add(new IndexedFrame(at, null)); continue; }
                    var problems = new List<ProblemFact>();
                    foreach (var e in p.EnumerateArray())
                        problems.Add(new ProblemFact(e.GetProperty("g").GetString() ?? "", e.GetProperty("i").GetString() ?? "", e.GetProperty("k").GetString() ?? "", e.GetProperty("l").GetInt32(),
                            e.TryGetProperty("v", out var v) ? v.GetDouble() : null, e.TryGetProperty("w", out var w) ? w.GetString() : null, e.TryGetProperty("q", out var q) ? q.GetDouble() : 0));
                    frames.Add(new IndexedFrame(at, problems));
                }
                catch (Exception e) when (e is JsonException or InvalidOperationException or KeyNotFoundException or FormatException) { /* a damaged line is left out */ }
            }
        }
        return frames.OrderBy(f => f.At).ToList();
    }

    /// <summary>The counts a frame is indexed with, from the snapshot's own totals.</summary>
    public static (int Unhealthy, int Down) Counts(JsonNode snapshot)
    {
        var totals = snapshot["totals"];
        var degraded = totals?["degraded"]?.GetValue<int>() ?? 0;
        var down = totals?["down"]?.GetValue<int>() ?? 0;
        return (degraded + down, down);
    }

    /// <summary>Deletes the hour files and index files of frames older than the limit. The hour being written is never touched: it is newer than any limit.</summary>
    public int Prune(DateTimeOffset oldest)
    {
        oldest = oldest.ToUniversalTime();
        var removed = 0;
        lock (_gate)
        {
            var recorded = _root;
            if (Directory.Exists(recorded))
            {
                foreach (var file in Directory.EnumerateFiles(recorded, "*.jsonl.gz", SearchOption.AllDirectories).ToList())
                {
                    if (FileHour(file) is not { } hour || hour + TimeSpan.FromHours(1) > oldest || hour == _hour) continue;
                    TryDelete(file);
                    removed++;
                }
                foreach (var folder in Directory.EnumerateDirectories(recorded).ToList())
                    if (IsDayFolder(folder) && !Directory.EnumerateFileSystemEntries(folder).Any()) TryDelete(folder);
            }
            var index = Path.Combine(_root, IndexFolder);
            if (Directory.Exists(index))
                foreach (var file in Directory.EnumerateFiles(index, "*.jsonl").ToList())
                {
                    if (!DateTimeOffset.TryParseExact(Path.GetFileNameWithoutExtension(file), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var day)) continue;
                    if (day + TimeSpan.FromDays(1) > oldest) continue;
                    TryDelete(file);
                }
        }
        return removed;
    }

    private void TryDelete(string path)
    {
        try
        {
            if (Directory.Exists(path)) Directory.Delete(path);
            else File.Delete(path);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            _log?.LogWarning(e, "Could not delete the old history file {Path}", path);
        }
    }
}
