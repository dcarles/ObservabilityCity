using System.Text.Json;
using System.Text.Json.Nodes;
using ObservabilityCity.Contracts;
using ObservabilityCity.Core.History;

namespace ObservabilityCity.Tests;

/// <summary>
/// What kind of problem a system has and how much attention it deserves (1 urgent attention, 2 check if any impact, 3 keep an eye), for every rule that can trip: the cases are the ones of
/// <c>shared-test-data/degraded-rules</c>, and the expected kind and level of each is in <c>shared-test-data/problem-facts/levels.json</c>, which the browser's tests read to prove its own list agrees.
/// </summary>
public class ProblemFactsTests
{
    private static readonly string Rules = Path.Combine(TestPaths.RepoRoot, "shared-test-data", "degraded-rules");
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    public static IEnumerable<object[]> Cases() => Directory.GetFiles(Rules, "*.json").Order(StringComparer.Ordinal).Select(f => new object[] { Path.GetFileNameWithoutExtension(f) });

    private static JsonObject Levels => (JsonObject)JsonNode.Parse(File.ReadAllText(Path.Combine(TestPaths.RepoRoot, "shared-test-data", "problem-facts", "levels.json")))!;

    [Theory]
    [MemberData(nameof(Cases))]
    public void Every_degraded_rule_has_the_kind_and_level_the_shared_table_says(string rule)
    {
        var node = JsonSerializer.Deserialize<NodeSnapshot>(File.ReadAllText(Path.Combine(Rules, rule + ".json")), Web)!;

        var facts = ProblemFacts.Of(node, "aa");

        var expected = Levels[rule]!;
        var first = Assert.Single(facts, f => f.Kind != "deadLetters");
        Assert.Equal((expected["kind"]!.GetValue<string>(), expected["level"]!.GetValue<int>()), (first.Kind, first.Level));
    }

    [Fact]
    public void The_table_has_a_case_for_every_rule_and_no_other()
    {
        Assert.Equal(Directory.GetFiles(Rules, "*.json").Select(f => Path.GetFileNameWithoutExtension(f)).Order(), Levels.Select(kv => kv.Key).Order());
    }

    [Fact]
    public void A_healthy_system_has_no_problem_and_dead_letters_are_a_problem_of_their_own()
    {
        var healthy = JsonSerializer.Deserialize<NodeSnapshot>(File.ReadAllText(Path.Combine(Rules, "cpu.json")), Web)! with { State = HealthState.Healthy, Cpu = 0.1 };
        Assert.Empty(ProblemFacts.Of(healthy, "aa"));

        var dead = healthy with { DeadLetters = 8, Queues = [new QueueSnapshot("q-orders", 0, 8)] };
        var fact = Assert.Single(ProblemFacts.Of(dead, "aa"));
        Assert.Equal(("deadLetters", 2, 8.0, "q-orders"), (fact.Kind, fact.Level, fact.Value, fact.Who));
    }

    [Fact]
    public void Slowness_reaches_urgent_only_past_the_urgent_line_and_queues_without_a_red_line_crossed_never_do()
    {
        Assert.Equal(1, ProblemFacts.LevelOf("down", true));
        Assert.Equal(1, ProblemFacts.LevelOf("errors", true));
        Assert.Equal(2, ProblemFacts.LevelOf("errors", false));
        Assert.Equal(1, ProblemFacts.LevelOf("throttled", true));
        Assert.Equal(2, ProblemFacts.LevelOf("slow", false));
        Assert.Equal(1, ProblemFacts.LevelOf("slow", true));
        Assert.Equal(2, ProblemFacts.LevelOf("job", false));
        Assert.Equal(2, ProblemFacts.LevelOf("deadLetters", false));
        Assert.Equal(3, ProblemFacts.LevelOf("count", false));
        Assert.Equal(2, ProblemFacts.LevelOf("wait", true));
        Assert.Equal(3, ProblemFacts.LevelOf("cpu", false));
        Assert.Equal(2, ProblemFacts.LevelOf("cpu", true));
        Assert.Equal(3, ProblemFacts.LevelOf("nodata", false));
    }

    [Theory]
    [InlineData(3000, 2500.0, 1)] // past the urgent line: urgent
    [InlineData(2500, 2500.0, 1)] // on it: urgent
    [InlineData(2000, 2500.0, 2)] // over the limit but short of the urgent line: worth a check
    [InlineData(3000, null, 2)]   // no urgent line set: never urgent
    public void A_slow_system_is_urgent_only_from_the_urgent_latency_line(double latency, double? urgentLine, int level)
    {
        var node = JsonSerializer.Deserialize<NodeSnapshot>(File.ReadAllText(Path.Combine(Rules, "latency.json")), Web)! with { LatencyMs = latency, SlaLatencyMs = 1000, UrgentLatencyMs = urgentLine };

        var fact = Assert.Single(ProblemFacts.Of(node, "aa"), f => f.Kind == "slow");

        Assert.Equal(level, fact.Level);
    }

    [Fact]
    public void A_throttling_database_names_the_tenant_and_the_container()
    {
        var db = JsonSerializer.Deserialize<NodeSnapshot>(File.ReadAllText(Path.Combine(Rules, "store.json")), Web)! with
        {
            Utilisation = 0.3, Throttled = 0.55, ThrottleAmber = 0.01, ThrottleRed = 0.5,
            Tenants = [new TenantUnitSnapshot("b", "Tenant B", TenantKind.Customer, "db-b", HealthState.Down, 0.3, 0.55, 5, Parts: [new PartSnapshot("event-stream-v2", PartKind.Dedicated, HealthState.Down, 0.9, 0.55, 3)])],
        };

        var fact = Assert.Single(ProblemFacts.Of(db, "aa"));

        Assert.Equal(("throttled", 1, 0.55, "Tenant B · event-stream-v2"), (fact.Kind, fact.Level, fact.Value, fact.Who));
    }
}
