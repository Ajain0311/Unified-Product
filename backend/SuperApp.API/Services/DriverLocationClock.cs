using System.Collections.Concurrent;

namespace SuperApp.API.Services;

/// <summary>
/// Remembers when each driver last sent a GPS position, so an app can tell a live position from one
/// stored hours ago. Driver.UpdatedAt cannot answer that: going online or finishing a ride moves it too.
/// Held in memory, so after a restart the age is unknown (null) until the driver reports again.
/// </summary>
public static class DriverLocationClock
{
    private static readonly ConcurrentDictionary<long, DateTime> LastReportedAt = new();

    public static void Touch(long driverId) => LastReportedAt[driverId] = DateTime.UtcNow;

    public static int? AgeSeconds(long driverId) =>
        LastReportedAt.TryGetValue(driverId, out var reportedAt)
            ? (int)Math.Max(0, (DateTime.UtcNow - reportedAt).TotalSeconds)
            : null;
}
