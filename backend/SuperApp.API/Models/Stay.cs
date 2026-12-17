using System.ComponentModel.DataAnnotations.Schema;

namespace SuperApp.API.Models;

[Table("stay_rooms")]
public class StayRoom
{
    public long Id { get; set; }
    public long OwnerId { get; set; }
    public string HotelName { get; set; } = "";
    public string RoomName { get; set; } = "";
    public string Address { get; set; } = "";
    public string City { get; set; } = "";
    public int Capacity { get; set; }
    public int Inventory { get; set; }
    public decimal NightlyRate { get; set; }
    public bool Active { get; set; } = true;
}

[Table("stay_bookings")]
public class StayBooking
{
    public long Id { get; set; }
    public long RoomId { get; set; }
    public long UserId { get; set; }
    public Guid RequestId { get; set; }
    public DateOnly Arrival { get; set; }
    public DateOnly Departure { get; set; }
    public int Guests { get; set; }
    public string GuestName { get; set; } = "";
    public decimal Total { get; set; }
    public string Status { get; set; } = "CONFIRMED";
}
