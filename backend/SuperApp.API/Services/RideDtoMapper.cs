using SuperApp.API.DTOs;
using SuperApp.API.Models;

namespace SuperApp.API.Services;

/// <summary>
/// The only place that turns a ride into its API shape. Hand-written copies used to leave the
/// coordinates out, which reached the apps as 0,0 and put the map in the wrong city.
/// </summary>
public static class RideDtoMapper
{
    /// <param name="includeStartCode">True only for the passenger: the driver must hear the code from them.</param>
    /// <param name="passenger">Set only for the driver who accepted the ride, so they can call.</param>
    public static RideDto ToDto(this Ride ride, bool includeStartCode, DriverSummaryDto? driver = null, User? passenger = null) => new()
    {
        Id = ride.Id,
        RideNumber = ride.RideNumber,
        VehicleType = ride.VehicleType,
        PickupAddress = ride.PickupAddress,
        PickupLatitude = ride.PickupLatitude,
        PickupLongitude = ride.PickupLongitude,
        DropoffAddress = ride.DropoffAddress,
        DropoffLatitude = ride.DropoffLatitude,
        DropoffLongitude = ride.DropoffLongitude,
        DistanceKm = ride.DistanceKm,
        EstimatedFare = ride.EstimatedFare,
        ActualFare = ride.ActualFare,
        Status = ride.Status,
        OtpCode = includeStartCode ? ride.OtpCode : null,
        PaymentMethod = ride.PaymentMethod,
        PaymentStatus = ride.PaymentStatus,
        CreatedAt = ride.CreatedAt,
        ExpiresInSeconds = ride.ExpiresInSeconds(),
        Driver = driver,
        CustomerName = passenger?.FullName,
        CustomerPhone = passenger?.MobileNumber
    };

    public static DriverSummaryDto ToRideSummary(this Driver driver, Vehicle? vehicle) => new()
    {
        Id = driver.Id,
        FullName = driver.User?.FullName ?? "Driver",
        Phone = driver.User?.MobileNumber ?? string.Empty,
        Rating = driver.Rating,
        TotalRides = driver.TotalRides,
        VehicleModel = vehicle != null ? $"{vehicle.Make} {vehicle.Model}" : "Vehicle",
        RegistrationNumber = vehicle?.RegistrationNumber ?? string.Empty,
        VehicleColor = vehicle?.Color ?? string.Empty,
        CurrentLatitude = driver.CurrentLatitude,
        CurrentLongitude = driver.CurrentLongitude,
        LocationAgeSeconds = DriverLocationClock.AgeSeconds(driver.Id)
    };

    /// <summary>Event sent to the drivers pool when a ride needs a driver.</summary>
    public static object ToRideRequestedEvent(this Ride ride) => new
    {
        id = ride.Id,
        rideNumber = ride.RideNumber,
        vehicleType = ride.VehicleType,
        pickupAddress = ride.PickupAddress,
        pickupLatitude = ride.PickupLatitude,
        pickupLongitude = ride.PickupLongitude,
        dropoffAddress = ride.DropoffAddress,
        dropoffLatitude = ride.DropoffLatitude,
        dropoffLongitude = ride.DropoffLongitude,
        distanceKm = ride.DistanceKm,
        fare = ride.EstimatedFare,
        status = ride.Status,
        createdAt = ride.CreatedAt
    };
}
