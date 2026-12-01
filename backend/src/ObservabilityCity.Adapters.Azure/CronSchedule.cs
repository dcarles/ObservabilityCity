using System.Globalization;

namespace ObservabilityCity.Adapters.Azure;

/// <summary>
/// A timer trigger's schedule in the cron form the cloud's function runtime takes (NCRONTAB): six fields, second, minute, hour, day of month, month, day of week; a
/// five-field form (no seconds) is read as second 0. A field is a list of parts separated by commas; a part is <c>*</c>, a number, a range <c>a-b</c>, or either followed by
/// <c>/n</c> (every n-th; <c>a/n</c> runs from a to the end). Months and weekdays may be written as names (JAN, MON). Weekday 0 and 7 are both Sunday. A day must match
/// both the day of month and the weekday field, as the runtime has it. Own code, so no package is needed.
/// </summary>
public sealed class CronSchedule
{
    private readonly bool[] _seconds, _minutes, _hours, _days, _months, _weekdays;

    private CronSchedule(bool[] seconds, bool[] minutes, bool[] hours, bool[] days, bool[] months, bool[] weekdays)
    {
        (_seconds, _minutes, _hours, _days, _months, _weekdays) = (seconds, minutes, hours, days, months, weekdays);
    }

    private static readonly string[] MonthNames = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    private static readonly string[] DayNames = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

    /// <summary>The schedule of the cron text, or null when it is not one this reads (an empty text, a setting reference like %Schedule%, a wrong field).</summary>
    public static CronSchedule? TryParse(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var fields = text.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (fields.Length == 5) fields = ["0", .. fields];
        if (fields.Length != 6) return null;
        var seconds = Field(fields[0], 0, 59, null);
        var minutes = Field(fields[1], 0, 59, null);
        var hours = Field(fields[2], 0, 23, null);
        var days = Field(fields[3], 1, 31, null);
        var months = Field(fields[4], 1, 12, MonthNames);
        var weekdays = Field(fields[5], 0, 7, DayNames);
        if (seconds is null || minutes is null || hours is null || days is null || months is null || weekdays is null) return null;
        weekdays[0] |= weekdays[7];
        return new CronSchedule(seconds, minutes, hours, days, months, weekdays);
    }

    /// <summary>The set of values a field allows, indexed by value (0 to max), or null when the field is not valid. Names count from <paramref name="min"/> (months from 1, weekdays from 0).</summary>
    private static bool[]? Field(string field, int min, int max, string[]? names)
    {
        var set = new bool[max + 1];
        foreach (var part in field.Split(','))
        {
            if (part.Length == 0) return null;
            var step = 1;
            var range = part;
            var slash = part.IndexOf('/');
            if (slash >= 0)
            {
                if (!int.TryParse(part[(slash + 1)..], NumberStyles.None, CultureInfo.InvariantCulture, out step) || step < 1) return null;
                range = part[..slash];
            }
            int from, to;
            if (range == "*") (from, to) = (min, max == 7 ? 6 : max);
            else
            {
                var dash = range.IndexOf('-');
                if (dash < 0)
                {
                    if (!Value(range, min, max, names, out from)) return null;
                    to = slash >= 0 ? (max == 7 ? 6 : max) : from;
                }
                else if (!Value(range[..dash], min, max, names, out from) || !Value(range[(dash + 1)..], min, max, names, out to) || to < from) return null;
            }
            for (var v = from; v <= to; v += step) set[v] = true;
        }
        return set;
    }

    private static bool Value(string text, int min, int max, string[]? names, out int value)
    {
        if (names is not null && Array.FindIndex(names, n => string.Equals(n, text, StringComparison.OrdinalIgnoreCase)) is >= 0 and var i)
        {
            value = min == 1 ? i + 1 : i;
            return true;
        }
        return int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out value) && value >= min && value <= max;
    }

    /// <summary>
    /// The first time after <paramref name="after"/> the schedule fires, in the given time zone (UTC unless told), or null when it never does within five years. A local time that
    /// does not exist (the hour a clock jumps over) is skipped; one that happens twice counts at its first.
    /// </summary>
    public DateTimeOffset? NextAfter(DateTimeOffset after, TimeZoneInfo? zone = null)
    {
        zone ??= TimeZoneInfo.Utc;
        var local = TimeZoneInfo.ConvertTime(after, zone).DateTime; // unspecified kind, wall-clock
        var day = local.Date;
        for (var d = 0; d <= 366 * 5; d++, day = day.AddDays(1))
        {
            if (!_months[day.Month] || !_days[day.Day] || !_weekdays[(int)day.DayOfWeek]) continue;
            foreach (var hour in Enumerable.Range(0, 24).Where(h => _hours[h]))
            foreach (var minute in Enumerable.Range(0, 60).Where(m => _minutes[m]))
            foreach (var second in Enumerable.Range(0, 60).Where(s => _seconds[s]))
            {
                var candidate = day.AddHours(hour).AddMinutes(minute).AddSeconds(second);
                if (d == 0 && candidate <= local) continue;
                if (zone.IsInvalidTime(candidate)) continue;
                var offset = zone.IsAmbiguousTime(candidate) ? zone.GetAmbiguousTimeOffsets(candidate).Max() : zone.GetUtcOffset(candidate);
                var utc = new DateTimeOffset(candidate, offset).ToUniversalTime();
                if (utc > after) return utc;
            }
        }
        return null;
    }
}
