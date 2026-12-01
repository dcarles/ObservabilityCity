using ObservabilityCity.Contracts;

namespace ObservabilityCity.Core.History;

/// <summary>
/// The last week of one pillar, read from the day index of the saved history and nothing else: no hour file is opened and nothing is asked of the cloud. Each frame's line lists the problems its systems had
/// (<see cref="ProblemFacts"/>); this puts them into stretches (the same problem at the same level in frames that follow each other), says which times have frames at all, and totals the week before for the comparison.
/// A time with no frame is a gap, never a good time.
/// </summary>
public static class PillarWeek
{
    public static readonly TimeSpan Span = TimeSpan.FromDays(7);

    public static PillarWeekSnapshot Build(HistoryReader reader, string groupId, DateTimeOffset now, Func<string, string>? nameOf = null, int systemCount = 0, TimeSpan? span = null)
        => Build(Frames(reader, now - 2 * (span ?? Span)), reader.Recorded.Interval, groupId, now, nameOf, systemCount, span);

    /// <summary>The frames of both stores from a time on, the recorded one winning where both have a frame for the same moment.</summary>
    public static IReadOnlyList<IndexedFrame> Frames(HistoryReader reader, DateTimeOffset since)
    {
        var merged = new SortedDictionary<DateTimeOffset, IndexedFrame>();
        foreach (var f in reader.Rebuilt?.IndexedFrames(since) ?? []) merged[f.At] = f;
        foreach (var f in reader.Recorded.IndexedFrames(since)) merged[f.At] = f;
        return merged.Values.ToList();
    }

    public static PillarWeekSnapshot Build(IReadOnlyList<IndexedFrame> frames, TimeSpan interval, string groupId, DateTimeOffset now, Func<string, string>? nameOf = null, int systemCount = 0, TimeSpan? span = null)
    {
        var length = span ?? Span;
        var from = now - length;
        var maxGap = interval * 2;
        var runs = new List<WeekRunSnapshot>();
        var stretches = new List<WeekStretchSnapshot>();
        var open = new Dictionary<(string Id, string Kind, int Level), Open>();
        var previousCovered = 0;
        var previousProblem = 0;
        var previousBy = new Dictionary<string, int>(StringComparer.Ordinal);
        DateTimeOffset? last = null;
        var lastReady = true;

        void CloseAll()
        {
            foreach (var o in open.Values) stretches.Add(o.Close(interval, nameOf));
            open.Clear();
        }

        foreach (var frame in frames)
        {
            if (frame.At > now) break;
            var broken = last is null || frame.At - last.Value > maxGap || (frame.Problems is not null) != lastReady;
            var ready = frame.Problems is not null;
            if (frame.At >= from)
            {
                if (broken || runs.Count == 0) { CloseAll(); runs.Add(new WeekRunSnapshot(frame.At, frame.At + interval, ready)); }
                else runs[^1] = runs[^1] with { To = frame.At + interval };
            }
            last = frame.At;
            lastReady = ready;
            if (frame.Problems is null) continue;
            var mine = frame.Problems.Where(p => string.Equals(p.Group, groupId, StringComparison.OrdinalIgnoreCase)).ToList();
            if (frame.At < from)
            {
                previousCovered++;
                if (mine.Count > 0) previousProblem++;
                foreach (var id in mine.Select(p => p.Id).Distinct()) previousBy[id] = previousBy.GetValueOrDefault(id) + 1;
                continue;
            }
            var present = new HashSet<(string, string, int)>();
            foreach (var p in mine)
            {
                var key = (p.Id, p.Kind, p.Level);
                present.Add(key);
                if (open.TryGetValue(key, out var o) && !broken) o.Add(frame.At, p);
                else open[key] = new Open(key, frame.At, p);
            }
            foreach (var key in open.Keys.Where(k => !present.Contains(k)).ToList())
            {
                stretches.Add(open[key].Close(interval, nameOf));
                open.Remove(key);
            }
        }
        CloseAll();

        var hours = interval.TotalHours;
        var available = runs.Count > 0;
        var previous = previousCovered > 0
            ? new WeekPreviousSnapshot(Math.Round(previousCovered * hours, 2), Math.Round(previousProblem * hours, 2), previousBy.Select(kv => new WeekNodeHoursSnapshot(kv.Key, Math.Round(kv.Value * hours, 2))).ToList())
            : null;
        return new PillarWeekSnapshot(available, groupId, available ? runs[0].From : null, available ? runs[^1].To : null, (int)interval.TotalMinutes, systemCount, runs,
            stretches.OrderBy(s => s.From).ThenBy(s => s.Level).ThenBy(s => s.NodeId, StringComparer.Ordinal).ToList(), previous);
    }

    private sealed class Open
    {
        private readonly (string Id, string Kind, int Level) _key;
        private readonly DateTimeOffset _from;
        private DateTimeOffset _lastAt;
        private int _frames = 1;
        private double? _first, _peak, _last;
        private DateTimeOffset? _peakAt;
        private readonly Dictionary<string, int> _who = new(StringComparer.Ordinal);

        public Open((string Id, string Kind, int Level) key, DateTimeOffset at, ProblemFact p)
        {
            _key = key;
            _from = _lastAt = at;
            _first = p.Value;
            Take(at, p);
        }

        public void Add(DateTimeOffset at, ProblemFact p)
        {
            _frames++;
            _lastAt = at;
            Take(at, p);
        }

        private void Take(DateTimeOffset at, ProblemFact p)
        {
            _last = p.Value;
            if (p.Value is { } v && (_peak is null || v > _peak)) { _peak = v; _peakAt = at; }
            if (p.Who is not null) _who[p.Who] = _who.GetValueOrDefault(p.Who) + 1;
        }

        public WeekStretchSnapshot Close(TimeSpan interval, Func<string, string>? nameOf)
            => new(_key.Id, nameOf?.Invoke(_key.Id) ?? _key.Id, _key.Kind, _key.Level, _from, _lastAt + interval, _frames, _first, _peak, _peakAt, _last,
                _who.Count == 0 ? null : _who.OrderByDescending(kv => kv.Value).ThenBy(kv => kv.Key, StringComparer.Ordinal).First().Key);
    }
}
