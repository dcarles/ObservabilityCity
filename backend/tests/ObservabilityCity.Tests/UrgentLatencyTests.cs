using Microsoft.Extensions.Time.Testing;
using ObservabilityCity.Adapters.Fake;
using ObservabilityCity.Core.Registry;
using ObservabilityCity.Core.Snapshots;
using ObservabilityCity.Core.Sources;

namespace ObservabilityCity.Tests;

/// <summary>
/// <c>urgentLatencyMultiple</c>: how many times its latency line a system's latency may reach before the executive summary calls it urgent. Read through the defaults cascade (a system's own value, its group's defaults, the
/// app's), off unless set, and it must be more than 1. The snapshot carries the resulting line in milliseconds.
/// </summary>
public class UrgentLatencyTests
{
    private const string Api = "api:      { slaLatencyMs: 1000, errors: { amber: 0.01, red: 0.05 } }";

    [Fact]
    public void It_is_off_unless_a_layer_sets_it()
    {
        var registry = RegistryLoader.Load(TestPaths.MiniTown);

        Assert.All(registry.AllNodes, n => Assert.Null(n.UrgentLatencyMultiple));
    }

    [Fact]
    public async Task The_app_defaults_set_it_for_a_role_and_the_snapshot_carries_the_line_in_milliseconds()
    {
        using var copy = new RegistryCopy(TestPaths.MiniTown);
        copy.Replace("defaults.yaml", Api, Api.Replace("slaLatencyMs: 1000,", "slaLatencyMs: 1000, urgentLatencyMultiple: 3,"));
        var registry = RegistryLoader.Load(copy.Path);
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 10, 25, 12, 0, 0, TimeSpan.Zero));
        var state = new LatestState();
        var fake = new FakeSource(FakeProfiles.Load(copy.Path), new FakeOptions(), clock) { Calm = true };
        var builder = new SnapshotBuilder(registry, state, clock) { StaleAfter = TimeSpan.FromSeconds(3), IncidentSources = [fake] };
        clock.Advance(TimeSpan.FromSeconds(1));
        state.Update(await fake.PollAsync(registry, TestContext.Current.CancellationToken));

        var nodes = builder.Build().Groups.SelectMany(g => g.Nodes).ToList();

        var api = nodes.Single(n => n.Id == "aa.orders-api");
        Assert.Equal(3000, api.UrgentLatencyMs);
        Assert.Null(nodes.Single(n => n.Id == "aa.orders-worker").UrgentLatencyMs); // another role, no value
    }

    [Theory]
    [InlineData("1")]
    [InlineData("0.5")]
    public void A_multiple_that_is_not_past_the_line_itself_is_an_error_that_names_the_setting(string multiple)
    {
        using var copy = new RegistryCopy(TestPaths.MiniTown);
        copy.Replace("defaults.yaml", Api, Api.Replace("slaLatencyMs: 1000,", $"slaLatencyMs: 1000, urgentLatencyMultiple: {multiple},"));

        var e = Assert.Throws<RegistryException>(() => RegistryLoader.Load(copy.Path));

        Assert.Contains("urgentLatencyMultiple must be more than 1", e.Message);
    }
}
