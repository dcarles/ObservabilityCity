using System.Diagnostics;
using System.Text.Json.Nodes;
using ObservabilityCity.Contracts;
using ObservabilityCity.Core.History;

namespace ObservabilityCity.Tests;

/// <summary>The last week of one pillar for the executive summary, read from the day index only: the problems each frame's index line lists become stretches, and a time with no frame is a gap.</summary>
public sealed class PillarWeekTests : IDisposable
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 21, 0, 0, 0, TimeSpan.Zero);
    private static readonly TimeSpan Five = TimeSpan.FromMinutes(5);
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "week-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        try { Directory.Delete(_folder, true); } catch (IOException) { }
    }

    private static JsonObject BaseNode() => (JsonObject)JsonNode.Parse(File.ReadAllText(Path.Combine(TestPaths.RepoRoot, "shared-test-data", "degraded-rules", "error-rate.json")))!;

    /// <summary>A system of the pillar: Healthy, or Degraded by an error rate (amber from 1%, red from 5%).</summary>
    private static JsonNode Node(string id, string name, double errorRate = 0, string? state = null, double? deadLetters = null)
    {
        var n = BaseNode();
        n["id"] = id;
        n["name"] = name;
        n["errorRate"] = errorRate;
        n["state"] = state ?? (errorRate >= 0.01 ? "Degraded" : "Healthy");
        n["deadLetters"] = deadLetters;
        n["requestsPerSecond"] = 10;
        return n;
    }

    private static JsonNode Frame(params JsonNode[] nodes)
    {
        var unhealthy = nodes.Count(n => n["state"]!.ToString() is "Degraded" or "Down");
        return new JsonObject { ["totals"] = new JsonObject { ["degraded"] = unhealthy, ["down"] = nodes.Count(n => n["state"]!.ToString() == "Down") }, ["groups"] = new JsonArray(new JsonObject { ["id"] = "aa", ["nodes"] = new JsonArray(nodes) }, new JsonObject { ["id"] = "bb", ["nodes"] = new JsonArray(Node("bb.api", "Other API", 0.5)) }) };
    }

    private FileHistoryStore Store() => new(_folder, Five);

    private void Add(FileHistoryStore store, int minute, params JsonNode[] nodes)
    {
        var f = Frame(nodes);
        store.Append(T0 + TimeSpan.FromMinutes(minute), f, f["totals"]!["degraded"]!.GetValue<int>(), f["totals"]!["down"]!.GetValue<int>());
    }

    private static PillarWeekSnapshot Week(FileHistoryStore store, DateTimeOffset now, TimeSpan? span = null)
        => PillarWeek.Build(new HistoryReader(store, null), "aa", now, id => id.Split('.')[1], 2, span);

    [Fact]
    public void Writes_the_problems_of_each_frame_into_its_index_line()
    {
        var store = Store();
        Add(store, 0, Node("aa.api", "Orders API", 0.5), Node("aa.worker", "Orders worker", deadLetters: 8));
        Add(store, 5, Node("aa.api", "Orders API"), Node("aa.worker", "Orders worker"));

        var frames = store.IndexedFrames(T0);
        Assert.Equal(2, frames.Count);
        Assert.Equal([("aa.api", "errors", 1), ("aa.worker", "deadLetters", 2), ("bb.api", "errors", 1)], frames[0].Problems!.Select(p => (p.Id, p.Kind, p.Level)));
        Assert.DoesNotContain(frames[1].Problems!, p => p.Group == "aa"); // all is well: an empty list, so the line is known to be a new one
        Assert.Equal(0.5, frames[0].Problems![0].Value);
    }

    [Fact]
    public void Makes_a_stretch_of_the_frames_in_a_row_and_a_new_one_after_a_good_time()
    {
        var store = Store();
        for (var m = 0; m <= 10; m += 5) Add(store, m, Node("aa.api", "Orders API", 0.06 + m / 1000.0)); // red, rising
        Add(store, 15, Node("aa.api", "Orders API"));
        for (var m = 20; m <= 25; m += 5) Add(store, m, Node("aa.api", "Orders API", 0.07));

        var week = Week(store, T0 + TimeSpan.FromMinutes(30), TimeSpan.FromHours(1));

        Assert.True(week.Available);
        Assert.Equal(2, week.Stretches.Count);
        var first = week.Stretches[0];
        Assert.Equal(("aa.api", "api", "errors", 1, 3), (first.NodeId, first.Name, first.Kind, first.Level, first.Frames));
        Assert.Equal(T0, first.From);
        Assert.Equal(T0 + TimeSpan.FromMinutes(15), first.To);
        Assert.Equal((0.06, 0.07, 0.07), (first.First, first.Peak, first.Last));
        Assert.Equal(T0 + TimeSpan.FromMinutes(10), first.PeakAt);
        Assert.Equal(2, week.Stretches[1].Frames);
    }

    [Fact]
    public void A_change_of_level_starts_a_new_stretch_but_a_change_of_figure_inside_a_level_does_not()
    {
        var store = Store();
        Add(store, 0, Node("aa.api", "Orders API", 0.02)); // amber
        Add(store, 5, Node("aa.api", "Orders API", 0.03)); // amber still
        Add(store, 10, Node("aa.api", "Orders API", 0.5)); // red

        var stretches = Week(store, T0 + TimeSpan.FromMinutes(15), TimeSpan.FromHours(1)).Stretches;

        Assert.Equal([(2, 2), (1, 1)], stretches.Select(s => (s.Level, s.Frames)));
    }

    [Fact]
    public void Only_the_pillars_own_systems_count_and_the_dead_letters_are_a_problem_of_their_own()
    {
        var store = Store();
        Add(store, 0, Node("aa.worker", "Orders worker", 0.5, deadLetters: 40));
        Add(store, 5, Node("aa.worker", "Orders worker", 0.5, deadLetters: 200));

        var stretches = Week(store, T0 + TimeSpan.FromMinutes(10), TimeSpan.FromHours(1)).Stretches;

        Assert.DoesNotContain(stretches, s => s.NodeId == "bb.api");
        var dead = Assert.Single(stretches, s => s.Kind == "deadLetters");
        Assert.Equal((40.0, 200.0, 200.0, 2), (dead.First, dead.Peak, dead.Last, dead.Level));
        Assert.Contains(stretches, s => s.Kind == "errors");
    }

    [Fact]
    public void A_time_with_no_frames_is_a_gap_that_breaks_the_run_and_the_stretch()
    {
        var store = Store();
        Add(store, 0, Node("aa.api", "Orders API", 0.5));
        Add(store, 5, Node("aa.api", "Orders API", 0.5));
        Add(store, 60, Node("aa.api", "Orders API", 0.5)); // the app was off for 50 minutes

        var week = Week(store, T0 + TimeSpan.FromMinutes(65), TimeSpan.FromHours(2));

        Assert.Equal(2, week.Runs.Count);
        Assert.All(week.Runs, r => Assert.True(r.Ready));
        Assert.Equal(T0 + TimeSpan.FromMinutes(10), week.Runs[0].To);
        Assert.Equal(2, week.Stretches.Count);
    }

    [Fact]
    public void A_day_whose_index_has_no_problems_yet_is_a_run_that_is_not_ready_and_has_no_stretches()
    {
        var store = Store();
        Add(store, 0, Node("aa.api", "Orders API", 0.5));
        Add(store, 5, Node("aa.api", "Orders API", 0.5));
        var index = Directory.GetFiles(Path.Combine(_folder, "index")).Single();
        File.WriteAllLines(index, File.ReadAllLines(index).Select(l => System.Text.RegularExpressions.Regex.Replace(l, ",\"p\":\\[.*\\]\\}$", "}"))); // the index as it was before problems were kept

        var week = Week(store, T0 + TimeSpan.FromMinutes(10), TimeSpan.FromHours(1));

        Assert.Single(week.Runs);
        Assert.False(week.Runs[0].Ready);
        Assert.Empty(week.Stretches);
    }

    [Fact]
    public void The_upgrade_gives_an_old_index_its_problems_without_losing_a_frame()
    {
        var store = Store();
        Add(store, 0, Node("aa.api", "Orders API", 0.5));
        Add(store, 5, Node("aa.api", "Orders API"));
        var index = Directory.GetFiles(Path.Combine(_folder, "index")).Single();
        File.WriteAllLines(index, File.ReadAllLines(index).Select(l => System.Text.RegularExpressions.Regex.Replace(l, ",\"p\":\\[.*\\]\\}$", "}")));
        Assert.All(store.IndexedFrames(T0), f => Assert.Null(f.Problems));

        var done = store.UpgradeIndex(ct: TestContext.Current.CancellationToken);

        Assert.Equal(1, done);
        var frames = store.IndexedFrames(T0);
        Assert.Equal(2, frames.Count);
        Assert.Equal("errors", Assert.Single(frames[0].Problems!, p => p.Group == "aa").Kind);
        Assert.DoesNotContain(frames[1].Problems!, p => p.Group == "aa");
        Assert.Equal(0, store.UpgradeIndex(ct: TestContext.Current.CancellationToken)); // nothing left to do
    }

    [Fact]
    public void Totals_the_week_before_for_the_comparison_and_says_nothing_when_the_history_does_not_reach_back()
    {
        var store = Store();
        // the week before: 2 frames with the API in trouble (amber), 1 with only a job to keep an eye on... the API is fine in the third
        Add(store, 0, Node("aa.api", "Orders API", 0.02));
        Add(store, 5, Node("aa.api", "Orders API", 0.02));
        Add(store, 10, Node("aa.api", "Orders API"));
        var now = T0 + TimeSpan.FromMinutes(90);

        var week = Week(store, now, TimeSpan.FromHours(1)); // the week is the last hour: nothing there, all three frames are "before"

        Assert.NotNull(week.Previous);
        Assert.Equal(3 * Five.TotalHours, week.Previous!.CoveredHours, 2);
        Assert.Equal(2 * Five.TotalHours, week.Previous.ProblemHours, 2);
        Assert.Equal(2 * Five.TotalHours, week.Previous.ByNode.Single(n => n.NodeId == "aa.api").Hours, 2);

        var none = Week(store, T0 + TimeSpan.FromMinutes(10), TimeSpan.FromHours(1));
        Assert.Null(none.Previous);
    }

    [Fact]
    public void Says_so_when_there_is_nothing_saved()
    {
        var week = Week(Store(), T0, TimeSpan.FromHours(1));

        Assert.False(week.Available);
        Assert.Empty(week.Stretches);
        Assert.Empty(week.Runs);
    }

    [Fact]
    public void Reads_two_weeks_of_frames_in_well_under_a_second()
    {
        var frames = new List<IndexedFrame>();
        var problems = Enumerable.Range(0, 8).Select(i => new ProblemFact("aa", $"aa.sys{i}", i % 2 == 0 ? "errors" : "deadLetters", 2, i * 10, "Tenant B", 5)).ToList();
        for (var i = 0; i < 14 * 288; i++) frames.Add(new IndexedFrame(T0 + i * Five, i / 20 % 2 == 0 ? problems : []));
        var now = T0 + 14 * TimeSpan.FromDays(1);

        var watch = Stopwatch.StartNew();
        var week = PillarWeek.Build(frames, Five, "aa", now);
        watch.Stop();

        Assert.True(week.Stretches.Count > 100);
        Assert.True(watch.ElapsedMilliseconds < 1000, $"took {watch.ElapsedMilliseconds} ms");
    }
}
