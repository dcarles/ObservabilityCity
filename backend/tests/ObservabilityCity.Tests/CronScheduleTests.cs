using ObservabilityCity.Adapters.Azure;

namespace ObservabilityCity.Tests;

/// <summary>The timer triggers' cron text, read by our own parser: the next time a job runs after its last run, which is what tells an overdue job from one that is simply between its runs.</summary>
public class CronScheduleTests
{
    private static DateTimeOffset At(string text) => DateTimeOffset.Parse(text, null, System.Globalization.DateTimeStyles.AssumeUniversal);
    private static DateTimeOffset? Next(string cron, string after, TimeZoneInfo? zone = null) => CronSchedule.TryParse(cron)!.NextAfter(At(after), zone);

    [Fact]
    public void An_evening_window_jumps_from_its_last_run_to_the_first_run_of_the_next_day()
    {
        Assert.Equal(At("2026-12-01T22:00:00Z"), Next("0 0 17-23 * * *", "2026-12-01T21:00:03Z")); // the town used to say 00:00 here
        Assert.Equal(At("2026-12-02T17:00:00Z"), Next("0 0 17-23 * * *", "2026-12-01T23:00:04Z"));
    }

    [Fact]
    public void A_weekday_job_waits_for_monday_over_the_weekend()
    {
        // Friday 2026-12-04 18:00 is the last run; Saturday and Sunday are not missed
        Assert.Equal(At("2026-12-07T18:00:00Z"), Next("0 0 18 * * 1-5", "2026-12-04T18:00:02Z"));
        Assert.Equal(At("2026-12-07T18:00:00Z"), Next("0 0 18 * * MON-FRI", "2026-12-06T10:00:00Z"));
    }

    [Theory]
    [InlineData("0 */30 5-22 * * *", "2026-12-01T22:30:01Z", "2026-12-02T05:00:00Z")]
    [InlineData("0 */30 5-22 * * *", "2026-12-01T10:00:00Z", "2026-12-01T10:30:00Z")]
    [InlineData("0 */1 * * * *", "2026-12-01T10:00:30Z", "2026-12-01T10:01:00Z")]
    [InlineData("0 0 7,12,16 * * *", "2026-12-01T12:00:05Z", "2026-12-01T16:00:00Z")]
    [InlineData("0 0 7,12,16 * * *", "2026-12-01T16:00:05Z", "2026-12-02T07:00:00Z")]
    [InlineData("*/10 * * * * *", "2026-12-01T10:00:55Z", "2026-12-01T10:01:00Z")]
    [InlineData("0 15 4 1 * *", "2026-12-01T04:15:00Z", "2027-01-01T04:15:00Z")]
    [InlineData("0 0 0 * * 0", "2026-12-01T00:00:00Z", "2026-12-06T00:00:00Z")]
    [InlineData("0 0 0 * * 7", "2026-12-01T00:00:00Z", "2026-12-06T00:00:00Z")]
    [InlineData("0 0 12 * 12 *", "2026-12-31T12:00:00Z", "2027-12-01T12:00:00Z")]
    [InlineData("0 5 8-10/2 * * *", "2026-12-01T08:05:00Z", "2026-12-01T10:05:00Z")]
    [InlineData("0 30 * * * *", "2026-12-01T10:30:00Z", "2026-12-01T11:30:00Z")] // strictly after
    public void The_next_run_is_the_first_match_strictly_after(string cron, string after, string expected) =>
        Assert.Equal(At(expected), Next(cron, after));

    [Fact]
    public void A_five_field_text_runs_at_second_zero() => Assert.Equal(At("2026-12-01T10:15:00Z"), Next("15 10 * * *", "2026-12-01T09:00:00Z"));

    [Fact]
    public void The_time_zone_moves_the_times_and_follows_the_clock_change()
    {
        var london = TimeZoneInfo.FindSystemTimeZoneById("Europe/London");
        Assert.Equal(At("2026-12-01T18:00:00Z"), Next("0 0 18 * * *", "2026-12-01T10:00:00Z", london)); // winter: same as UTC
        Assert.Equal(At("2026-07-01T17:00:00Z"), Next("0 0 18 * * *", "2026-07-01T10:00:00Z", london)); // summer: 18:00 local is 17:00 UTC
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("%EndOfDaySchedule%")]
    [InlineData("0 0 25 * * *")]
    [InlineData("0 18 * *")] // four fields cannot be read
    [InlineData("0 0 18-5 * * *")]
    [InlineData("0 0 */0 * * *")]
    [InlineData("0 0 abc * * *")]
    public void A_text_that_is_not_a_schedule_is_not_read(string? cron) => Assert.Null(CronSchedule.TryParse(cron));

    [Fact]
    public void The_functions_list_gives_each_timer_triggers_schedule_and_the_next_page()
    {
        const string json = """
        { "value": [
            { "properties": { "name": "EndOfDayDelayedMessageFunction", "config": { "bindings": [ { "name": "t", "type": "timerTrigger", "schedule": "0 0 17-23 * * *" } ] } } },
            { "properties": { "name": "OnBlob", "config": { "bindings": [ { "type": "eventGridTrigger" } ] } } },
            { "properties": { "name": "NoConfig" } }
          ], "nextLink": "https://management.azure.com/next" }
        """;
        var jobs = FunctionSchedules.Parse(json, out var next);
        Assert.Equal([("EndOfDayDelayedMessageFunction", "0 0 17-23 * * *")], jobs);
        Assert.Equal("https://management.azure.com/next", next);
        Assert.Empty(FunctionSchedules.Parse("""{ "value": [] }""", out var none));
        Assert.Null(none);
    }
}

/// <summary>The jobs of a past hour take their next run from the real schedule too, so a weekday-only job is not late at the weekend.</summary>
public class ScheduledNextTests
{
    private sealed class Handler(string json) : HttpMessageHandler
    {
        public int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Interlocked.Increment(ref Calls);
            return Task.FromResult(new HttpResponseMessage { Content = new StringContent(json) });
        }
    }

    private const string App = "/subscriptions/s/resourceGroups/g/providers/Microsoft.Web/sites/app-x-cl-scheduler-westeurope1";

    private const string Functions = """
        { "value": [
            { "properties": { "name": "ScheduledResourceScaleDown", "config": { "bindings": [ { "type": "timerTrigger", "schedule": "0 0 2 * * 1-5" } ] } } },
            { "properties": { "name": "Hidden", "config": { "bindings": [ { "type": "timerTrigger", "schedule": "%Setting%" } ] } } }
        ] }
        """;

    [Fact]
    public async Task A_weekday_job_in_a_past_weekend_frame_waits_for_monday_and_an_unreadable_schedule_keeps_the_logs_value()
    {
        var handler = new Handler(Functions);
        var schedules = new FunctionSchedules(new AzureMonitorReader(new HttpClient(handler), null), TimeProvider.System);
        var friday = DateTimeOffset.Parse("2026-11-27T02:00:03Z");
        var fromLog = DateTimeOffset.Parse("2026-11-28T02:00:00Z"); // what "last plus a day" guessed
        var rows = new List<JobRow>
        {
            new(App, "ScheduledResourceScaleDown", friday, true, fromLog, null),
            new(App, "Hidden", friday, true, fromLog, null),
            new(App, "NotInTheList", friday, true, fromLog, null),
        };

        var result = await FunctionJobsSource.WithScheduledNextAsync(rows, schedules, TimeZoneInfo.Utc, CancellationToken.None);

        Assert.Equal(DateTimeOffset.Parse("2026-11-30T02:00:00Z"), result[0].Next);
        Assert.Equal(fromLog, result[1].Next);
        Assert.Equal(fromLog, result[2].Next);
        Assert.Equal(1, handler.Calls); // the app's functions are read once, however many jobs or frames ask
    }
}
