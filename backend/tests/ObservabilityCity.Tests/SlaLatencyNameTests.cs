using System.Text.Json.Nodes;
using ObservabilityCity.Core.History;
using ObservabilityCity.Core.Registry;

namespace ObservabilityCity.Tests;

/// <summary>
/// The latency line of a system is the setting <c>slaLatencyMs</c>. Its older name, <c>slaP99Ms</c> (from when it was said to be a 99th percentile), is still read as the same setting, and a place that
/// sets both is an error. Hours of history saved under the older field names (<c>p99Ms</c>, <c>slaP99Ms</c>) are read under the new ones.
/// </summary>
public sealed class SlaLatencyNameTests : IDisposable
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "sla-name-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        try { Directory.Delete(_folder, true); } catch (IOException) { }
    }

    [Fact]
    public void The_older_name_of_the_setting_is_read_as_the_same_setting()
    {
        var now = RegistryLoader.Load(TestPaths.FreeTopicsTown);
        using var copy = new RegistryCopy(TestPaths.FreeTopicsTown);
        copy.Write("defaults.yaml", copy.Read("defaults.yaml").Replace("slaLatencyMs", "slaP99Ms"));

        var older = RegistryLoader.Load(copy.Path);

        Assert.Equal(now.AllNodes.Select(n => (n.Id, n.SlaLatencyMs)), older.AllNodes.Select(n => (n.Id, n.SlaLatencyMs)));
        Assert.Contains(older.AllNodes, n => n.SlaLatencyMs == 1000);
    }

    [Theory]
    [InlineData("api:      { slaLatencyMs: 1000,", "api:      { slaLatencyMs: 1000, slaP99Ms: 900,")]
    [InlineData("api:      { slaLatencyMs: 1000,", "api:      { slaP99Ms: 900, slaLatencyMs: 1000,")]
    public void Setting_both_names_in_one_place_is_an_error_that_says_so(string from, string to)
    {
        using var copy = new RegistryCopy(TestPaths.FreeTopicsTown);
        copy.Replace("defaults.yaml", from, to);

        var e = Assert.Throws<RegistryException>(() => RegistryLoader.Load(copy.Path));

        Assert.Contains("defaults.yaml", e.Message);
        Assert.Contains("sets both 'slaLatencyMs' and 'slaP99Ms'", e.Message);
    }

    [Fact]
    public void Hours_saved_under_the_older_field_names_are_read_under_the_new_ones()
    {
        var interval = TimeSpan.FromMinutes(5);
        var at = new DateTimeOffset(2026, 11, 21, 10, 0, 0, TimeSpan.Zero);
        var store = new FileHistoryStore(_folder, interval);
        JsonNode Frame(double ms) => JsonNode.Parse($$$"""{"groups":[{"id":"a","nodes":[{"id":"x","p99Ms":{{{ms}}},"slaP99Ms":300}]}],"totals":{"p99Ms":{{{ms}}}}}""")!;
        store.Append(at, Frame(100), 0, 0);
        store.Append(at + interval, Frame(450), 0, 0); // saved as a change at the older path

        var frames = store.FramesFrom(at, 2);

        Assert.Equal(2, frames.Count);
        foreach (var (frame, ms) in frames.Zip(new[] { 100, 450 }))
        {
            var node = JsonNode.Parse(frame.Json)!;
            Assert.Equal(ms, node["groups"]![0]!["nodes"]![0]!["latencyMs"]!.GetValue<double>());
            Assert.Equal(300, node["groups"]![0]!["nodes"]![0]!["slaLatencyMs"]!.GetValue<double>());
            Assert.Equal(ms, node["totals"]!["latencyMs"]!.GetValue<double>());
            Assert.DoesNotContain("p99Ms", frame.Json, StringComparison.OrdinalIgnoreCase);
        }
    }
}
