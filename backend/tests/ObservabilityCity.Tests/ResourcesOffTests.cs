using Microsoft.Extensions.Time.Testing;
using ObservabilityCity.Contracts;
using ObservabilityCity.Core.Registry;
using ObservabilityCity.Core.Snapshots;
using ObservabilityCity.Core.Sources;
using ObservabilityCity.Validate;

namespace ObservabilityCity.Tests;

/// <summary>
/// <c>resources: off</c> on a role, a pillar or a system: CPU, memory and a data store's utilisation are still read and shown, but never judged, so a database at 100% of its capacity
/// that turns no request away is healthy, and only its throttling (or its errors) can make it amber or red.
/// </summary>
public class ResourcesOffTests
{
    private const string Db = "bb.shared-db";

    private static Snapshot Snap(RegistryCopy copy, double utilisation, double throttled)
    {
        var registry = RegistryLoader.Load(copy.Path).ForEnvironment("prod");
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 10, 25, 12, 0, 0, TimeSpan.Zero));
        var state = new LatestState();
        state.Update(new Dictionary<string, NodeReading> { [Db] = new NodeReading(clock.GetUtcNow(), true, 1, 1, 0.3, 10, 0, 20, Utilisation: utilisation, Throttled: throttled) });
        return new SnapshotBuilder(registry, state, clock) { Environment = "prod" }.Build();
    }

    private static NodeSnapshot Node(Snapshot s) => s.Groups.SelectMany(g => g.Nodes).Single(n => n.Id == Db);

    private static RegistryCopy Off(string line = "db:       { slaLatencyMs: 100, errors: { amber: 0.005, red: 0.02 }, resources: off }")
    {
        var copy = new RegistryCopy(TestPaths.TenantsTown);
        copy.Replace("defaults.yaml", "db:       { slaLatencyMs: 100, errors: { amber: 0.005, red: 0.02 } }", line);
        return copy;
    }

    [Fact]
    public void A_database_at_full_capacity_that_turns_nothing_away_is_healthy_when_resources_are_off()
    {
        using var copy = Off();

        var db = Node(Snap(copy, 1.0, 0));

        Assert.Equal(HealthState.Healthy, db.State);
        Assert.Equal(1.0, db.Utilisation); // still shown
        Assert.True(db.ResourceAmber > 1 && db.ResourceRed > 1);
    }

    [Fact]
    public void Throttling_still_turns_it_amber_and_red_with_resources_off()
    {
        using var copy = Off();

        Assert.Equal(HealthState.Degraded, Node(Snap(copy, 1.0, 0.002)).State);
        var red = Node(Snap(copy, 1.0, 0.5));
        Assert.Equal(HealthState.Degraded, red.State);
        Assert.True(red.Throttled >= red.ThrottleRed);
    }

    [Fact]
    public void Without_off_a_full_database_is_amber_as_before()
    {
        using var copy = new RegistryCopy(TestPaths.TenantsTown);

        Assert.Equal(HealthState.Degraded, Node(Snap(copy, 1.0, 0)).State);
    }

    [Fact]
    public void A_system_can_set_its_own_numbers_over_an_off_role()
    {
        using var copy = Off();
        copy.Replace("pillars/bb.yaml", "{ id: bb.shared-db, name: Shared DB, role: db }", "{ id: bb.shared-db, name: Shared DB, role: db, resources: { amber: 0.9, red: 0.97 } }");

        var db = Node(Snap(copy, 0.95, 0));

        Assert.Equal(HealthState.Degraded, db.State);
        Assert.Equal(0.9, db.ResourceAmber);
        Assert.Equal(0.97, db.ResourceRed);
    }

    [Fact]
    public void A_system_can_turn_resources_off_on_its_own()
    {
        using var copy = new RegistryCopy(TestPaths.TenantsTown);
        copy.Replace("pillars/bb.yaml", "{ id: bb.shared-db, name: Shared DB, role: db }", "{ id: bb.shared-db, name: Shared DB, role: db, resources: off }");

        Assert.Equal(HealthState.Healthy, Node(Snap(copy, 1.0, 0)).State);
    }

    [Fact]
    public void Any_other_word_than_off_is_an_error_naming_it()
    {
        using var copy = Off("db:       { slaLatencyMs: 100, errors: { amber: 0.005, red: 0.02 }, resources: never }");

        var e = Assert.Throws<RegistryException>(() => RegistryLoader.Load(copy.Path));
        Assert.Contains("resources must be { amber, red } or the word off", e.Message);
    }

    [Fact]
    public void The_validator_accepts_off_and_flags_any_other_word_on_its_line()
    {
        using (var ok = Off())
            Assert.DoesNotContain(RegistryValidator.Validate(ok.Path).Findings, f => f.Rule == "threshold");
        using var bad = Off("db:       { slaLatencyMs: 100, errors: { amber: 0.005, red: 0.02 }, resources: nope }");
        var hit = Assert.Single(RegistryValidator.Validate(bad.Path).Findings, f => f.Severity == Severity.Error);
        Assert.Equal("defaults.yaml", hit.File);
        Assert.Equal(bad.LineOf("defaults.yaml", "resources: nope"), hit.Line);
        Assert.Contains("the word off", hit.Message);
    }

    [Fact]
    public void The_config_tab_says_off()
    {
        using var copy = Off();
        var registry = RegistryLoader.Load(copy.Path).ForEnvironment("prod");

        var n = registry.AllNodes.Single(x => x.Id == Db);
        Assert.True(n.ResourcesOff);
        Assert.Equal(RegistryNode.NeverLine, n.ResourceAmber);
    }
}
