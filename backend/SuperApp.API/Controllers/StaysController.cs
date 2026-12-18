using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using SuperApp.API.Data;
using SuperApp.API.Models;
using SuperApp.API.Services;

namespace SuperApp.API.Controllers;

[ApiController, Authorize, Route("api/stays")]
public class StaysController(AppDbContext db, PlatformConfigService platform, INotificationService? notifications = null) : ControllerBase
{
    private long UserId => long.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : 0;
    private static DateOnly Today => DateOnly.FromDateTime(DateTime.UtcNow.AddMinutes(330));

    public record Inventory(long OwnerId, [Required, MaxLength(120)] string HotelName,
        [Required, MaxLength(80)] string RoomName, [Required, MaxLength(250)] string Address,
        [Required, MaxLength(80)] string City, [Range(1,20)] int Capacity,
        [Range(1,500)] int InventoryCount, [Range(1,1000000)] decimal NightlyRate);

    [HttpPost("rooms"), Authorize(Roles = RoleNames.Admin)]
    public async Task<IActionResult> CreateRoom(Inventory input)
    {
        if (!await db.Users.AnyAsync(x => x.Id == input.OwnerId && x.IsActive))
            return BadRequest(new { message = "Select an active owner account." });
        var room = new StayRoom { OwnerId = input.OwnerId, HotelName = input.HotelName.Trim(),
            RoomName = input.RoomName.Trim(), Address = input.Address.Trim(), City = input.City.Trim(),
            Inventory = input.InventoryCount, Capacity = input.Capacity, NightlyRate = decimal.Round(input.NightlyRate, 2) };
        db.StayRooms.Add(room);
        await db.SaveChangesAsync();
        return Ok(new { room.Id });
    }

    [HttpGet("rooms"), AllowAnonymous]
    public async Task<IActionResult> Rooms([FromQuery] string? search = null, [FromQuery] int? pageSize = null)
    {
        if (!await platform.IsModuleEnabledAsync("hotels")) return NotFound();
        var query = db.StayRooms.AsNoTracking().Where(r => r.Active);
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLowerInvariant();
            query = query.Where(r => r.HotelName.ToLower().Contains(term) || r.RoomName.ToLower().Contains(term) ||
                r.City.ToLower().Contains(term) || r.Address.ToLower().Contains(term));
        }
        var ordered = query.OrderBy(r => r.City).ThenBy(r => r.HotelName).ThenBy(r => r.Id).AsQueryable();
        if (pageSize.HasValue) ordered = ordered.Take(Math.Clamp(pageSize.Value, 1, 100));
        return Ok(await ordered
            .Select(r => new { r.Id, r.HotelName, r.RoomName, r.City, r.Address, r.Capacity, r.NightlyRate }).ToListAsync());
    }

    // An approved application fixes the property identity. A partner may only
    // choose a room type, capacity, rate and inventory for their own property.
    private IQueryable<RoleApplication> Properties() => db.RoleApplications.AsNoTracking()
        .Where(a => a.UserId == UserId && a.RequestedRole == RoleNames.HotelOwner &&
            a.Status == RoleApplicationStatuses.Approved &&
            db.UserRoles.Any(u => u.UserId == a.UserId && u.Role.Name == RoleNames.HotelOwner &&
                u.Role.IsActive && u.User.IsActive));

    [HttpGet("owner/properties")]
    public async Task<IActionResult> ApprovedProperties()
    {
        if (UserId == 0) return Unauthorized();
        return Ok(await Properties().OrderBy(a => a.HotelName)
            .Select(a => new { a.Id, a.HotelName, a.HotelAddress, a.HotelCity }).ToListAsync());
    }

    public record NewRoom(long ApplicationId, [Required, MaxLength(80)] string RoomName,
        [Range(1,20)] int Capacity, [Range(1,500)] int Inventory, [Range(1,1000000)] decimal NightlyRate);

    [HttpPost("owner/rooms")]
    public Task<IActionResult> AddRoom(NewRoom input) =>
        AssignmentLock.RunAsync<IActionResult>(db, async () =>
        {
            if (UserId == 0) return Unauthorized();
            await using var tx = await AssignmentLock.AcquireAsync(db, $"stay-owner:{UserId}");
            var property = await Properties().SingleOrDefaultAsync(a => a.Id == input.ApplicationId);
            if (property == null) return Forbid();
            var name = input.RoomName.Trim();
            if (await db.StayRooms.AnyAsync(r => r.OwnerId == UserId && r.HotelName == property.HotelName &&
                r.Address == property.HotelAddress && r.City == property.HotelCity && r.RoomName.ToLower() == name.ToLower()))
                return Conflict(new { message = "Room type already exists. Edit its inventory instead." });
            var room = new StayRoom { OwnerId = UserId, HotelName = property.HotelName!,
                City = property.HotelCity!, Address = property.HotelAddress!, RoomName = name,
                Capacity = input.Capacity, Inventory = input.Inventory, NightlyRate = decimal.Round(input.NightlyRate, 2),
                Active = false };
            db.StayRooms.Add(room);
            await db.SaveChangesAsync();
            if (tx != null) await tx.CommitAsync();
            return Ok(new { room.Id });
        });

    [HttpGet("owner/rooms")]
    public async Task<IActionResult> OwnerRooms()
    {
        if (UserId == 0) return Unauthorized();
        return Ok(await db.StayRooms.AsNoTracking().Where(r => r.OwnerId == UserId)
            .OrderBy(r => r.HotelName).ThenBy(r => r.Id)
            .Select(r => new { r.Id, r.HotelName, r.RoomName, r.City, r.Address, r.Capacity, r.Inventory, r.NightlyRate, r.Active }).ToListAsync());
    }

    public record RoomUpdate([Range(1,20)] int Capacity, [Range(1,500)] int Inventory,
        [Range(1,1000000)] decimal NightlyRate, bool Active);

    [HttpPut("owner/rooms/{id:long}")]
    public async Task<IActionResult> UpdateRoom(long id, RoomUpdate input)
    {
        if (UserId == 0) return Unauthorized();
        return await db.Database.CreateExecutionStrategy().ExecuteAsync<IActionResult>(async () =>
        {
            db.ChangeTracker.Clear();
            await using var tx = await db.Database.BeginTransactionAsync();
            var room = await db.StayRooms.FromSqlInterpolated(
                $"SELECT * FROM stay_rooms WHERE id={id} FOR UPDATE").SingleOrDefaultAsync();
            if (room == null || room.OwnerId != UserId) return NotFound();
            if (input.Inventory < room.Inventory || input.Capacity < room.Capacity)
            {
                var upcoming = await db.StayBookings.AsNoTracking().Where(b => b.RoomId == id && b.Departure > Today &&
                    (b.Status == "CONFIRMED" || b.Status == "CHECKED_IN"))
                    .Select(b => new { b.Arrival, b.Departure, b.Guests }).ToListAsync();
                var occupied = 0;
                var changes = upcoming.SelectMany(b => new[] {
                    (Date: b.Arrival < Today ? Today : b.Arrival, Delta: 1), (Date: b.Departure, Delta: -1) });
                if (upcoming.Any(b => b.Guests > input.Capacity) ||
                    changes.OrderBy(c => c.Date).ThenBy(c => c.Delta).Any(c => (occupied += c.Delta) > input.Inventory))
                    return Conflict(new { message = "This change would displace existing guests." });
            }
            room.Inventory = input.Inventory;
            room.Capacity = input.Capacity;
            room.NightlyRate = decimal.Round(input.NightlyRate, 2);
            room.Active = input.Active;
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Ok(new { room.Id });
        });
    }

    [HttpGet("rooms/{id:long}/availability"), AllowAnonymous]
    [EnableRateLimiting("search-policy")]
    public async Task<IActionResult> Availability(long id, DateOnly from, DateOnly to)
    {
        if (!await platform.IsModuleEnabledAsync("hotels")) return NotFound();
        var nights = to.DayNumber - from.DayNumber;
        if (from < Today || nights is < 1 or > 31) return BadRequest(new { message = "Select up to 31 future nights." });
        var room = await db.StayRooms.AsNoTracking().SingleOrDefaultAsync(r => r.Id == id && r.Active);
        if (room == null) return NotFound();
        var occupied = await db.StayBookings.AsNoTracking().Where(b => b.RoomId == id &&
            (b.Status == "CONFIRMED" || b.Status == "CHECKED_IN") && b.Arrival < to && b.Departure > from)
            .Select(b => new { b.Arrival, b.Departure }).ToListAsync();
        return Ok(Enumerable.Range(0, nights).Select(offset => {
            var day = from.AddDays(offset);
            return new { date = day, available = Math.Max(0, room.Inventory - occupied.Count(b => b.Arrival <= day && day < b.Departure)) };
        }));
    }

    public record Request(long RoomId, decimal ExpectedTotal, Guid RequestId, DateOnly Arrival, DateOnly Departure,
        [Range(1,20)] int Guests, [Required, MaxLength(100)] string GuestName);

    [HttpPost("bookings"), EnableRateLimiting("checkout-policy")]
    public async Task<IActionResult> Reserve(Request input)
    {
        if (UserId == 0) return Unauthorized();
        if (!await platform.IsModuleEnabledAsync("hotels")) return NotFound();
        var nights = input.Departure.DayNumber - input.Arrival.DayNumber;
        if (input.Arrival < Today || nights is < 1 or > 30 || input.RequestId == Guid.Empty)
            return BadRequest(new { message = "Select 1 to 30 nights starting today or later." });

        var pendingAlerts = new List<Notification>();
        var result = await db.Database.CreateExecutionStrategy().ExecuteAsync<IActionResult>(async () =>
        {
            pendingAlerts.Clear();
            db.ChangeTracker.Clear();
            await using var tx = await db.Database.BeginTransactionAsync();
            // The lock serializes capacity checks for this room type across API instances.
            await using var requestLock = await AssignmentLock.AcquireAsync(db, $"stay-request:{UserId}:{input.RequestId}");
            var room = await db.StayRooms.FromSqlInterpolated(
                $"SELECT * FROM stay_rooms WHERE id={input.RoomId} FOR UPDATE").SingleOrDefaultAsync();
            var previous = await db.StayBookings.AsNoTracking().SingleOrDefaultAsync(b => b.UserId == UserId && b.RequestId == input.RequestId);
            if (previous != null)
            {
                if (previous.Total != input.ExpectedTotal || previous.RoomId != input.RoomId || previous.Arrival != input.Arrival ||
                    previous.Departure != input.Departure || previous.Guests != input.Guests || previous.GuestName != input.GuestName.Trim())
                    return Conflict(new { message = "This request was used for another stay." });
                return Ok(previous);
            }
            if (room == null || !room.Active || input.Guests > room.Capacity) return BadRequest(new { message = "Room unavailable for this party." });
            if (room.OwnerId == UserId) return BadRequest(new { message = "You cannot reserve your own property." });
            if (room.NightlyRate * nights != input.ExpectedTotal)
                return Conflict(new { message = "The price changed. Refresh and review the new total." });
            var occupied = await db.StayBookings.AsNoTracking().Where(b => b.RoomId == input.RoomId &&
                (b.Status == "CONFIRMED" || b.Status == "CHECKED_IN") &&
                b.Arrival < input.Departure && b.Departure > input.Arrival)
                .Select(b => new { b.Arrival, b.Departure }).ToListAsync();
            for (var day = input.Arrival; day < input.Departure; day = day.AddDays(1))
                if (occupied.Count(b => b.Arrival <= day && day < b.Departure) >= room.Inventory)
                    return Conflict(new { message = "Sold out for one or more selected nights." });
            var stay = new StayBooking { UserId = UserId, RoomId = room.Id, RequestId = input.RequestId,
                Arrival = input.Arrival, Departure = input.Departure, Guests = input.Guests,
                GuestName = input.GuestName.Trim(), Total = room.NightlyRate * nights };
            db.StayBookings.Add(stay);
            await db.SaveChangesAsync();
            pendingAlerts.Add(new Notification { UserId = room.OwnerId, Title = "New hotel booking — please check!",
                Body = $"A new reservation for {room.HotelName} is confirmed.", Type = "HOTEL_REQUEST", ReferenceId = stay.Id.ToString() });
            pendingAlerts.Add(new Notification { UserId = stay.UserId, Title = "Hotel booking confirmed",
                Body = $"Your booking at {room.HotelName} is confirmed.", Type = "HOTEL_BOOKING", ReferenceId = stay.Id.ToString() });
            db.Notifications.AddRange(pendingAlerts);
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Ok(stay);
        });
        if (result is OkObjectResult && notifications != null)
            foreach (var alert in pendingAlerts)
                try { await notifications.SendSavedNotificationAsync(alert); }
                catch { /* Booking remains confirmed. */ }
        return result;
    }

    [HttpGet("bookings")]
    public async Task<IActionResult> History(bool owner = false)
    {
        if (UserId == 0) return Unauthorized();
        return Ok(await (from b in db.StayBookings join r in db.StayRooms on b.RoomId equals r.Id
            where owner ? r.OwnerId == UserId : b.UserId == UserId
            orderby b.Id descending
            select new { b.Id, b.Status, b.Arrival, b.Departure, b.Total, b.Guests, b.GuestName,
                r.HotelName, r.RoomName, r.Address, r.City }).ToListAsync());
    }

    [HttpPost("bookings/{id:long}/{actionName}")]
    public async Task<IActionResult> Change(long id, string actionName)
    {
        if (UserId == 0) return Unauthorized();
        var stays = db.StayBookings.Where(b => b.Id == id);
        var today = Today;
        if (actionName == "cancel")
            stays = stays.Where(b => b.UserId == UserId && b.Status == "CONFIRMED" && today <= b.Arrival);
        else
        {
            stays = stays.Where(b => db.StayRooms.Any(r => r.Id == b.RoomId && r.OwnerId == UserId));
            if (actionName == "check-in")
                stays = stays.Where(b => b.Status == "CONFIRMED" && b.Arrival <= today && today < b.Departure);
            else if (actionName == "owner-cancel")
                stays = stays.Where(b => b.Status == "CONFIRMED");
            else if (actionName == "complete")
                stays = stays.Where(b => b.Status == "CHECKED_IN");
            else return BadRequest();
        }
        var status = actionName switch { "cancel" or "owner-cancel" => "CANCELLED", "check-in" => "CHECKED_IN", _ => "COMPLETED" };
        var changed = await stays.ExecuteUpdateAsync(s => s.SetProperty(b => b.Status, status));
        if (changed == 0) return Conflict(new { message = "Action unavailable. Refresh your stays." });
        if (notifications != null)
        {
            try
            {
                var booking = await (from b in db.StayBookings join r in db.StayRooms on b.RoomId equals r.Id
                    where b.Id == id select new { b.UserId, r.OwnerId, r.HotelName }).SingleAsync();
                var recipient = actionName == "cancel" ? booking.OwnerId : booking.UserId;
                await notifications.SendPushNotificationAsync(recipient, "Hotel booking updated",
                    $"Booking at {booking.HotelName}: {status.Replace('_', ' ').ToLowerInvariant()}.",
                    actionName == "cancel" ? "HOTEL_REQUEST" : "HOTEL_BOOKING", id.ToString());
            }
            catch { /* Stay update remains committed. */ }
        }
        return Ok(new { status });
    }
}
