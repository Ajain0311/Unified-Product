using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace SuperApp.API.DTOs;

public class RideEstimateRequest
{
    [Required]
    [JsonPropertyName("pickupAddress")]
    public string PickupAddress { get; set; } = string.Empty;

    [JsonPropertyName("pickupLatitude")]
    [Required]
    public decimal? PickupLatitude { get; set; }

    [JsonPropertyName("pickupLat")]
    public decimal? PickupLat { set => PickupLatitude = value; }

    [JsonPropertyName("pickupLongitude")]
    [Required]
    public decimal? PickupLongitude { get; set; }

    [JsonPropertyName("pickupLng")]
    public decimal? PickupLng { set => PickupLongitude = value; }

    [Required]
    [JsonPropertyName("dropoffAddress")]
    public string DropoffAddress { get; set; } = string.Empty;

    [JsonPropertyName("destinationAddress")]
    public string DestinationAddress { set => DropoffAddress = value; }

    [JsonPropertyName("dropoffLatitude")]
    [Required]
    public decimal? DropoffLatitude { get; set; }

    [JsonPropertyName("destinationLat")]
    public decimal? DestinationLat { set => DropoffLatitude = value; }

    [JsonPropertyName("dropoffLongitude")]
    [Required]
    public decimal? DropoffLongitude { get; set; }

    [JsonPropertyName("destinationLng")]
    public decimal? DestinationLng { set => DropoffLongitude = value; }

    public List<string> OptionCodes { get; set; } = new();
}

public class RideEstimateResponse
{
    public decimal DistanceKm { get; set; }
    public int EstimatedMinutes { get; set; }
    public string TrafficCondition { get; set; } = "Moderate Traffic";
    public List<VehicleEstimateDto> VehicleOptions { get; set; } = new();
    public List<RideOptionDto> AvailableOptions { get; set; } = new();
}

public class RideOptionDto
{
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public decimal AdditionalAmount { get; set; }
    public bool Enabled { get; set; }
}

public class VehicleEstimateDto
{
    public string VehicleType { get; set; } = string.Empty; // BIKE, AUTO, CAB
    public string Title { get; set; } = string.Empty;
    public string Tag { get; set; } = string.Empty; // FASTEST, VALUE, COMFORT
    public string Subtitle { get; set; } = string.Empty;
    public decimal EstimatedFare { get; set; }
    public int EtaMinutes { get; set; }
    public string IconName { get; set; } = string.Empty;
    public decimal BaseFare { get; set; }
    public decimal DistanceFare { get; set; }
    public decimal TimeFare { get; set; }
    public decimal BookingFee { get; set; }
    public decimal PlatformFee { get; set; }
    public decimal OptionsTotal { get; set; }
    public decimal Tax { get; set; }
    public string FareLabel { get; set; } = "Estimated fare";
}

public class BookRideRequest
{
    [Required]
    public string VehicleType { get; set; } = "BIKE"; // BIKE, AUTO, CAB
    [Required]
    public string PickupAddress { get; set; } = string.Empty;
    [Required]
    public decimal? PickupLatitude { get; set; }
    [Required]
    public decimal? PickupLongitude { get; set; }

    [Required]
    public string DropoffAddress { get; set; } = string.Empty;
    [Required]
    public decimal? DropoffLatitude { get; set; }
    [Required]
    public decimal? DropoffLongitude { get; set; }

    public string PaymentMethod { get; set; } = "CASH";
    public List<string> OptionCodes { get; set; } = new();
}

public class RideDto
{
    public long Id { get; set; }
    public string RideNumber { get; set; } = string.Empty;
    public string VehicleType { get; set; } = string.Empty;
    public string PickupAddress { get; set; } = string.Empty;
    public string DropoffAddress { get; set; } = string.Empty;
    public decimal? DistanceKm { get; set; }
    public decimal EstimatedFare { get; set; }
    public decimal? ActualFare { get; set; }
    public string Status { get; set; } = string.Empty;
    public string? OtpCode { get; set; }
    public string? PaymentMethod { get; set; }
    public string? PaymentStatus { get; set; }
    public DateTime CreatedAt { get; set; }
    /// <summary>Seconds left to find a driver. Null once a driver is assigned or the search has ended.</summary>
    public int? ExpiresInSeconds { get; set; }
    public decimal PickupLatitude { get; set; }
    public decimal PickupLongitude { get; set; }
    public decimal DropoffLatitude { get; set; }
    public decimal DropoffLongitude { get; set; }

    // Driver Details
    public DriverSummaryDto? Driver { get; set; }

    /// <summary>Filled only for the driver who accepted the ride.</summary>
    public string? CustomerName { get; set; }
    /// <inheritdoc cref="CustomerName"/>
    public string? CustomerPhone { get; set; }
}

public class DriverSummaryDto
{
    public long Id { get; set; }
    public string FullName { get; set; } = string.Empty;
    public string Phone { get; set; } = string.Empty;
    public decimal Rating { get; set; }
    public int TotalRides { get; set; }
    public string? VehicleModel { get; set; }
    public string? RegistrationNumber { get; set; }
    public string? VehicleColor { get; set; }
    public decimal? CurrentLatitude { get; set; }
    public decimal? CurrentLongitude { get; set; }
    /// <summary>How old the position above is. Null means unknown, so it must not be shown as live.</summary>
    public int? LocationAgeSeconds { get; set; }
    /// <summary>Set on DriverAssigned events so clients watching multiple rides can filter reliably.</summary>
    public long? RideId { get; set; }
}

public class VerifyRideOtpRequest
{
    [Required]
    public string OtpCode { get; set; } = string.Empty;
}

public class CancelRideRequest
{
    public string? Reason { get; set; }
}

public class RateRideRequest
{
    [Range(1, 5)]
    public int Rating { get; set; } = 5;
    public string? Comment { get; set; }
}
