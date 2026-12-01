using System.Text.Json.Nodes;
using ObservabilityCity.Core.History;

namespace ObservabilityCity.Tests;

/// <summary>The last week of one pillar for the executive summary: an hourly look at the saved frames, read from their JSON, and the systems that were in trouble most.</summary>
public sealed class PillarWeekTests : IDisposable
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 21, 0, 0, 0, TimeSpan.Zero);
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "week-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        try { Directory.Delete(_folder, true); } catch (IOException) { }
    }

    private static JsonNode Frame(string api, string worker, double? dead = null, string? reason = null) => JsonNode.Parse($$"""
        {"groups":[
          {"id":"aa","nodes":[{"id":"aa.api","name":"Orders API","state":"{{api}}","reason":{{(reason is null ? "null" : $"\"{reason}\"")}}},{"id":"aa.worker","name":"Orders worker","state":"{{worker}}","deadLetters":{{(dead is null ? "null" : dead.Value.ToString())}}}]},
          {"id":"bb","nodes":[{"id":"bb.api","name":"Other API","state":"Down"}]}]}
        """)!;

    private HistoryReader Reader(params (int Hour, JsonNode Frame)[] frames)
    {
        var store = new FileHistoryStore(_folder, TimeSpan.FromHours(1));
        foreach (var (hour, frame) in frames) store.Append(T0 + TimeSpan.FromHours(hour), frame, 0, 0);
        return new HistoryReader(store, null);
    }

    [Fact]
    public void Counts_the_systems_of_the_pillar_that_were_not_healthy_down_or_had_dead_letters_each_hour()
    {
        var reader = Reader((0, Frame("Healthy", "Healthy")), (1, Frame("Degraded", "Healthy", 4)), (2, Frame("Down", "Healthy", 4)));
        var week = PillarWeek.Build(reader, "aa", T0 + TimeSpan.FromHours(2), TimeSpan.FromHours(2), TimeSpan.FromHours(1));

        Assert.True(week.Available);
        Assert.Equal([0, 1, 1], week.Samples.Select(s => s.Unhealthy));
        Assert.Equal([0, 0, 1], week.Samples.Select(s => s.Down));
        Assert.Equal([0, 1, 1], week.Samples.Select(s => s.DeadLetters));
    }

    [Fact]
    public void Other_pillars_do_not_count()
    {
        var reader = Reader((0, Frame("Healthy", "Healthy")));
        var week = PillarWeek.Build(reader, "aa", T0, TimeSpan.Zero, TimeSpan.FromHours(1));
        Assert.Equal(0, week.Samples[0].Down); // bb.api is down, but it is another pillar's
    }

    [Fact]
    public void Hotspots_name_the_worst_system_first_with_how_many_separate_times_it_went_wrong()
    {
        var reader = Reader(
            (0, Frame("Degraded", "Healthy", reason: "error rate 5.0%")), (1, Frame("Healthy", "Healthy")), (2, Frame("Degraded", "Healthy", reason: "error rate 9.0%")),
            (3, Frame("Degraded", "Healthy", reason: "error rate 12.0%")), (4, Frame("Healthy", "Degraded")));
        var week = PillarWeek.Build(reader, "aa", T0 + TimeSpan.FromHours(4), TimeSpan.FromHours(4), TimeSpan.FromHours(1));

        Assert.Equal(["aa.api", "aa.worker"], week.Hotspots.Select(h => h.NodeId));
        var api = week.Hotspots[0];
        Assert.Equal(("Orders API", 3, 2, 5), (api.Name, api.UnhealthySamples, api.Episodes, api.Samples));
        Assert.Equal("error rate 12.0%", api.Reason); // the latest line
    }

    [Fact]
    public void The_week_before_is_counted_for_better_or_worse_than_last_week()
    {
        // two "weeks" of two hours: the first has one bad look, the second two
        var reader = Reader((0, Frame("Healthy", "Healthy")), (1, Frame("Degraded", "Healthy")), (2, Frame("Degraded", "Healthy")), (3, Frame("Degraded", "Healthy")));
        var week = PillarWeek.Build(reader, "aa", T0 + TimeSpan.FromHours(4), TimeSpan.FromHours(2), TimeSpan.FromHours(1));

        Assert.Equal(2, week.Samples.Count);
        Assert.Equal((2, 1), (week.PreviousSamples, week.PreviousHealthySamples));
        Assert.Equal(1, week.Hotspots.Single(h => h.NodeId == "aa.api").PreviousUnhealthySamples);
    }

    [Fact]
    public void A_gap_in_the_history_is_a_gap_and_a_pillar_with_no_frames_is_not_available()
    {
        var reader = Reader((0, Frame("Degraded", "Healthy")), (5, Frame("Healthy", "Healthy")));
        var week = PillarWeek.Build(reader, "aa", T0 + TimeSpan.FromHours(5), TimeSpan.FromHours(5), TimeSpan.FromHours(1));
        Assert.Equal(2, week.Samples.Count); // hours 1 to 4 have no frame of their own and are not made up

        Assert.False(PillarWeek.Build(reader, "zz", T0 + TimeSpan.FromHours(5), TimeSpan.FromHours(5), TimeSpan.FromHours(1)).Available);
    }
}
