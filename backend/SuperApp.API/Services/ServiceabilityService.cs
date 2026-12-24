using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using SuperApp.API.Data;

namespace SuperApp.API.Services;

public sealed record RestaurantDeliveryCoverage(
    double? Latitude,
    double? Longitude,
    double RadiusKm);

public enum ServiceabilityFailure
{
    None,
    InvalidCoordinates,
    InvalidCoverageConfiguration,
    FoodOutsideCoverage,
}

public sealed record ServiceabilityResult(bool IsServiceable, ServiceabilityFailure Failure)
{
    public static ServiceabilityResult Allowed() => new(true, ServiceabilityFailure.None);
    public static ServiceabilityResult Rejected(ServiceabilityFailure failure) => new(false, failure);
}

/// <summary>
/// Rides and food orders have no service area: every valid place is accepted, at any distance.
/// The only limit left is a delivery radius an admin sets for a single restaurant.
/// </summary>
public static class ServiceabilityService
{
    private const double EarthRadiusKm = 6371.0;

    public static ServiceabilityResult CheckFoodDelivery(
        double? latitude,
        double? longitude,
        RestaurantDeliveryCoverage? restaurantCoverage = null)
    {
        if (!AreValidCoordinates(latitude, longitude))
            return ServiceabilityResult.Rejected(ServiceabilityFailure.InvalidCoordinates);

        if (restaurantCoverage is null)
            return ServiceabilityResult.Allowed();

        if (!AreValidCoordinates(restaurantCoverage.Latitude, restaurantCoverage.Longitude) ||
            !double.IsFinite(restaurantCoverage.RadiusKm) || restaurantCoverage.RadiusKm <= 0)
        {
            return ServiceabilityResult.Rejected(ServiceabilityFailure.InvalidCoverageConfiguration);
        }

        return DistanceKm(latitude!.Value, longitude!.Value,
                restaurantCoverage.Latitude!.Value, restaurantCoverage.Longitude!.Value) <= restaurantCoverage.RadiusKm
            ? ServiceabilityResult.Allowed()
            : ServiceabilityResult.Rejected(ServiceabilityFailure.FoodOutsideCoverage);
    }

    public static bool AreValidCoordinates(double? latitude, double? longitude) =>
        latitude.HasValue && longitude.HasValue &&
        double.IsFinite(latitude.Value) && double.IsFinite(longitude.Value) &&
        latitude.Value is >= -90 and <= 90 && longitude.Value is >= -180 and <= 180;

    public static double DistanceKm(double lat1, double lon1, double lat2, double lon2)
    {
        var dLat = DegreesToRadians(lat2 - lat1);
        var dLon = DegreesToRadians(lon2 - lon1);
        var rLat1 = DegreesToRadians(lat1);
        var rLat2 = DegreesToRadians(lat2);
        var a = Math.Sin(dLat / 2) * Math.Sin(dLat / 2) +
                Math.Sin(dLon / 2) * Math.Sin(dLon / 2) * Math.Cos(rLat1) * Math.Cos(rLat2);
        return EarthRadiusKm * 2 * Math.Atan2(Math.Sqrt(a), Math.Sqrt(1 - a));
    }

    private static double DegreesToRadians(double degrees) => degrees * Math.PI / 180.0;
}

/// <summary>How recent and how exact a GPS position must be before it is used as a pickup.</summary>
public sealed record BookingGpsPolicy(double MaxCachedAgeSeconds, double MaxAccuracyMeters);

/// <summary>Loads the GPS rules from AppSettings over the defaults in appsettings.json.</summary>
public sealed class BookingGpsPolicyProvider(AppDbContext db, IConfiguration configuration, IMemoryCache cache)
{
    private static readonly TimeSpan CacheLifetime = TimeSpan.FromSeconds(30);
    private const string CacheKey = "booking-gps-policy-v1";
    private const string MaxAgeKey = "gps_max_cached_age_seconds";
    private const string MaxAccuracyKey = "gps_max_accuracy_meters";

    public async Task<BookingGpsPolicy> GetPolicyAsync(CancellationToken cancellationToken = default)
    {
        if (cache.TryGetValue(CacheKey, out BookingGpsPolicy? cached) && cached is not null)
            return cached;

        var configured = configuration.GetSection("BusinessConfiguration:Serviceability");
        var rows = await db.AppSettings.AsNoTracking()
            .Where(setting => setting.SettingKey == MaxAgeKey || setting.SettingKey == MaxAccuracyKey)
            .ToDictionaryAsync(setting => setting.SettingKey, setting => setting.SettingValue, cancellationToken);

        double Read(string key, double fallback) =>
            rows.TryGetValue(key, out var value) && TryReadNumber(value, out var number) ? number : fallback;

        var policy = new BookingGpsPolicy(
            Read(MaxAgeKey, configured.GetValue<double?>("GpsMaxCachedAgeSeconds") ?? 60),
            Read(MaxAccuracyKey, configured.GetValue<double?>("GpsMaxAccuracyMeters") ?? 50));
        cache.Set(CacheKey, policy, CacheLifetime);
        return policy;
    }

    public void Invalidate() => cache.Remove(CacheKey);

    public static string? ValidateSetting(string key, string? value)
    {
        (double Min, double Max)? range = key switch
        {
            MaxAgeKey => (1, 300),
            MaxAccuracyKey => (1, 500),
            _ => null
        };
        if (range is null) return null;
        return TryReadNumber(value, out var number) && number >= range.Value.Min && number <= range.Value.Max
            ? null
            : $"{key} must be a finite number between {range.Value.Min} and {range.Value.Max}.";
    }

    private static bool TryReadNumber(string? value, out double number) =>
        double.TryParse(value, System.Globalization.NumberStyles.Float,
            System.Globalization.CultureInfo.InvariantCulture, out number) && double.IsFinite(number);
}
