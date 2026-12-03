using Microsoft.Extensions.Time.Testing;
using ObservabilityCity.Contracts;
using ObservabilityCity.Core.Registry;
using ObservabilityCity.Core.Snapshots;
using ObservabilityCity.Core.Sources;

namespace ObservabilityCity.Tests;

/// <summary>
/// A worker is judged by how long a message arriving now would wait before a worker picks it up (the queue's backlog divided by the messages a second taken out of it), not by the count of
/// waiting messages: a big batch on fast workers is a short wait and a small backlog nobody takes out is a stall. The limit is a wait (<c>maxWait</c>) in the defaults, a pillar's defaults or one
/// system, and daily windows (<c>maxWaitWindows</c>) can give it another limit for a time of day. A system with no limit, or whose queues have no measured rate, is judged by the count as before.
/// </summary>
public class QueueWaitTests
{
    private const string Worker = "aa.orders-worker";
    private static readonly DateTimeOffset Noon = new(2026, 11, 13, 12, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset Night = new(2026, 11, 13, 2, 30, 0, TimeSpan.Zero);

    private static QueueReading Queue(string name, double? backlog, double? outPerSecond) => new(name, backlog, 0, 100, OutPerSecond: outPerSecond);

    private static (RegistryCopy Town, Func<DateTimeOffset, IReadOnlyList<QueueReading>, NodeSnapshot> Build) TownWith(string defaultsLine, string? pillarLine = null, string? systemLine = null)
    {
        var town = new RegistryCopy(TestPaths.MiniTown);
        town.Replace("defaults.yaml", "worker:   { slaLatencyMs: 30000, errors: { amber: 0.01, red: 0.05 }, backlog: { amber: 60, red: 300 } }",
            $"worker:   {{ slaLatencyMs: 30000, errors: {{ amber: 0.01, red: 0.05 }}, backlog: {{ amber: 60, red: 300 }}, backlogCount: {{ amber: 300, red: 1000 }}{defaultsLine} }}");
        if (pillarLine is not null) town.Replace("pillars/aa.yaml", "systems:\n", $"defaults:\n  worker: {{ {pillarLine} }}\nsystems:\n");
        if (systemLine is not null) town.Replace("pillars/aa.yaml", "role: worker, calls: [aa.orders-db] }", $"role: worker, calls: [aa.orders-db], {systemLine} }}");
        return (town, (at, queues) =>
        {
            var registry = RegistryLoader.Load(town.Path);
            var state = new LatestState();
            var depth = queues.Where(q => q.Backlog is not null).Sum(q => q.Backlog!.Value);
            state.Update(new Dictionary<string, NodeReading> { [Worker] = new NodeReading(at, true, 2, 2, 0.3, 10, 0, 100, Cpu: 0.2, Memory: 0.2, QueueDepth: depth, Queues: queues) });
            var snapshot = new SnapshotBuilder(registry, state, new FakeTimeProvider(at)) { StaleAfter = TimeSpan.FromMinutes(5) }.Build();
            return snapshot.Groups.SelectMany(g => g.Nodes).Single(n => n.Id == Worker);
        });
    }

    [Theory]
    [InlineData(258086, 15, 17205.73, false)]
    [InlineData(3000, 400, 7.5, false)]
    [InlineData(0.0, 0.0, 0.0, false)]
    [InlineData(0.4, 0.0, 0.0, false)]
    [InlineData(1200.0, 0.0, null, true)]
    public void The_wait_is_the_backlog_over_the_rate_taken_out_and_a_stall_is_waiting_with_nothing_taken_out(double backlog, double rate, double? seconds, bool stalled)
    {
        var (wait, isStalled) = QueueWaits.Of(Queue("q", backlog, rate));

        Assert.Equal(stalled, isStalled);
        if (seconds is null) Assert.Null(wait); else Assert.Equal(seconds.Value, wait!.Value, 2);
    }

    [Fact]
    public void A_fraction_of_a_message_waiting_is_a_wait_in_milliseconds_not_zero()
    {
        var (seconds, stalled) = QueueWaits.Of(Queue("q", 0.2, 190));
        Assert.False(stalled);
        Assert.Equal(0.2 / 190, seconds!.Value, 6);
        Assert.Equal("1 ms", QueueWaits.Span(seconds.Value));
        Assert.Equal((0, false), QueueWaits.Of(Queue("q", 0.2, 0))); // less than one message and none taken out: nothing is stuck
    }

    [Fact]
    public void A_queue_whose_rate_or_backlog_is_not_measured_has_no_wait()
    {
        Assert.Equal((null, false), QueueWaits.Of(Queue("q", 500, null)));
        Assert.Equal((null, false), QueueWaits.Of(Queue("q", null, 5)));
    }

    [Theory]
    [InlineData(0.3, "300 ms")]
    [InlineData(0.004, "4 ms")]
    [InlineData(40, "40 s")]
    [InlineData(600, "10 min")]
    [InlineData(17206, "4.8 h")]
    [InlineData(18000, "5 h")]
    [InlineData(200000, "2.3 days")]
    public void A_wait_is_said_in_seconds_minutes_hours_or_days(double seconds, string words) => Assert.Equal(words, QueueWaits.Span(seconds));

    [Fact]
    public void A_big_batch_on_slow_workers_turns_the_worker_amber_and_the_reason_says_how_long_a_new_message_waits()
    {
        var (town, build) = TownWith(", maxWait: { amber: 10m, red: 1h }");
        using var _ = town;

        var node = build(Noon, [Queue("sbq-aa-orders-batch", 258086, 15)]);

        Assert.Equal(HealthState.Degraded, node.State);
        Assert.Equal("sbq-aa-orders-batch: a new message waits about 4.8 h (limit 10 min)", node.Reason);
        var queue = Assert.Single(node.Queues!);
        Assert.Equal(15, queue.OutPerSecond);
        Assert.Equal(17206, queue.WaitSeconds);
        Assert.False(queue.Stalled);
        Assert.Equal(600, node.WaitAmberSeconds);
        Assert.Equal(3600, node.WaitRedSeconds);
    }

    [Fact]
    public void A_big_count_on_fast_workers_is_a_short_wait_and_stays_green_though_it_is_far_past_the_count_line()
    {
        var (town, build) = TownWith(", maxWait: { amber: 10m, red: 1h }");
        using var _ = town;

        var node = build(Noon, [Queue("sbq-aa-orders-spend", 3000, 400)]);

        Assert.Equal(HealthState.Healthy, node.State);
        Assert.Null(node.Reason);
    }

    [Fact]
    public void Messages_waiting_with_none_taken_out_are_amber_for_as_long_as_it_lasts()
    {
        var (town, build) = TownWith(", maxWait: { amber: 10m, red: 1h }");
        using var _ = town;

        var node = build(Noon, [Queue("sbq-aa-orders-spend", 1200, 0)]);

        Assert.Equal(HealthState.Degraded, node.State);
        Assert.Equal("sbq-aa-orders-spend: 1,200 waiting, none being processed", node.Reason);
        Assert.True(Assert.Single(node.Queues!).Stalled);
        Assert.Null(node.Queues![0].WaitSeconds);
    }

    [Fact]
    public void A_queue_with_nothing_waiting_is_quiet_whatever_the_rate()
    {
        var (town, build) = TownWith(", maxWait: { amber: 10m, red: 1h }");
        using var _ = town;

        var node = build(Noon, [Queue("sbq-aa-orders-spend", 0, 0)]);

        Assert.Equal(HealthState.Healthy, node.State);
    }

    [Fact]
    public void When_no_queue_has_the_rate_the_count_is_judged_as_before()
    {
        var (town, build) = TownWith(", maxWait: { amber: 10m, red: 1h }");
        using var _ = town;

        var node = build(Noon, [Queue("sbq-aa-orders-batch", 424, null)]);

        Assert.Equal(HealthState.Degraded, node.State);
        Assert.Equal("424 waiting (line 300)", node.Reason);
    }

    [Fact]
    public void A_system_with_no_wait_limit_is_judged_by_the_count_even_when_the_rate_is_known()
    {
        var (town, build) = TownWith("");
        using var _ = town;

        var node = build(Noon, [Queue("sbq-aa-orders-spend", 3000, 400)]);

        Assert.Equal(HealthState.Degraded, node.State);
        Assert.Equal("3000 waiting (line 300)", node.Reason);
        Assert.Null(node.WaitAmberSeconds);
    }

    [Fact]
    public void Each_queue_is_judged_on_its_own_and_the_reason_names_the_worst_three()
    {
        var (town, build) = TownWith(", maxWait: { amber: 10m, red: 1h }");
        using var _ = town;

        var node = build(Noon, [Queue("q-fast", 3000, 400), Queue("q-a", 7200, 2), Queue("q-b", 50000, 10), Queue("q-c", 900, 0), Queue("q-d", 20000, 20), Queue("q-e", 8000, 1)]);

        Assert.Equal(HealthState.Degraded, node.State);
        Assert.Equal("q-c: 900 waiting, none being processed; q-e: a new message waits about 2.2 h (limit 10 min); q-b: a new message waits about 83 min (limit 10 min); 2 more queues", node.Reason);
    }

    [Fact]
    public void A_daily_window_gives_another_limit_for_its_hours_and_the_normal_limit_applies_outside_them()
    {
        var (town, build) = TownWith(", maxWait: { amber: 10m, red: 1h }, maxWaitWindows: [ { at: \"01:00-05:00\", amber: 8h, red: 24h } ]");
        using var _ = town;
        var batch = new[] { Queue("sbq-aa-orders-batch", 258086, 15) };

        var atNight = build(Night, batch);
        var atNoon = build(Noon, batch);

        Assert.Equal(HealthState.Healthy, atNight.State); // 4.8 h is inside the 8 h of the night
        Assert.Equal(8 * 3600, atNight.WaitAmberSeconds);
        Assert.Equal(HealthState.Degraded, atNoon.State);
        Assert.Equal(600, atNoon.WaitAmberSeconds);
    }

    [Fact]
    public void A_window_is_read_on_the_clock_of_its_zone_and_may_cross_midnight()
    {
        var layer = WaitRules.Parse(null, [new WaitWindowFile { At = "22:00-02:00", Zone = "Europe/London", Amber = "8h", Red = "24h" }], "test", []);
        var rules = new WaitRules([layer, new WaitLayer(new WaitLine(600, 3600), [])]);

        Assert.Equal(8 * 3600, rules.At(new DateTimeOffset(2026, 7, 1, 22, 30, 0, TimeSpan.Zero))!.Amber); // 23:30 in London in summer, before midnight
        Assert.Equal(8 * 3600, rules.At(new DateTimeOffset(2026, 7, 1, 21, 30, 0, TimeSpan.Zero))!.Amber); // 22:30 in London in summer
        Assert.Equal(600, rules.At(new DateTimeOffset(2026, 7, 1, 20, 30, 0, TimeSpan.Zero))!.Amber); // 21:30 in London in summer, before the window
        Assert.Equal(8 * 3600, rules.At(new DateTimeOffset(2026, 12, 1, 1, 30, 0, TimeSpan.Zero))!.Amber); // 01:30 in London in winter, after midnight
        Assert.Equal(600, rules.At(new DateTimeOffset(2026, 12, 1, 12, 0, 0, TimeSpan.Zero))!.Amber);
    }

    [Fact]
    public void The_most_specific_layer_wins_the_system_then_its_pillars_defaults_then_the_apps()
    {
        var (town, _) = TownWith(", maxWait: { amber: 10m, red: 1h }", "maxWait: { amber: 30m, red: 2h }", "maxWait: { amber: 8h, red: 24h }");
        using var _ = town;
        var worker = RegistryLoader.Load(town.Path).Groups.SelectMany(g => g.Nodes).Single(n => n.Id == Worker);

        Assert.Equal(8 * 3600, worker.MaxWait!.At(Noon)!.Amber);
        var (pillarOnly, _) = TownWith(", maxWait: { amber: 10m, red: 1h }", "maxWait: { amber: 30m, red: 2h }");
        using var __ = pillarOnly;
        Assert.Equal(1800, RegistryLoader.Load(pillarOnly.Path).Groups.SelectMany(g => g.Nodes).Single(n => n.Id == Worker).MaxWait!.At(Noon)!.Amber);
    }

    [Fact]
    public void A_window_of_the_system_wins_over_its_own_limit_and_outside_it_the_pillars_limit_applies()
    {
        var (town, _) = TownWith(", maxWait: { amber: 10m, red: 1h }", "maxWait: { amber: 30m, red: 2h }", "maxWaitWindows: [ { at: \"01:00-05:00\", amber: 8h, red: 24h } ]");
        using var _ = town;
        var rules = RegistryLoader.Load(town.Path).Groups.SelectMany(g => g.Nodes).Single(n => n.Id == Worker).MaxWait!;

        Assert.Equal(8 * 3600, rules.At(Night)!.Amber);
        Assert.Equal(1800, rules.At(Noon)!.Amber);
    }

    [Theory]
    [InlineData("maxWait: { amber: 10, red: 1h }", "amber '10' is not a number and a unit")]
    [InlineData("maxWait: { amber: 2h, red: 1h }", "red (1h) is shorter than amber (2h)")]
    [InlineData("maxWaitWindows: [ { at: \"5pm-6pm\", amber: 1h, red: 2h } ]", "at '5pm-6pm' is not a daily time range")]
    [InlineData("maxWaitWindows: [ { at: \"01:00-05:00\", zone: Mars/Olympus, amber: 1h, red: 2h } ]", "zone 'Mars/Olympus' is not a time zone")]
    public void A_wait_limit_that_cannot_be_read_fails_the_load_and_says_which(string line, string problem)
    {
        var (town, _) = TownWith("", systemLine: line);
        using var _ = town;

        var error = Assert.Throws<RegistryException>(() => RegistryLoader.Load(town.Path));

        Assert.Contains(problem, error.Message);
    }
}
