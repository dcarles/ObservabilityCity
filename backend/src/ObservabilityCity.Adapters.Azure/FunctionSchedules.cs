using System.Collections.Concurrent;
using System.Text.Json;

namespace ObservabilityCity.Adapters.Azure;

/// <summary>
/// Reads the schedule of each timer-triggered function of a function app from the cloud's management API (the app's <c>/functions</c> list, which a reader of the app can see):
/// job name to the cron text of its timer trigger. A schedule written as a setting reference (<c>%Name%</c>) is kept as it is, and <see cref="CronSchedule.TryParse"/> then gives null.
/// An app's answer is kept for <see cref="KeepFor"/>; when a read fails the last answer stays and the read is tried again after <see cref="RetryAfter"/>.
/// </summary>
public sealed class FunctionSchedules(AzureMonitorReader arm, TimeProvider time)
{
    public static readonly TimeSpan KeepFor = TimeSpan.FromHours(1);
    public static readonly TimeSpan RetryAfter = TimeSpan.FromMinutes(10);
    public const string ApiVersion = "2023-12-01";

    private sealed record Entry(DateTimeOffset At, IReadOnlyDictionary<string, string>? Schedules);
    private readonly ConcurrentDictionary<string, Entry> _apps = new(StringComparer.OrdinalIgnoreCase);

    public static string Url(string appResourceId) => $"{AzureMonitorReader.Endpoint}{appResourceId.TrimEnd('/')}/functions?api-version={ApiVersion}";

    /// <summary>The schedules of the app's timer functions by job name; empty when the app was never read successfully.</summary>
    public async Task<IReadOnlyDictionary<string, string>> GetAsync(string appResourceId, CancellationToken ct)
    {
        var now = time.GetUtcNow();
        _apps.TryGetValue(appResourceId, out var known);
        if (known is not null && now - known.At < (known.Schedules is null ? RetryAfter : KeepFor))
            return known.Schedules ?? Empty;
        try
        {
            var read = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            string? url = Url(appResourceId);
            while (url is not null)
            {
                var page = Parse(await arm.GetAsync(appResourceId, url, ct, "Azure functions"), out url);
                foreach (var (job, cron) in page) read[job] = cron;
            }
            _apps[appResourceId] = new Entry(now, read);
            return read;
        }
        catch (Exception e) when (e is HttpRequestException or IOException or JsonException or TaskCanceledException && !ct.IsCancellationRequested)
        {
            _apps[appResourceId] = new Entry(now, known?.Schedules); // keep what was known; asked again later
            return known?.Schedules ?? Empty;
        }
    }

    private static readonly IReadOnlyDictionary<string, string> Empty = new Dictionary<string, string>();

    /// <summary>The job names and cron texts of one page of the functions list, and the link to the next page (null on the last).</summary>
    public static IReadOnlyList<(string Job, string Cron)> Parse(string json, out string? nextLink)
    {
        using var doc = JsonDocument.Parse(json);
        nextLink = doc.RootElement.TryGetProperty("nextLink", out var next) && next.ValueKind == JsonValueKind.String ? next.GetString() : null;
        var result = new List<(string, string)>();
        if (!doc.RootElement.TryGetProperty("value", out var value) || value.ValueKind != JsonValueKind.Array) return result;
        foreach (var fn in value.EnumerateArray())
        {
            if (!fn.TryGetProperty("properties", out var props)) continue;
            var name = props.TryGetProperty("name", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString() : null;
            if (name is null || !props.TryGetProperty("config", out var config) || !config.TryGetProperty("bindings", out var bindings) || bindings.ValueKind != JsonValueKind.Array) continue;
            foreach (var binding in bindings.EnumerateArray())
                if (binding.TryGetProperty("type", out var type) && string.Equals(type.GetString(), "timerTrigger", StringComparison.OrdinalIgnoreCase)
                    && binding.TryGetProperty("schedule", out var schedule) && schedule.ValueKind == JsonValueKind.String && schedule.GetString() is { Length: > 0 } cron)
                    result.Add((name, cron));
        }
        return result;
    }
}
