using Microsoft.EntityFrameworkCore;
using SuperApp.API.Models;
using SuperApp.API.Data;
namespace SuperApp.API.Services;

public static class RideExpiryService
{
    public static readonly TimeSpan ExpiryWindow = TimeSpan.FromMinutes(5);

    public static bool IsExpired(this SuperApp.API.Models.Ride ride, DateTime? now = null)
    {
        var currentTime = now ?? DateTime.UtcNow;
        if (ride.Status == SuperApp.API.Models.RideStatus.Expired)
            return true;

        if (ride.DriverId == null &&
            (ride.Status == SuperApp.API.Models.RideStatus.Requested || ride.Status == SuperApp.API.Models.RideStatus.Searching))
        {
            return ride.CreatedAt < currentTime.Subtract(ExpiryWindow);
        }

        return false;
    }

    /// <summary>Seconds left before an unaccepted request expires; null when nothing is being searched for.</summary>
    public static int? ExpiresInSeconds(this SuperApp.API.Models.Ride ride, DateTime? now = null)
    {
        if (ride.DriverId != null ||
            (ride.Status != SuperApp.API.Models.RideStatus.Requested && ride.Status != SuperApp.API.Models.RideStatus.Searching))
            return null;

        var left = ride.CreatedAt + ExpiryWindow - (now ?? DateTime.UtcNow);
        return (int)Math.Ceiling(Math.Max(0, left.TotalSeconds));
    }

    public static async Task<bool> TryExpireAsync(AppDbContext db, Ride ride, DateTime now, CancellationToken token = default)
    {
        var cutoff = now.Subtract(ExpiryWindow);
        if (db.Database.IsRelational())
        {
            var changed = await db.Rides.Where(r => r.Id == ride.Id && r.DriverId == null &&
                (r.Status == RideStatus.Requested || r.Status == RideStatus.Searching) && r.CreatedAt < cutoff)
                .ExecuteUpdateAsync(u => u.SetProperty(r => r.Status, RideStatus.Expired)
                    .SetProperty(r => r.UpdatedAt, now), token);
            await db.Entry(ride).ReloadAsync(token);
            return changed == 1;
        }
        if (!ride.IsExpired(now) || ride.Status == RideStatus.Expired) return false;
        ride.Status = RideStatus.Expired;
        ride.UpdatedAt = now;
        await db.SaveChangesAsync(token);
        return true;
    }
}
