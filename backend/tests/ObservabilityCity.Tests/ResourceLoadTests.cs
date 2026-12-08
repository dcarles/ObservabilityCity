using Microsoft.Extensions.Time.Testing;
using ObservabilityCity.Adapters.Fake;
using ObservabilityCity.Core.Registry;
using ObservabilityCity.Core.Snapshots;
using ObservabilityCity.Core.Sources;

namespace ObservabilityCity.Tests;

/// <summary>The snapshot's load is the higher of a service's CPU and memory, which the lit windows and the chimney smoke follow; a system with neither keeps its source's own load.</summary>
public class ResourceLoadTests
{
    [Fact]
    public async Task A_service_with_cpu_or_memory_carries_the_higher_of_the_two_as_its_load()
    {
        var registry = RegistryLoader.Load(TestPaths.MiniTown);
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 10, 25, 12, 0, 0, TimeSpan.Zero));
        var state = new LatestState();
        var fake = new FakeSource(FakeProfiles.Load(TestPaths.MiniTown), new FakeOptions(), clock) { Calm = true };
        var builder = new SnapshotBuilder(registry, state, clock) { StaleAfter = TimeSpan.FromSeconds(3), IncidentSources = [fake] };
        clock.Advance(TimeSpan.FromSeconds(1));
        state.Update(await fake.PollAsync(registry, TestContext.Current.CancellationToken));

        var measured = builder.Build().Groups.SelectMany(g => g.Nodes).Where(n => n.Cpu is not null || n.Memory is not null).ToList();

        Assert.NotEmpty(measured);
        Assert.All(measured, n => Assert.Equal(Math.Max(n.Cpu ?? 0, n.Memory ?? 0), n.Load));
    }
}
