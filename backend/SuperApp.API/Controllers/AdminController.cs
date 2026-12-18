using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SuperApp.API.Data;
using SuperApp.API.DTOs;
using SuperApp.API.Models;
using SuperApp.API.Services;

namespace SuperApp.API.Controllers;

[Authorize(Roles = $"{RoleNames.Admin},{RoleNames.MasterAdmin}")]
[ApiController]
[Route("api/[controller]")]
public class AdminController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly INotificationService? _notificationService;
    private readonly RoleApplicationService _roleApplications;

    public AdminController(
        AppDbContext db,
        INotificationService? notificationService = null,
        RoleApplicationService? roleApplications = null)
    {
        _db = db;
        _notificationService = notificationService;
        _roleApplications = roleApplications ?? new RoleApplicationService(db);
    }
    /// <summary>
    /// Global Platform Overview KPIs and real-time statistics
    /// </summary>
    [HttpGet("payments")]
    public async Task<IActionResult> PaymentHistory([FromQuery] string? module, [FromQuery] string? status, [FromQuery] long? beforeId, CancellationToken ct)
    {
        var query = _db.Payments.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(module)) query = query.Where(p => p.Module == module.Trim().ToUpperInvariant());
        if (!string.IsNullOrWhiteSpace(status)) query = query.Where(p => p.Status == status.Trim().ToUpperInvariant());
        if (beforeId.HasValue) query = query.Where(p => p.Id < beforeId);
        var rows = await query.OrderByDescending(p => p.Id).Take(50)
            .Select(p => new { p.Id, p.Module, p.OrderId, p.Amount, p.Status, p.PaymentMethod, p.TransactionId, p.CreatedAt }).ToListAsync(ct);
        return Ok(new { success = true, data = rows });
    }

    [HttpGet("reconciliation")]
    public async Task<IActionResult> Reconciliation(CancellationToken ct)
    {
        var ledger = await _db.HotelCommissionLedgers.AsNoTracking()
            .GroupBy(x => x.Status)
            .Select(g => new { status = g.Key, orders = g.Count(),
                commissions = g.Sum(x => x.CommissionAmount), vendorNet = g.Sum(x => x.NetHotelProceeds) })
            .ToListAsync(ct);
        var food = _db.FoodOrders.Where(x => (x.PaymentStatus == "REFUND_PENDING" || x.PaymentStatus == "REFUND_DUE") ||
            (x.Status == OrderStatus.Cancelled && x.PaymentStatus == "PAID"))
            .Select(x => new { module = "Food", reference = x.OrderNumber, paymentStatus = x.PaymentStatus,
                gross = (decimal?)x.GrandTotal });
        var rides = _db.Rides.Where(x => (x.PaymentStatus == "REFUND_PENDING" || x.PaymentStatus == "REFUND_DUE") ||
            (x.Status == RideStatus.Cancelled && x.PaymentStatus == "PAID"))
            .Select(x => new { module = "Ride", reference = x.RideNumber, paymentStatus = x.PaymentStatus ?? "UNKNOWN",
                gross = (decimal?)x.ActualFare });
        var refunds = (await food.ToListAsync(ct)).Concat(await rides.ToListAsync(ct)).OrderBy(x => x.reference);
        var bazaar = await _db.MarketplaceCommissionLedgers.AsNoTracking()
            .GroupBy(x => x.Status)
            .Select(g => new { status = g.Key, listings = g.Count(), gross = g.Sum(x => x.SoldPrice),
                commissions = g.Sum(x => x.CommissionAmount), sellerNet = g.Sum(x => x.NetSellerProceeds) })
            .ToListAsync(ct);
        return Ok(new { success = true, data = new { ledger, bazaar, refunds } });
    }

    [HttpGet("dashboard")]
    public async Task<ActionResult<ApiResponse<AdminDashboardDto>>> GetDashboard()
    {
        var totalUsers = await _db.Users.CountAsync();
        var activeDrivers = await _db.Drivers.CountAsync(d => d.IsActive && d.IsVerified);
        var totalRestaurants = await _db.Restaurants.CountAsync(r => r.IsActive);
        var totalFoodOrders = await _db.FoodOrders.CountAsync();
        var totalRides = await _db.Rides.CountAsync();
        var activeListings = await _db.MarketplaceListings.CountAsync(l => l.IsActive && l.Status == ListingStatus.Active);
        var pendingRoleApplications = await _db.RoleApplications.CountAsync(a => a.Status == RoleApplicationStatuses.Pending);

        var foodSales = await _db.FoodOrders.Where(o => o.Status == OrderStatus.Delivered).SumAsync(o => (decimal?)o.GrandTotal) ?? 0;
        var rideFares = await _db.Rides.Where(r => r.Status == RideStatus.Completed).SumAsync(r => (decimal?)r.ActualFare) ?? 0;

        // Recorded commission only; estimated ride revenue is not a ledger balance.
        var ledgerCommission = await _db.HotelCommissionLedgers
            .Where(l => l.Status == "PENDING" || l.Status == "SETTLED")
            .SumAsync(l => (decimal?)l.CommissionAmount) ?? 0;
        var marketplaceCommission = await _db.MarketplaceCommissionLedgers
            .Where(l => l.Status == "PENDING" || l.Status == "SETTLED")
            .SumAsync(l => (decimal?)l.CommissionAmount) ?? 0;
        decimal platformCommission = ledgerCommission + marketplaceCommission;

        var recentActivities = new List<RecentActivityDto>();

        var recentFoodOrders = await _db.FoodOrders
            .Include(o => o.Restaurant)
            .OrderByDescending(o => o.CreatedAt)
            .Take(5)
            .ToListAsync();

        foreach (var fo in recentFoodOrders)
        {
            recentActivities.Add(new RecentActivityDto
            {
                Id = $"FO-{fo.Id}",
                Module = "FOOD",
                Description = $"Food order #{fo.OrderNumber} ({fo.Restaurant?.Name ?? "Restaurant"})",
                Amount = fo.GrandTotal,
                Status = fo.Status,
                Timestamp = fo.CreatedAt
            });
        }

        var recentRides = await _db.Rides
            .OrderByDescending(r => r.CreatedAt)
            .Take(5)
            .ToListAsync();

        foreach (var r in recentRides)
        {
            recentActivities.Add(new RecentActivityDto
            {
                Id = $"RD-{r.Id}",
                Module = "RIDE",
                Description = $"{r.VehicleType} ride {r.RideNumber}",
                Amount = r.ActualFare ?? r.EstimatedFare,
                Status = r.Status,
                Timestamp = r.CreatedAt
            });
        }

        recentActivities = recentActivities.OrderByDescending(a => a.Timestamp).Take(10).ToList();

        var result = new AdminDashboardDto
        {
            TotalUsers = totalUsers,
            ActiveDrivers = activeDrivers,
            TotalRestaurants = totalRestaurants,
            TotalFoodOrders = totalFoodOrders,
            TotalRides = totalRides,
            ActiveListings = activeListings,
            PendingRoleApplications = pendingRoleApplications,
            GrossFoodSales = foodSales,
            GrossRideFares = rideFares,
            PlatformRevenue = platformCommission,
            RecentActivities = recentActivities
        };

        return Ok(ApiResponse<AdminDashboardDto>.Ok(result));
    }

    /// <summary>
    /// User Accounts Management with role filtering and search
    /// </summary>
    [HttpGet("users")]
    public async Task<ActionResult<ApiResponse<PagedResult<AdminUserDto>>>> GetUsers(
        [FromQuery] string? search,
        [FromQuery] string? role,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 20)
    {
        var query = _db.Users
            .Include(u => u.UserRoles)
                .ThenInclude(ur => ur.Role)
            .AsQueryable();

        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            var digits = new string(term.Where(char.IsDigit).ToArray());
            long parsedId = 0;
            var hasId = long.TryParse(digits, out parsedId) && digits.Length > 0 && digits.Length < 12;
            query = query.Where(u =>
                u.MobileNumber.Contains(term)
                || (digits.Length >= 4 && u.MobileNumber.Contains(digits))
                || (u.FullName != null && u.FullName.Contains(term))
                || (u.Email != null && u.Email.Contains(term))
                || (hasId && u.Id == parsedId));
        }

        if (!string.IsNullOrWhiteSpace(role))
        {
            query = query.Where(u => u.UserRoles.Any(ur => ur.Role.Name == role));
        }

        var totalCount = await query.CountAsync();

        var users = await query
            .OrderByDescending(u => u.CreatedAt)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(u => new AdminUserDto
            {
                Id = u.Id,
                MobileNumber = u.MobileNumber,
                FullName = u.FullName,
                Email = u.Email,
                IsActive = u.IsActive,
                CreatedAt = u.CreatedAt,
                Roles = u.UserRoles.Select(ur => ur.Role.Name).ToList()
            })
            .ToListAsync();

        return Ok(ApiResponse<PagedResult<AdminUserDto>>.Ok(new PagedResult<AdminUserDto>
        {
            Items = users,
            TotalCount = totalCount,
            Page = page,
            PageSize = pageSize
        }));
    }

    /// <summary>
    /// User Action Endpoint: STATUS (activate/suspend), ROLE (add/remove)
    /// </summary>
    [HttpPost("users")]
    public async Task<ActionResult<ApiResponse>> ManageUser([FromBody] AdminUserActionRequest request)
    {
        var currentAdminIdClaim = User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        long.TryParse(currentAdminIdClaim, out var currentAdminId);

        if (currentAdminId > 0 && request.UserId == currentAdminId)
        {
            if (string.Equals(request.Action, "ROLE", StringComparison.OrdinalIgnoreCase) &&
                string.Equals(request.RoleName?.Trim(), RoleNames.Admin, StringComparison.OrdinalIgnoreCase))
            {
                // Verify if caller still genuinely has active Admin role in DB
                var callerAdminRole = await _db.UserRoles
                    .Include(ur => ur.Role)
                    .AnyAsync(ur => ur.UserId == currentAdminId && ur.Role.Name == RoleNames.Admin);

                if (!callerAdminRole)
                {
                    return Forbid();
                }
            }
        }
        var user = await _db.Users.Include(u => u.UserRoles).FirstOrDefaultAsync(u => u.Id == request.UserId);
        if (user == null)
            return NotFound(ApiResponse.Fail("User not found"));

        switch (request.Action?.ToUpperInvariant())
        {
            case "STATUS":
                if (!request.IsActive.HasValue)
                    return BadRequest(ApiResponse.Fail("IsActive flag is required"));
                user.IsActive = request.IsActive.Value;
                user.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok($"User account status set to {(user.IsActive ? "ACTIVE" : "SUSPENDED")}"));

            case "ROLE":
            case "REMOVE_ROLE":
                if (string.IsNullOrWhiteSpace(request.RoleName))
                    return BadRequest(ApiResponse.Fail("RoleName is required"));

                if (string.Equals(request.RoleName.Trim(), RoleNames.MasterAdmin, StringComparison.OrdinalIgnoreCase))
                    return BadRequest(ApiResponse.Fail("MASTER_ADMIN privileges cannot be granted or revoked via the standard Admin portal."));

                var role = await _db.Roles.FirstOrDefaultAsync(r => r.Name == request.RoleName.Trim().ToUpperInvariant());
                if (role == null)
                    return BadRequest(ApiResponse.Fail($"Role '{request.RoleName}' does not exist"));

                var existingRole = user.UserRoles.FirstOrDefault(ur => ur.RoleId == role.Id);
                if (string.Equals(request.Action, "REMOVE_ROLE", StringComparison.OrdinalIgnoreCase))
                {
                    if (role.Name == RoleNames.Customer)
                        return BadRequest(ApiResponse.Fail("Customer access stays on the account"));

                    if (role.Name == RoleNames.Admin && existingRole != null)
                    {
                        var adminRoleObj = await _db.Roles.FirstOrDefaultAsync(r => r.Name == RoleNames.Admin);
                        if (adminRoleObj != null)
                        {
                            var totalAdmins = await _db.UserRoles.CountAsync(ur => ur.RoleId == adminRoleObj.Id && ur.User.IsActive);
                            if (totalAdmins <= 1)
                            {
                                return BadRequest(ApiResponse.Fail("Cannot remove the last active administrator account"));
                            }
                        }
                    }

                    if (existingRole != null)
                    {
                        _db.UserRoles.Remove(existingRole);
                        if (role.Name == RoleNames.RestaurantOwner)
                        {
                            var restMappings = await _db.RestaurantUsers.Where(ru => ru.UserId == user.Id).ToListAsync();
                            foreach (var rm in restMappings)
                            {
                                rm.IsActive = false;
                                // rm updated
                            }
                        }
                        if (role.Name == RoleNames.Admin)
                        {
                            user.PasswordHash = null;
                        }
                        await _db.SaveChangesAsync();
                        return Ok(ApiResponse.Ok($"Removed role {role.Name} from user #{user.Id}"));
                    }
                    return Ok(ApiResponse.Ok($"User #{user.Id} does not have role {role.Name}"));
                }
                else
                {
                    if (existingRole == null)
                    {
                        _db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = role.Id, CreatedAt = DateTime.UtcNow });
                    }

                    if (role.Name == RoleNames.Admin && !string.IsNullOrWhiteSpace(request.AdminPassword))
                    {
                        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.AdminPassword.Trim());
                        user.UpdatedAt = DateTime.UtcNow;
                    }
                    
                    // Provision Driver profile & vehicle if assigning DRIVER
                    if (role.Name == RoleNames.Driver)
                    {
                        var driver = await _db.Drivers.FirstOrDefaultAsync(d => d.UserId == user.Id);
                        if (driver == null)
                        {
                            driver = new Driver
                            {
                                UserId = user.Id,
                                IsOnline = false,
                                Rating = 5.0m,
                                TotalRides = 0,
                                IsVerified = true,
                                CreatedAt = DateTime.UtcNow
                            };
                            _db.Drivers.Add(driver);
                            await _db.SaveChangesAsync();

                            var vehicle = new Vehicle
                            {
                                DriverId = driver.Id,
                                Type = VehicleTypes.Bike,
                                Make = "Hero",
                                Model = "Splendor Plus",
                                RegistrationNumber = $"DL {Random.Shared.Next(1, 99):D2} AB {Random.Shared.Next(1000, 9999)}",
                                Color = "Black",
                                IsActive = true,
                                CreatedAt = DateTime.UtcNow
                            };
                            _db.Vehicles.Add(vehicle);
                        }
                    }

                    // Provision RestaurantUser mapping if assigning RESTAURANT_OWNER
                    if (role.Name == RoleNames.RestaurantOwner)
                    {
                        Restaurant? targetRestaurant = null;
                        if (request.RestaurantId.HasValue && request.RestaurantId.Value > 0)
                        {
                            targetRestaurant = await _db.Restaurants.FirstOrDefaultAsync(r => r.Id == request.RestaurantId.Value && r.IsActive);
                            if (targetRestaurant == null)
                                return BadRequest(ApiResponse.Fail("Specified restaurant does not exist or is inactive."));
                        }
                        else
                        {
                            // Reuse an existing active mapping, otherwise auto-create a placeholder restaurant
                            var existingMapping = await _db.RestaurantUsers
                                .Include(ru => ru.Restaurant)
                                .FirstOrDefaultAsync(ru => ru.UserId == user.Id && ru.IsActive && ru.Restaurant != null && ru.Restaurant.IsActive);
                            if (existingMapping?.Restaurant != null)
                            {
                                targetRestaurant = existingMapping.Restaurant;
                            }
                            else
                            {
                                targetRestaurant = new Restaurant
                                {
                                    Name = string.IsNullOrWhiteSpace(user.FullName)
                                        ? $"Hotel {user.MobileNumber}"
                                        : $"{user.FullName.Trim()}'s Kitchen",
                                    Description = "Pending menu setup",
                                    Phone = user.MobileNumber,
                                    City = "DEFAULT",
                                    AddressLine = "Update address in restaurant settings",
                                    MinOrderAmount = 100,
                                    DeliveryFee = 30,
                                    AvgDeliveryTimeMinutes = 35,
                                    IsActive = true,
                                    IsFeatured = false,
                                    CreatedAt = DateTime.UtcNow
                                };
                                _db.Restaurants.Add(targetRestaurant);
                                await _db.SaveChangesAsync();
                            }
                        }

                        var restMapping = await _db.RestaurantUsers.FirstOrDefaultAsync(ru => ru.UserId == user.Id && ru.RestaurantId == targetRestaurant.Id);
                        if (restMapping == null)
                        {
                            _db.RestaurantUsers.Add(new RestaurantUser
                            {
                                UserId = user.Id,
                                RestaurantId = targetRestaurant.Id,
                                IsActive = true,
                                CreatedAt = DateTime.UtcNow
                            });
                        }
                        else
                        {
                            restMapping.IsActive = true;
                        }
                    }

                    await _db.SaveChangesAsync();
                    return Ok(ApiResponse.Ok($"Assigned role {role.Name} to user #{user.Id}"));
                }

            default:
                return BadRequest(ApiResponse.Fail($"Unknown user action '{request.Action}'. Use STATUS, ROLE, or REMOVE_ROLE."));
        }
    }

    /// <summary>
    /// Link an existing customer to restaurant, captain, or bazaar seller profiles.
    /// Customer access is always kept.
    /// </summary>
    [HttpPost("users/assign")]
    public async Task<ActionResult<ApiResponse<AdminUserDto>>> AssignProfiles([FromBody] AdminAssignProfileRequest request)
    {
        User? user = null;
        if (request.UserId > 0)
        {
            user = await _db.Users.Include(u => u.UserRoles).FirstOrDefaultAsync(u => u.Id == request.UserId);
        }

        if (user == null && !string.IsNullOrWhiteSpace(request.MobileNumber))
        {
            var cleanMobile = BigBSmsService.NormalizeMobileNumber(request.MobileNumber);
            user = await _db.Users.Include(u => u.UserRoles)
                .FirstOrDefaultAsync(u => u.MobileNumber == request.MobileNumber.Trim() || u.MobileNumber == cleanMobile);
        }

        if (user == null)
            return NotFound(ApiResponse<AdminUserDto>.Fail("User not found"));

        if (!string.IsNullOrWhiteSpace(request.FullName) && string.IsNullOrWhiteSpace(user.FullName))
        {
            user.FullName = request.FullName.Trim();
        }

        var wanted = request.Roles
            .Where(r => !string.IsNullOrWhiteSpace(r))
            .Select(r => r.Trim().ToUpperInvariant())
            .Distinct()
            .ToList();

        if (!string.IsNullOrWhiteSpace(request.Role))
        {
            var singleRole = request.Role.Trim().ToUpperInvariant();
            if (!wanted.Contains(singleRole))
                wanted.Add(singleRole);
        }

        if (!wanted.Contains(RoleNames.Customer))
            wanted.Add(RoleNames.Customer);

        if (wanted.Contains(RoleNames.MasterAdmin))
            return BadRequest(ApiResponse<AdminUserDto>.Fail("MASTER_ADMIN role cannot be assigned via the standard Admin portal."));

        var known = await _db.Roles.ToListAsync();
        foreach (var name in wanted)
        {
            var role = known.FirstOrDefault(r => r.Name == name);
            if (role == null)
                return BadRequest(ApiResponse<AdminUserDto>.Fail($"Role '{name}' does not exist"));
            if (user.UserRoles.All(ur => ur.RoleId != role.Id))
                _db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = role.Id, CreatedAt = DateTime.UtcNow });
        }

        if (!string.IsNullOrWhiteSpace(request.AdminPassword))
        {
            user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.AdminPassword.Trim());
            user.UpdatedAt = DateTime.UtcNow;
        }

        if (wanted.Contains(RoleNames.RestaurantOwner))
        {
            if (string.IsNullOrWhiteSpace(request.RestaurantName))
                return BadRequest(ApiResponse<AdminUserDto>.Fail("Restaurant name is required"));
            var restaurant = new Restaurant
            {
                Name = request.RestaurantName.Trim(),
                Description = request.Cuisine?.Trim(),
                Phone = string.IsNullOrWhiteSpace(request.Phone) ? user.MobileNumber : request.Phone.Trim(),
                AddressLine = request.Address?.Trim(),
                City = string.IsNullOrWhiteSpace(request.City) ? null : request.City.Trim(),
                Latitude = request.Latitude,
                Longitude = request.Longitude,
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            };
            _db.Restaurants.Add(restaurant);
            await _db.SaveChangesAsync();
            var link = await _db.RestaurantUsers.FirstOrDefaultAsync(ru => ru.UserId == user.Id);
            if (link == null)
            {
                _db.RestaurantUsers.Add(new RestaurantUser
                {
                    UserId = user.Id,
                    RestaurantId = restaurant.Id,
                    IsActive = true,
                    CreatedAt = DateTime.UtcNow
                });
            }
            else
            {
                link.RestaurantId = restaurant.Id;
                link.IsActive = true;
            }
        }

        if (wanted.Contains(RoleNames.Driver))
        {
            var driver = await _db.Drivers.FirstOrDefaultAsync(d => d.UserId == user.Id);
            if (driver == null)
            {
                driver = new Driver
                {
                    UserId = user.Id,
                    LicenseNumber = request.LicenseNumber?.Trim(),
                    IsVerified = true,
                    IsOnline = false,
                    Rating = 5.0m,
                    IsActive = true,
                    CreatedAt = DateTime.UtcNow
                };
                _db.Drivers.Add(driver);
                await _db.SaveChangesAsync();
                _db.Vehicles.Add(new Vehicle
                {
                    DriverId = driver.Id,
                    Type = string.IsNullOrWhiteSpace(request.VehicleType) ? VehicleTypes.Bike : request.VehicleType.Trim().ToUpperInvariant(),
                    RegistrationNumber = "PENDING",
                    IsActive = true,
                    CreatedAt = DateTime.UtcNow
                });
            }
            else
            {
                driver.IsActive = true;
                driver.IsVerified = true;
                if (!string.IsNullOrWhiteSpace(request.LicenseNumber))
                    driver.LicenseNumber = request.LicenseNumber.Trim();
            }
        }

        await _db.SaveChangesAsync();
        var roles = await _db.UserRoles.Where(ur => ur.UserId == user.Id).Include(ur => ur.Role).Select(ur => ur.Role.Name).ToListAsync();
        return Ok(ApiResponse<AdminUserDto>.Ok(new AdminUserDto
        {
            Id = user.Id,
            MobileNumber = user.MobileNumber,
            FullName = user.FullName,
            Email = user.Email,
            IsActive = user.IsActive,
            CreatedAt = user.CreatedAt,
            Roles = roles
        }, "Roles saved on the existing account"));
    }

    /// <summary>
    /// List Restaurants for admin control
    /// </summary>
    [HttpGet("restaurants")]
    public async Task<ActionResult<ApiResponse<List<Restaurant>>>> GetRestaurants([FromQuery] string? search)
    {
        var query = _db.Restaurants.AsQueryable();
        if (!string.IsNullOrWhiteSpace(search))
        {
            query = query.Where(r => r.Name.Contains(search) || (r.City != null && r.City.Contains(search)));
        }

        var restaurants = await query.OrderByDescending(r => r.IsFeatured).ThenBy(r => r.Name).ToListAsync();
        return Ok(ApiResponse<List<Restaurant>>.Ok(restaurants));
    }

    /// <summary>
    /// Restaurant Action Endpoint: ADD, EDIT, DELETE, STATUS, FEATURED
    /// </summary>
    [HttpPost("restaurants")]
    public async Task<ActionResult<ApiResponse<Restaurant>>> ManageRestaurant([FromBody] AdminRestaurantActionRequest request)
    {
        if (request.DeliveryRadiusKm is < 0.01m or > 500m)
            return BadRequest(ApiResponse<Restaurant>.Fail("Delivery radius must be between 0.01 and 500 km."));
        if (request.Latitude.HasValue != request.Longitude.HasValue ||
            (request.Latitude.HasValue && (request.Latitude is < -90 or > 90 || request.Longitude is < -180 or > 180)))
            return BadRequest(ApiResponse<Restaurant>.Fail("Restaurant coordinates must be supplied together and fall within valid latitude/longitude ranges."));

        switch (request.Action?.ToUpperInvariant())
        {
            case "ADD":
                if (string.IsNullOrWhiteSpace(request.Name))
                    return BadRequest(ApiResponse<Restaurant>.Fail("Restaurant name is required"));

                var newRest = new Restaurant
                {
                    Name = request.Name.Trim(),
                    Description = request.Description?.Trim(),
                    Phone = request.Phone?.Trim(),
                    AddressLine = request.AddressLine?.Trim(),
                    City = request.City?.Trim() ?? "Bengaluru",
                    IsVeg = request.IsVeg ?? false,
                    IsActive = true,
                    IsFeatured = request.IsFeatured ?? false,
                    MinOrderAmount = request.MinOrderAmount ?? 100,
                    DeliveryFee = request.DeliveryFee ?? 25,
                    DeliveryRadiusKm = request.DeliveryRadiusKm,
                    Latitude = request.Latitude,
                    Longitude = request.Longitude,
                    CreatedAt = DateTime.UtcNow
                };
                _db.Restaurants.Add(newRest);
                await _db.SaveChangesAsync();



                return Ok(ApiResponse<Restaurant>.Ok(newRest, "Restaurant added successfully"));

            case "EDIT":
                if (!request.Id.HasValue) return BadRequest(ApiResponse<Restaurant>.Fail("ID is required for EDIT"));
                var rest = await _db.Restaurants.FindAsync(request.Id.Value);
                if (rest == null) return NotFound(ApiResponse<Restaurant>.Fail("Restaurant not found"));

                if (!string.IsNullOrWhiteSpace(request.Name)) rest.Name = request.Name.Trim();
                if (!string.IsNullOrWhiteSpace(request.Description)) rest.Description = request.Description.Trim();
                if (!string.IsNullOrWhiteSpace(request.Phone)) rest.Phone = request.Phone.Trim();
                if (!string.IsNullOrWhiteSpace(request.AddressLine)) rest.AddressLine = request.AddressLine.Trim();
                if (!string.IsNullOrWhiteSpace(request.City)) rest.City = request.City.Trim();
                if (request.IsVeg.HasValue) rest.IsVeg = request.IsVeg.Value;
                if (request.MinOrderAmount.HasValue) rest.MinOrderAmount = request.MinOrderAmount.Value;
                if (request.DeliveryFee.HasValue) rest.DeliveryFee = request.DeliveryFee.Value;
                if (request.DeliveryRadiusKm.HasValue) rest.DeliveryRadiusKm = request.DeliveryRadiusKm.Value;
                if (request.Latitude.HasValue && request.Longitude.HasValue)
                {
                    rest.Latitude = request.Latitude.Value;
                    rest.Longitude = request.Longitude.Value;
                }
                rest.UpdatedAt = DateTime.UtcNow;

                await _db.SaveChangesAsync();
                return Ok(ApiResponse<Restaurant>.Ok(rest, "Restaurant updated successfully"));

            case "STATUS":
                if (!request.Id.HasValue || !request.IsActive.HasValue)
                    return BadRequest(ApiResponse<Restaurant>.Fail("ID and IsActive flag are required"));
                var restStatus = await _db.Restaurants.FindAsync(request.Id.Value);
                if (restStatus == null) return NotFound(ApiResponse<Restaurant>.Fail("Restaurant not found"));
                restStatus.IsActive = request.IsActive.Value;
                restStatus.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse<Restaurant>.Ok(restStatus, $"Restaurant set to {(restStatus.IsActive ? "ACTIVE" : "INACTIVE")}"));

            case "FEATURED":
                if (!request.Id.HasValue || !request.IsFeatured.HasValue)
                    return BadRequest(ApiResponse<Restaurant>.Fail("ID and IsFeatured flag are required"));
                var restFeat = await _db.Restaurants.FindAsync(request.Id.Value);
                if (restFeat == null) return NotFound(ApiResponse<Restaurant>.Fail("Restaurant not found"));
                restFeat.IsFeatured = request.IsFeatured.Value;
                restFeat.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse<Restaurant>.Ok(restFeat, $"Restaurant featured status updated"));

            case "DELETE":
                if (!request.Id.HasValue) return BadRequest(ApiResponse<Restaurant>.Fail("ID is required for DELETE"));
                var restDel = await _db.Restaurants.FindAsync(request.Id.Value);
                if (restDel == null) return NotFound(ApiResponse<Restaurant>.Fail("Restaurant not found"));
                restDel.IsActive = false;
                restDel.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse<Restaurant>.Ok(null!, "Restaurant deactivated"));

            default:
                return BadRequest(ApiResponse<Restaurant>.Fail($"Unknown action '{request.Action}'. Use ADD, EDIT, STATUS, FEATURED, or DELETE."));
        }
    }

    /// <summary>
    /// Driver Fleet List & Verification
    /// </summary>
    [HttpGet("drivers")]
    public async Task<ActionResult<ApiResponse<List<object>>>> GetDrivers()
    {
        var drivers = await _db.Drivers
            .Include(d => d.User)
            .Include(d => d.Vehicles)
            .Select(d => new
            {
                d.Id,
                d.UserId,
                DriverName = d.User.FullName ?? "Unnamed Driver",
                MobileNumber = d.User.MobileNumber,
                d.LicenseNumber,
                d.IsVerified,
                d.IsOnline,
                d.Rating,
                d.TotalRides,
                d.IsActive,
                Vehicle = d.Vehicles.Select(v => new { v.Type, v.RegistrationNumber, v.Make, v.Model }).FirstOrDefault()
            })
            .ToListAsync();

        return Ok(ApiResponse<List<object>>.Ok(drivers.Cast<object>().ToList()));
    }

    /// <summary>
    /// Driver Action Endpoint: VERIFY, STATUS
    /// </summary>
    [HttpPost("drivers")]
    public async Task<ActionResult<ApiResponse>> ManageDriver([FromBody] AdminDriverActionRequest request)
    {
        var driver = await _db.Drivers.FindAsync(request.DriverId);
        if (driver == null) return NotFound(ApiResponse.Fail("Driver not found"));

        switch (request.Action?.ToUpperInvariant())
        {
            case "VERIFY":
                if (!request.IsVerified.HasValue) return BadRequest(ApiResponse.Fail("IsVerified is required"));
                driver.IsVerified = request.IsVerified.Value;
                driver.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok($"Driver #{driver.Id} verification set to {driver.IsVerified}"));

            case "STATUS":
                if (!request.IsActive.HasValue) return BadRequest(ApiResponse.Fail("IsActive is required"));
                driver.IsActive = request.IsActive.Value;
                driver.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok($"Driver #{driver.Id} active status set to {driver.IsActive}"));

            default:
                return BadRequest(ApiResponse.Fail($"Unknown driver action '{request.Action}'. Use VERIFY or STATUS."));
        }
    }

    /// <summary>
    /// Coupons Management for Admin
    /// </summary>
    [HttpGet("coupons")]
    public async Task<ActionResult<ApiResponse<List<Coupon>>>> GetCoupons()
    {
        var coupons = await _db.Coupons.OrderByDescending(c => c.CreatedAt).ToListAsync();
        return Ok(ApiResponse<List<Coupon>>.Ok(coupons));
    }

    /// <summary>
    /// Coupon Action Endpoint: ADD, EDIT, DELETE, STATUS
    /// </summary>
    private static string? ValidateCouponConfiguration(Coupon coupon)
    {
        coupon.DiscountType = coupon.DiscountType.Trim().ToUpperInvariant();
        if (coupon.Code.Length is < 1 or > 20 || coupon.Title?.Length > 120 || coupon.Description?.Length > 255)
            return "Coupon code, title or description is too long";
        if (coupon.DiscountType is not ("PERCENTAGE" or "FLAT") ||
            coupon.DiscountValue <= 0 || (coupon.DiscountType == "PERCENTAGE" && coupon.DiscountValue > 100) ||
            coupon.MinOrderAmount < 0 || coupon.MaxDiscount is <= 0)
            return "Invalid discount or order amount";
        if (coupon.ApplicableModule is not ("FOOD" or "RIDE" or "MARKETPLACE" or "ALL") ||
            (coupon.ApplicableRestaurantId.HasValue && coupon.ApplicableModule != "FOOD"))
            return "Invalid coupon module or restaurant scope";
        if (coupon.ExpiryDate <= coupon.StartDate || coupon.TotalUsageLimit is <= 0 || coupon.PerUserLimit <= 0)
            return "Invalid validity dates or usage limits";
        return null;
    }

    [HttpPost("coupons")]
    public async Task<ActionResult<ApiResponse<Coupon>>> ManageCoupon([FromBody] AdminCouponActionRequest request)
    {
        switch (request.Action?.ToUpperInvariant())
        {
            case "ADD":
                if (string.IsNullOrWhiteSpace(request.Code) || !request.DiscountValue.HasValue)
                    return BadRequest(ApiResponse<Coupon>.Fail("Code and DiscountValue are required"));

                var codeUpper = request.Code.Trim().ToUpperInvariant();
                var existingCoupon = await _db.Coupons.FirstOrDefaultAsync(c => c.Code == codeUpper);
                if (existingCoupon != null)
                    return Conflict(ApiResponse<Coupon>.Fail("A coupon with this code already exists"));

                var module = CouponEngine.NormalizeModule(request.ApplicableModule);
                if (module is not ("FOOD" or "RIDE" or "MARKETPLACE" or "ALL"))
                    return BadRequest(ApiResponse<Coupon>.Fail("Applicable module must be FOOD, RIDE, MARKETPLACE, or ALL"));

                var coupon = new Coupon
                {
                    Code = codeUpper,
                    Title = request.Title?.Trim(),
                    Description = request.Description?.Trim(),
                    DiscountType = request.DiscountType ?? "PERCENTAGE",
                    DiscountValue = request.DiscountValue.Value,
                    MinOrderAmount = request.MinOrderAmount ?? 0,
                    MaxDiscount = request.MaxDiscount,
                    ApplicableModule = module,
                    ApplicableRestaurantId = request.ApplicableRestaurantId,
                    TotalUsageLimit = request.TotalUsageLimit,
                    PerUserLimit = request.PerUserLimit is > 0 ? request.PerUserLimit.Value : 1,
                    IsActive = request.IsActive ?? true,
                    StartDate = request.StartDate ?? DateTime.UtcNow,
                    ExpiryDate = request.ExpiryDate ?? DateTime.UtcNow.AddMonths(1),
                    CreatedAt = DateTime.UtcNow
                };
                var addError = ValidateCouponConfiguration(coupon);
                if (addError != null) return BadRequest(ApiResponse<Coupon>.Fail(addError));
                _db.Coupons.Add(coupon);
                await _db.SaveChangesAsync();
                return Ok(ApiResponse<Coupon>.Ok(coupon, "Coupon created successfully"));

            case "EDIT":
                if (!request.Id.HasValue)
                    return BadRequest(ApiResponse<Coupon>.Fail("ID is required for EDIT"));
                var cEdit = await _db.Coupons.FindAsync(request.Id.Value);
                if (cEdit == null) return NotFound(ApiResponse<Coupon>.Fail("Coupon not found"));
                if (!string.IsNullOrWhiteSpace(request.Code))
                {
                    var newCode = request.Code.Trim().ToUpperInvariant();
                    var dup = await _db.Coupons.FirstOrDefaultAsync(c => c.Code == newCode && c.Id != cEdit.Id);
                    if (dup != null) return Conflict(ApiResponse<Coupon>.Fail("Another coupon with this code already exists"));
                    cEdit.Code = newCode;
                }
                if (request.Title != null) cEdit.Title = request.Title.Trim();
                if (request.Description != null) cEdit.Description = request.Description.Trim();
                if (!string.IsNullOrWhiteSpace(request.DiscountType)) cEdit.DiscountType = request.DiscountType;
                if (request.DiscountValue.HasValue) cEdit.DiscountValue = request.DiscountValue.Value;
                if (request.MinOrderAmount.HasValue) cEdit.MinOrderAmount = request.MinOrderAmount.Value;
                if (request.MaxDiscount.HasValue) cEdit.MaxDiscount = request.MaxDiscount;
                if (request.StartDate.HasValue) cEdit.StartDate = request.StartDate.Value;
                if (request.ExpiryDate.HasValue) cEdit.ExpiryDate = request.ExpiryDate.Value;
                if (request.TotalUsageLimit.HasValue) cEdit.TotalUsageLimit = request.TotalUsageLimit;
                if (request.PerUserLimit.HasValue && request.PerUserLimit.Value > 0) cEdit.PerUserLimit = request.PerUserLimit.Value;
                if (!string.IsNullOrWhiteSpace(request.ApplicableModule)) cEdit.ApplicableModule = CouponEngine.NormalizeModule(request.ApplicableModule);
                if (request.ApplicableRestaurantId.HasValue) cEdit.ApplicableRestaurantId = request.ApplicableRestaurantId;
                if (request.IsActive.HasValue) cEdit.IsActive = request.IsActive.Value;
                cEdit.UpdatedAt = DateTime.UtcNow;
                var editError = ValidateCouponConfiguration(cEdit);
                if (editError != null) return BadRequest(ApiResponse<Coupon>.Fail(editError));
                await _db.SaveChangesAsync();
                return Ok(ApiResponse<Coupon>.Ok(cEdit, "Coupon updated successfully"));

            case "STATUS":
                if (!request.Id.HasValue || !request.IsActive.HasValue)
                    return BadRequest(ApiResponse<Coupon>.Fail("ID and IsActive are required"));
                var cStatus = await _db.Coupons.FindAsync(request.Id.Value);
                if (cStatus == null) return NotFound(ApiResponse<Coupon>.Fail("Coupon not found"));
                cStatus.IsActive = request.IsActive.Value;
                cStatus.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse<Coupon>.Ok(cStatus, "Coupon status updated"));

            case "DELETE":
                if (!request.Id.HasValue) return BadRequest(ApiResponse<Coupon>.Fail("ID is required"));
                var cDel = await _db.Coupons.FindAsync(request.Id.Value);
                if (cDel == null) return NotFound(ApiResponse<Coupon>.Fail("Coupon not found"));
                cDel.IsActive = false;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse<Coupon>.Ok(null!, "Coupon deactivated"));

            default:
                return BadRequest(ApiResponse<Coupon>.Fail($"Unknown coupon action '{request.Action}'"));
        }
    }

    /// <summary>
    /// Banners Management for Admin
    /// </summary>
    [HttpGet("banners")]
    public async Task<ActionResult<ApiResponse<List<Banner>>>> GetBanners()
    {
        var banners = await _db.Banners.OrderBy(b => b.SortOrder).ToListAsync();
        return Ok(ApiResponse<List<Banner>>.Ok(banners));
    }

    /// <summary>
    /// Banner Action Endpoint: ADD, EDIT, DELETE, STATUS
    /// </summary>
    [HttpPost("banners")]
    [RequestSizeLimit(ImageByteProcessor.MaxUploadBytes)]
    public async Task<ActionResult<ApiResponse<Banner>>> ManageBanner()
    {
        AdminBannerActionRequest request;
        IFormFile? image = null;
        if (Request.HasFormContentType)
        {
            var form = await Request.ReadFormAsync();
            image = form.Files.GetFile("image") ?? form.Files.FirstOrDefault();
            request = new AdminBannerActionRequest
            {
                Action = form["action"].FirstOrDefault() ?? "ADD",
                Id = long.TryParse(form["id"], out var id) ? id : null,
                Title = form["title"],
                Subtitle = form["subtitle"],
                ImageUrl = form["imageUrl"],
                CtaText = form["ctaText"],
                Module = form["module"],
                TargetType = form["targetType"],
                TargetId = form["targetId"],
                SortOrder = int.TryParse(form["sortOrder"], out var sort) ? sort : null,
                IsActive = bool.TryParse(form["isActive"], out var active) ? active : null
            };
            if (DateTime.TryParse(form["startDate"], out var start)) request.StartDate = DateTime.SpecifyKind(start, DateTimeKind.Utc);
            if (DateTime.TryParse(form["endDate"], out var end)) request.EndDate = DateTime.SpecifyKind(end, DateTimeKind.Utc);
        }
        else
        {
            request = await System.Text.Json.JsonSerializer.DeserializeAsync<AdminBannerActionRequest>(
                Request.Body,
                new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true }) ?? new AdminBannerActionRequest();
        }

        switch (request.Action?.ToUpperInvariant())
        {
            case "ADD":
            case "EDIT":
                if (string.IsNullOrWhiteSpace(request.Title) && request.Action?.ToUpperInvariant() == "ADD")
                    return BadRequest(ApiResponse<Banner>.Fail("Title is required"));

                string? imageUrl = request.ImageUrl?.Trim();
                if (image != null)
                {
                    if (image.Length == 0)
                        return BadRequest(ApiResponse<Banner>.Fail("Banner image was empty"));
                    await using var stream = image.OpenReadStream();
                    using var buffer = new MemoryStream();
                    await stream.CopyToAsync(buffer);
                    byte[] compressed;
                    byte[] thumb;
                    try
                    {
                        var result = ImageByteProcessor.CompressAndThumb(buffer.ToArray());
                        compressed = result.Main;
                        thumb = result.Thumbnail;
                    }
                    catch (InvalidImageException ex)
                    {
                        return BadRequest(ApiResponse<Banner>.Fail(ex.Message));
                    }
                    if (!long.TryParse(User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value, out var owner) || owner <= 0)
                        return Unauthorized(ApiResponse<Banner>.Fail("Admin sign-in is required to store a banner image"));
                    var document = new AppDocument
                    {
                        DocumentNo = "DOC-" + Guid.NewGuid().ToString("N")[..16],
                        DocumentName = string.IsNullOrWhiteSpace(image.FileName) ? "banner.jpg" : Path.GetFileName(image.FileName),
                        BlobObject = compressed,
                        ThumbObject = thumb,
                        OwnerUserId = owner,
                        CreatedAt = DateTime.UtcNow
                    };
                    _db.Documents.Add(document);
                    imageUrl = $"/api/documents/{document.DocumentNo}/image";
                }

                var module = (request.Module ?? "HOME").Trim().ToUpperInvariant();
                if (module == "BAZAAR") module = "MARKETPLACE";
                if (module is not ("HOME" or "FOOD" or "RIDE" or "MARKETPLACE"))
                    return BadRequest(ApiResponse<Banner>.Fail("Target module must be HOME, FOOD, RIDE, or MARKETPLACE"));

                if (request.Action!.Equals("ADD", StringComparison.OrdinalIgnoreCase))
                {
                    if (string.IsNullOrWhiteSpace(imageUrl))
                        return BadRequest(ApiResponse<Banner>.Fail("A banner image file or image URL is required"));
                    var banner = new Banner
                    {
                        Title = request.Title!.Trim(),
                        Subtitle = request.Subtitle?.Trim(),
                        ImageUrl = imageUrl,
                        CtaText = request.CtaText?.Trim(),
                        Module = module,
                        TargetType = request.TargetType,
                        TargetId = request.TargetId,
                        SortOrder = request.SortOrder ?? 0,
                        IsActive = request.IsActive ?? true,
                        StartDate = request.StartDate,
                        EndDate = request.EndDate,
                        CreatedAt = DateTime.UtcNow
                    };
                    _db.Banners.Add(banner);
                    await _db.SaveChangesAsync();
                    return Ok(ApiResponse<Banner>.Ok(banner, "Banner added successfully"));
                }

                if (!request.Id.HasValue) return BadRequest(ApiResponse<Banner>.Fail("ID is required for EDIT"));
                var existing = await _db.Banners.FindAsync(request.Id.Value);
                if (existing == null) return NotFound(ApiResponse<Banner>.Fail("Banner not found"));
                if (!string.IsNullOrWhiteSpace(request.Title)) existing.Title = request.Title.Trim();
                if (request.Subtitle != null) existing.Subtitle = request.Subtitle.Trim();
                if (!string.IsNullOrWhiteSpace(imageUrl)) existing.ImageUrl = imageUrl;
                if (request.CtaText != null) existing.CtaText = request.CtaText.Trim();
                existing.Module = module;
                if (request.TargetType != null) existing.TargetType = request.TargetType;
                if (request.TargetId != null) existing.TargetId = request.TargetId;
                if (request.SortOrder.HasValue) existing.SortOrder = request.SortOrder.Value;
                if (request.IsActive.HasValue) existing.IsActive = request.IsActive.Value;
                existing.StartDate = request.StartDate ?? existing.StartDate;
                existing.EndDate = request.EndDate ?? existing.EndDate;
                existing.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse<Banner>.Ok(existing, "Banner updated"));

            case "STATUS":
                if (!request.Id.HasValue || !request.IsActive.HasValue)
                    return BadRequest(ApiResponse<Banner>.Fail("ID and IsActive are required"));
                var bStatus = await _db.Banners.FindAsync(request.Id.Value);
                if (bStatus == null) return NotFound(ApiResponse<Banner>.Fail("Banner not found"));
                bStatus.IsActive = request.IsActive.Value;
                bStatus.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse<Banner>.Ok(bStatus, "Banner status updated"));

            case "DELETE":
                if (!request.Id.HasValue) return BadRequest(ApiResponse<Banner>.Fail("ID is required"));
                var bDel = await _db.Banners.FindAsync(request.Id.Value);
                if (bDel == null) return NotFound(ApiResponse<Banner>.Fail("Banner not found"));
                bDel.IsActive = false;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse<Banner>.Ok(null!, "Banner deactivated"));

            default:
                return BadRequest(ApiResponse<Banner>.Fail($"Unknown banner action '{request.Action}'"));
        }
    }

    /// <summary>
    /// Food Orders List for Admin Monitoring
    /// </summary>
    [HttpGet("food-orders")]
    public async Task<ActionResult<ApiResponse<List<AdminFoodOrderDto>>>> GetFoodOrders([FromQuery] string? status, [FromQuery] string? search)
    {
        var query = _db.FoodOrders
            .Include(o => o.Restaurant)
            .Include(o => o.User)
            .Include(o => o.Items)
            .AsQueryable();

        if (!string.IsNullOrWhiteSpace(status) && status != "ALL")
        {
            query = query.Where(o => o.Status == status);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            query = query.Where(o => o.OrderNumber.Contains(term) || (o.Restaurant != null && o.Restaurant.Name.Contains(term)) || (o.User != null && (o.User.FullName!.Contains(term) || o.User.MobileNumber.Contains(term))));
        }

        var orders = await query
            .OrderByDescending(o => o.CreatedAt)
            .Take(50)
            .Select(o => new AdminFoodOrderDto
            {
                Id = o.Id,
                OrderNumber = o.OrderNumber,
                RestaurantId = o.RestaurantId,
                RestaurantName = o.Restaurant != null ? o.Restaurant.Name : "Restaurant",
                UserId = o.UserId,
                CustomerName = o.User != null ? o.User.FullName ?? "Customer" : "Customer",
                CustomerPhone = o.User != null ? o.User.MobileNumber : "",
                ItemTotal = o.SubTotal,
                DeliveryFee = o.DeliveryFee,
                DiscountAmount = o.DiscountAmount,
                GrandTotal = o.GrandTotal,
                Status = o.Status,
                PaymentMethod = o.PaymentMethod ?? "CASH",
                PaymentStatus = o.PaymentStatus,
                CreatedAt = o.CreatedAt,
                ItemsCount = o.Items.Count
            })
            .ToListAsync();

        return Ok(ApiResponse<List<AdminFoodOrderDto>>.Ok(orders));
    }

    /// <summary>
    /// Rides List for Admin Monitoring
    /// </summary>
    [HttpGet("rides")]
    public async Task<ActionResult<ApiResponse<List<AdminRideDto>>>> GetRides([FromQuery] string? status, [FromQuery] string? search)
    {
        var query = _db.Rides
            .Include(r => r.User)
            .Include(r => r.Driver)
                .ThenInclude(d => d!.User)
            .AsQueryable();

        if (!string.IsNullOrWhiteSpace(status) && status != "ALL")
        {
            query = query.Where(r => r.Status == status);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            query = query.Where(r => r.RideNumber.Contains(term) || (r.User != null && (r.User.FullName!.Contains(term) || r.User.MobileNumber.Contains(term))));
        }

        var rides = await query
            .OrderByDescending(r => r.CreatedAt)
            .Take(50)
            .Select(r => new AdminRideDto
            {
                Id = r.Id,
                RideNumber = r.RideNumber,
                VehicleType = r.VehicleType,
                PickupAddress = r.PickupAddress,
                DropoffAddress = r.DropoffAddress,
                DistanceKm = r.DistanceKm ?? 0m,
                EstimatedFare = r.EstimatedFare,
                ActualFare = r.ActualFare,
                Status = r.Status,
                PaymentMethod = r.PaymentMethod ?? "CASH",
                PaymentStatus = r.PaymentStatus ?? "PENDING",
                CustomerName = r.User != null ? r.User.FullName ?? "Passenger" : "Passenger",
                CustomerPhone = r.User != null ? r.User.MobileNumber : "",
                DriverName = r.Driver != null && r.Driver.User != null ? r.Driver.User.FullName : null,
                DriverPhone = r.Driver != null && r.Driver.User != null ? r.Driver.User.MobileNumber : null,
                CreatedAt = r.CreatedAt
            })
            .ToListAsync();

        return Ok(ApiResponse<List<AdminRideDto>>.Ok(rides));
    }

    /// <summary>
    /// Marketplace Listings for Admin Moderation
    /// </summary>
    [HttpGet("marketplace/listings")]
    public async Task<ActionResult<ApiResponse<List<AdminMarketplaceListingDto>>>> GetMarketplaceListings([FromQuery] string? status, [FromQuery] string? search)
    {
        var query = _db.MarketplaceListings
            .Include(l => l.Category)
            .Include(l => l.Images)
            .Include(l => l.User)
            .AsQueryable();

        if (!string.IsNullOrWhiteSpace(status) && status != "ALL")
        {
            query = query.Where(l => l.Status == status);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            query = query.Where(l =>
                l.Title.Contains(term) ||
                (l.Location != null && l.Location.Contains(term)) ||
                (l.User != null && ((l.User.FullName != null && l.User.FullName.Contains(term)) || l.User.MobileNumber.Contains(term))));
        }

        var listings = await query
            .OrderByDescending(l => l.CreatedAt)
            .Take(100)
            .Select(l => new AdminMarketplaceListingDto
            {
                Id = l.Id,
                Title = l.Title,
                Description = l.Description,
                Price = l.Price,
                Status = l.Status,
                IsActive = l.IsActive,
                IsFeatured = l.IsFeatured,
                CategoryId = l.CategoryId,
                CategoryName = l.Category != null ? l.Category.Name : "General",
                SellerId = l.UserId,
                SellerName = l.User != null ? (l.User.FullName ?? "Seller") : "Seller",
                SellerPhone = l.User != null ? l.User.MobileNumber : null,
                PrimaryImageUrl = l.Images.OrderBy(i => i.SortOrder).Select(i => i.ImageUrl).FirstOrDefault(),
                Location = l.Location,
                CreatedAt = l.CreatedAt
            })
            .ToListAsync();

        return Ok(ApiResponse<List<AdminMarketplaceListingDto>>.Ok(listings));
    }

    /// <summary>
    /// Marketplace Listing Action for Admin Moderation: STATUS, FEATURED, EDIT, DELETE
    /// </summary>
    [HttpPost("marketplace/listings")]
    public async Task<ActionResult<ApiResponse>> ManageMarketplaceListing([FromBody] AdminListingActionRequest request)
    {
        var listing = await _db.MarketplaceListings.FindAsync(request.ListingId);
        if (listing == null)
            return NotFound(ApiResponse.Fail("Listing not found"));

        if (listing.Status == ListingStatus.Sold)
            return Conflict(ApiResponse.Fail("Sold listings are retained for accounting"));
        if (!string.IsNullOrWhiteSpace(request.Status) &&
            request.Status.Trim().ToUpperInvariant() is not (ListingStatus.Active or ListingStatus.Removed or ListingStatus.Expired or ListingStatus.Flagged))
            return BadRequest(ApiResponse.Fail("Unsupported moderation status"));

        switch (request.Action?.ToUpperInvariant())
        {
            case "STATUS":
                if (string.IsNullOrWhiteSpace(request.Status))
                    return BadRequest(ApiResponse.Fail("Status is required"));
                listing.Status = request.Status.Trim().ToUpperInvariant();
                listing.IsActive = listing.Status != ListingStatus.Removed;
                listing.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok($"Listing status set to {listing.Status}"));

            case "FEATURED":
                if (!request.IsFeatured.HasValue)
                    return BadRequest(ApiResponse.Fail("IsFeatured is required"));
                listing.IsFeatured = request.IsFeatured.Value;
                listing.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok($"Listing featured set to {listing.IsFeatured}"));

            case "EDIT":
                if (!string.IsNullOrWhiteSpace(request.Title))
                    listing.Title = request.Title.Trim();
                if (request.Price.HasValue)
                {
                    if (request.Price.Value < 0)
                        return BadRequest(ApiResponse.Fail("Price must be >= 0"));
                    listing.Price = request.Price.Value;
                }
                if (request.Description != null)
                    listing.Description = request.Description.Trim();
                if (!string.IsNullOrWhiteSpace(request.Status))
                {
                    listing.Status = request.Status.Trim().ToUpperInvariant();
                    listing.IsActive = listing.Status != ListingStatus.Removed;
                }
                listing.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok("Listing updated"));

            case "DELETE":
                listing.IsActive = false;
                listing.Status = ListingStatus.Removed;
                listing.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok("Listing deactivated"));

            default:
                return BadRequest(ApiResponse.Fail($"Unknown action '{request.Action}'. Use STATUS, FEATURED, EDIT, or DELETE."));
        }
    }

    /// <summary>
    /// Food items for admin moderation (all restaurants).
    /// </summary>
    [HttpGet("food-items")]
    public async Task<ActionResult<ApiResponse<List<AdminFoodItemDto>>>> GetFoodItems(
        [FromQuery] string? status,
        [FromQuery] string? search)
    {
        var query = _db.FoodItems
            .Include(f => f.Restaurant)
            .Include(f => f.RestaurantCategory)
            .AsQueryable();

        if (!string.IsNullOrWhiteSpace(status) && status != "ALL")
        {
            var s = status.Trim().ToUpperInvariant();
            if (s == "ACTIVE" || s == "AVAILABLE")
                query = query.Where(f => f.IsActive && f.IsAvailable);
            else if (s == "INACTIVE" || s == "UNAVAILABLE")
                query = query.Where(f => !f.IsAvailable || !f.IsActive);
            else if (s == "DELETED")
                query = query.Where(f => !f.IsActive);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            query = query.Where(f =>
                f.Name.Contains(term) ||
                (f.Restaurant != null && f.Restaurant.Name.Contains(term)) ||
                (f.Description != null && f.Description.Contains(term)));
        }

        var items = await query
            .OrderByDescending(f => f.CreatedAt)
            .Take(100)
            .Select(f => new AdminFoodItemDto
            {
                Id = f.Id,
                Name = f.Name,
                Description = f.Description,
                BasePrice = f.BasePrice,
                DiscountPercent = f.DiscountPercent,
                DiscountedPrice = f.DiscountPercent > 0
                    ? Math.Round(f.BasePrice * (1 - f.DiscountPercent / 100m), 2)
                    : f.BasePrice,
                IsAvailable = f.IsAvailable,
                IsActive = f.IsActive,
                IsVeg = f.IsVeg,
                ImageUrl = f.ImageUrl,
                RestaurantId = f.RestaurantId,
                RestaurantName = f.Restaurant != null ? f.Restaurant.Name : "Restaurant",
                CategoryName = f.RestaurantCategory != null ? f.RestaurantCategory.Name : null,
                OwnerName = f.Restaurant != null
                    ? f.Restaurant.RestaurantUsers
                        .Where(ru => ru.IsActive)
                        .Select(ru => ru.User.FullName ?? ru.User.MobileNumber)
                        .FirstOrDefault()
                    : null,
                OwnerPhone = f.Restaurant != null
                    ? f.Restaurant.RestaurantUsers
                        .Where(ru => ru.IsActive)
                        .Select(ru => ru.User.MobileNumber)
                        .FirstOrDefault()
                    : null,
                CreatedAt = f.CreatedAt
            })
            .ToListAsync();

        return Ok(ApiResponse<List<AdminFoodItemDto>>.Ok(items));
    }

    /// <summary>
    /// Admin food item actions: STATUS, EDIT, DELETE
    /// </summary>
    [HttpPost("food-items")]
    public async Task<ActionResult<ApiResponse>> ManageFoodItem([FromBody] AdminFoodItemActionRequest request)
    {
        var item = await _db.FoodItems.FindAsync(request.FoodItemId);
        if (item == null)
            return NotFound(ApiResponse.Fail("Food item not found"));

        switch (request.Action?.ToUpperInvariant())
        {
            case "STATUS":
                if (request.IsAvailable.HasValue)
                    item.IsAvailable = request.IsAvailable.Value;
                if (request.IsActive.HasValue)
                    item.IsActive = request.IsActive.Value;
                item.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok("Food item status updated"));

            case "EDIT":
                if (!string.IsNullOrWhiteSpace(request.Name))
                    item.Name = request.Name.Trim();
                if (request.Description != null)
                    item.Description = request.Description.Trim();
                if (request.BasePrice.HasValue)
                {
                    if (request.BasePrice.Value < 0)
                        return BadRequest(ApiResponse.Fail("Price must be >= 0"));
                    item.BasePrice = request.BasePrice.Value;
                }
                if (request.DiscountPercent.HasValue)
                {
                    if (request.DiscountPercent.Value < 0 || request.DiscountPercent.Value > 100)
                        return BadRequest(ApiResponse.Fail("DiscountPercent must be between 0 and 100"));
                    item.DiscountPercent = request.DiscountPercent.Value;
                }
                if (request.IsAvailable.HasValue)
                    item.IsAvailable = request.IsAvailable.Value;
                if (request.IsActive.HasValue)
                    item.IsActive = request.IsActive.Value;
                item.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok("Food item updated"));

            case "DELETE":
                item.IsActive = false;
                item.IsAvailable = false;
                item.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok("Food item deactivated"));

            default:
                return BadRequest(ApiResponse.Fail($"Unknown action '{request.Action}'. Use STATUS, EDIT, or DELETE."));
        }
    }

    /// <summary>
    /// System Settings for Admin Config
    /// </summary>
    [HttpGet("settings")]
    public async Task<ActionResult<ApiResponse<List<AdminSettingDto>>>> GetSettings()
    {
        var settings = await _db.AppSettings
            .Select(s => new AdminSettingDto
            {
                Key = s.SettingKey,
                Value = s.SettingValue ?? string.Empty,
                Description = s.Description ?? string.Empty,
                UpdatedAt = s.UpdatedAt
            })
            .ToListAsync();

        if (!settings.Any())
        {
            var defaultSettings = new List<AppSetting>
            {
                new AppSetting { SettingKey = "platform_commission_percent", SettingValue = "15", Description = "Default platform commission on vendor orders (%)", UpdatedAt = DateTime.UtcNow },
                new AppSetting { SettingKey = "driver_commission_percent", SettingValue = "20", Description = "Platform cut on ride fares (%)", UpdatedAt = DateTime.UtcNow },
                new AppSetting { SettingKey = "surge_pricing_multiplier", SettingValue = "1.0", Description = "Global ride surge multiplier", UpdatedAt = DateTime.UtcNow },
                new AppSetting { SettingKey = "free_delivery_threshold", SettingValue = "500", Description = "Order value for free delivery in INR", UpdatedAt = DateTime.UtcNow },
                new AppSetting { SettingKey = "maintenance_mode", SettingValue = "false", Description = "App maintenance downtime mode (true/false)", UpdatedAt = DateTime.UtcNow },
                // Ride Fare Pricing Configurations (Bike)
                new AppSetting { SettingKey = "ride_bike_base_fare", SettingValue = "25", Description = "Bike Ride Base Fare (₹)", UpdatedAt = DateTime.UtcNow },
                new AppSetting { SettingKey = "ride_bike_per_km_rate", SettingValue = "8", Description = "Bike Ride Per Km Rate (₹/km)", UpdatedAt = DateTime.UtcNow },
                new AppSetting { SettingKey = "ride_bike_minimum_fare", SettingValue = "35", Description = "Bike Ride Minimum Fare (₹)", UpdatedAt = DateTime.UtcNow },
                // Ride Fare Pricing Configurations (Auto)
                new AppSetting { SettingKey = "ride_auto_base_fare", SettingValue = "35", Description = "Auto Rickshaw Base Fare (₹)", UpdatedAt = DateTime.UtcNow },
                new AppSetting { SettingKey = "ride_auto_per_km_rate", SettingValue = "12", Description = "Auto Rickshaw Per Km Rate (₹/km)", UpdatedAt = DateTime.UtcNow },
                new AppSetting { SettingKey = "ride_auto_minimum_fare", SettingValue = "50", Description = "Auto Rickshaw Minimum Fare (₹)", UpdatedAt = DateTime.UtcNow },
                // Ride Fare Pricing Configurations (Cab)
                new AppSetting { SettingKey = "ride_cab_base_fare", SettingValue = "55", Description = "Economy Cab Base Fare (₹)", UpdatedAt = DateTime.UtcNow },
                new AppSetting { SettingKey = "ride_cab_per_km_rate", SettingValue = "16", Description = "Economy Cab Per Km Rate (₹/km)", UpdatedAt = DateTime.UtcNow },
                new AppSetting { SettingKey = "ride_cab_minimum_fare", SettingValue = "90", Description = "Economy Cab Minimum Fare (₹)", UpdatedAt = DateTime.UtcNow },
                // Configurable Auto-Arrived Features (MUST REMAIN DISABLED by default)
                new AppSetting { SettingKey = "Ride.AutoMarkArrivedEnabled", SettingValue = "false", Description = "Auto-mark driver as arrived when within geofence of pickup (true/false, default: false)", UpdatedAt = DateTime.UtcNow },
                new AppSetting { SettingKey = "Ride.AutoMarkArrivedRadiusMeters", SettingValue = "20", Description = "Geofence radius in meters for auto-mark arrived (default: 20)", UpdatedAt = DateTime.UtcNow }
            };
            _db.AppSettings.AddRange(defaultSettings);
            await _db.SaveChangesAsync();
        }

        // Ensure default commission and platform settings exist
        var requiredKeys = new (string Key, string Val, string Desc)[]
        {
            ("platform_commission_percent", "15", "Default platform commission on hotel/restaurant orders (%)"),
            ("driver_commission_percent", "10", "Default platform cut on ride fares (%)"),
            ("marketplace_commission_percent", "2", "Platform success fee on sold Bazaar listings (%)"),
            ("marketplace_min_fee", "10", "Minimum platform fee on sold Bazaar listings (INR)"),
            ("surge_pricing_multiplier", "1.0", "Global ride surge multiplier"),
            ("free_delivery_threshold", "500", "Order value for free delivery in INR"),
            ("maintenance_mode", "false", "App maintenance downtime mode (true/false)")
        };

        var existingKeys = await _db.AppSettings
            .Where(s => requiredKeys.Select(r => r.Key).Contains(s.SettingKey))
            .Select(s => s.SettingKey)
            .ToListAsync();

        var missingDefaults = requiredKeys.Where(r => !existingKeys.Contains(r.Key)).ToList();
        if (missingDefaults.Count > 0)
        {
            foreach (var m in missingDefaults)
            {
                _db.AppSettings.Add(new AppSetting
                {
                    SettingKey = m.Key,
                    SettingValue = m.Val,
                    Description = m.Desc,
                    UpdatedAt = DateTime.UtcNow
                });
            }
            await _db.SaveChangesAsync();
        }

        // Always ensure Help & Support keys exist (even when other settings already seeded).
        await SupportSettings.EnsureDefaultsAsync(_db);

        settings = await _db.AppSettings
            .OrderBy(s => s.SettingKey)
            .Select(s => new AdminSettingDto
            {
                Key = s.SettingKey,
                Value = s.SettingValue ?? string.Empty,
                Description = s.Description ?? string.Empty,
                UpdatedAt = s.UpdatedAt
            })
            .ToListAsync();

        return Ok(ApiResponse<List<AdminSettingDto>>.Ok(settings));
    }

    /// <summary>
    /// Update or Add App Setting
    /// </summary>
    [HttpPost("settings")]
    public async Task<ActionResult<ApiResponse>> UpdateSetting([FromBody] UpdateSettingRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Key))
            return BadRequest(ApiResponse.Fail("Setting key is required"));

        var settingKey = request.Key.Trim();
        var validationError = ServiceAreaPolicyProvider.ValidateSetting(settingKey, request.Value?.Trim());
        if (validationError is not null)
            return BadRequest(ApiResponse.Fail(validationError));

        var setting = await _db.AppSettings.FirstOrDefaultAsync(s => s.SettingKey == settingKey);
        if (setting == null)
        {
            setting = new AppSetting
            {
                SettingKey = request.Key.Trim(),
                SettingValue = request.Value?.Trim(),
                Description = request.Description?.Trim(),
                UpdatedAt = DateTime.UtcNow
            };
            _db.AppSettings.Add(setting);
        }
        else
        {
            setting.SettingValue = request.Value?.Trim();
            if (!string.IsNullOrWhiteSpace(request.Description))
                setting.Description = request.Description.Trim();
            setting.UpdatedAt = DateTime.UtcNow;
        }

        await _db.SaveChangesAsync();
        if (settingKey.StartsWith("serviceability_", StringComparison.Ordinal) ||
            settingKey.StartsWith("food_default_service_", StringComparison.Ordinal) ||
            settingKey.StartsWith("ride_", StringComparison.Ordinal) ||
            settingKey.StartsWith("gps_", StringComparison.Ordinal))
            HttpContext.RequestServices.GetRequiredService<ServiceAreaPolicyProvider>().Invalidate();
        return Ok(ApiResponse.Ok($"Setting '{setting.SettingKey}' updated successfully"));
    }

    /// <summary>
    /// Executive Business Report & Platform Analytics
    /// </summary>
    [HttpGet("reports")]
    public async Task<ActionResult<ApiResponse<AdminReportDto>>> GetReports()
    {
        var foodSales = await _db.FoodOrders.Where(o => o.Status == OrderStatus.Delivered).SumAsync(o => (decimal?)o.GrandTotal) ?? 0;
        var rideFares = await _db.Rides.Where(r => r.Status == RideStatus.Completed).SumAsync(r => (decimal?)r.ActualFare) ?? 0;
        var totalOrders = await _db.FoodOrders.CountAsync(o => o.Status == OrderStatus.Delivered);
        var totalRides = await _db.Rides.CountAsync(r => r.Status == RideStatus.Completed);

        var reportLedgerCommission = await _db.HotelCommissionLedgers.SumAsync(l => (decimal?)l.CommissionAmount) ?? 0;
        var reportDriverCutSetting = await _db.AppSettings.AsNoTracking().FirstOrDefaultAsync(s => s.SettingKey == "driver_commission_percent");
        var reportDriverPercent = (reportDriverCutSetting != null && decimal.TryParse(reportDriverCutSetting.SettingValue, out var rdp)) ? rdp : 20.00m;
        var reportRideCommission = Math.Round(rideFares * (reportDriverPercent / 100m), 2);
        decimal platformEarnings = (reportLedgerCommission > 0 ? reportLedgerCommission : Math.Round(foodSales * 0.15m, 2)) + reportRideCommission;

        var foodByRestaurant = await _db.FoodOrders
            .Where(o => o.Status == OrderStatus.Delivered)
            .GroupBy(o => o.RestaurantId)
            .Select(g => new { Id = g.Key, Revenue = g.Sum(o => o.GrandTotal), Count = g.Count() })
            .ToListAsync();

        var topRestaurants = (await _db.Restaurants
            .Where(r => r.IsActive)
            .OrderByDescending(r => r.Rating)
            .Take(5)
            .ToListAsync())
            .Select(r =>
            {
                var sales = foodByRestaurant.FirstOrDefault(s => s.Id == r.Id);
                return new TopPerformerDto
                {
                    Id = r.Id,
                    Name = r.Name,
                    Revenue = sales?.Revenue ?? 0,
                    TotalCount = sales?.Count ?? 0,
                    Rating = r.Rating
                };
            })
            .ToList();

        var fareByDriver = await _db.Rides
            .Where(r => r.Status == RideStatus.Completed && r.DriverId != null)
            .GroupBy(r => r.DriverId)
            .Select(g => new { Id = g.Key, Revenue = g.Sum(r => r.ActualFare ?? 0) })
            .ToListAsync();

        var topDrivers = (await _db.Drivers
            .Include(d => d.User)
            .Where(d => d.IsActive)
            .OrderByDescending(d => d.Rating)
            .Take(5)
            .ToListAsync())
            .Select(d => new TopPerformerDto
            {
                Id = d.Id,
                Name = d.User.FullName ?? "Driver",
                Revenue = fareByDriver.FirstOrDefault(f => f.Id == d.Id)?.Revenue ?? 0,
                TotalCount = d.TotalRides,
                Rating = d.Rating
            })
            .ToList();

        var report = new AdminReportDto
        {
            TotalFoodSales = foodSales,
            TotalRideFares = rideFares,
            TotalPlatformEarnings = platformEarnings,
            TotalCompletedOrders = totalOrders,
            TotalCompletedRides = totalRides,
            TopRestaurants = topRestaurants,
            TopDrivers = topDrivers
        };

        return Ok(ApiResponse<AdminReportDto>.Ok(report));
    }

    /// <summary>
    /// Broadcast Announcement / Push Notification
    /// </summary>
    [HttpPost("notifications/broadcast")]
    public async Task<ActionResult<ApiResponse>> BroadcastNotification([FromBody] BroadcastNotificationRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Title) || string.IsNullOrWhiteSpace(request.Message))
            return BadRequest(ApiResponse.Fail("Title and Message are required"));

        // Active users only — no Take() cap (old Take(200)/Take(2000) skipped newer high-Id users).
        var query = _db.Users.Where(u => u.IsActive);

        if (!string.IsNullOrWhiteSpace(request.TargetRole))
        {
            var roleName = request.TargetRole.Trim().ToUpperInvariant();
            query = query.Where(u => u.UserRoles.Any(ur => ur.Role.Name == roleName));
        }

        var targetUserIds = await query.OrderBy(u => u.Id).Select(u => u.Id).ToListAsync();
        var displayHours = await SupportSettings.ResolveBroadcastDisplayHoursAsync(_db, request.DisplayHours);
        var expiresUtc = DateTime.UtcNow.AddHours(displayHours);
        var expiryToken = SupportSettings.FormatBroadcastExpiry(expiresUtc);
        var title = request.Title.Trim();
        var body = request.Message.Trim();
        var now = DateTime.UtcNow;

        // Batch insert so large audiences stay under one SaveChanges without loading full User rows.
        const int batchSize = 500;
        for (var i = 0; i < targetUserIds.Count; i += batchSize)
        {
            var batch = targetUserIds.Skip(i).Take(batchSize);
            foreach (var userId in batch)
            {
                _db.Notifications.Add(new Notification
                {
                    UserId = userId,
                    Title = title,
                    Body = body,
                    Type = "SYSTEM",
                    ReferenceId = expiryToken,
                    IsRead = false,
                    CreatedAt = now
                });
            }
            await _db.SaveChangesAsync();
        }

        if (_notificationService != null)
        {
            try
            {
                // In-app rows already saved above — push path must not duplicate Notification inserts.
                await _notificationService.SendBroadcastNotificationAsync(
                    title,
                    body,
                    "SYSTEM",
                    persistInApp: false, targetRole: request.TargetRole);
            }
            catch
            {
                // Non-blocking
            }
        }

        return Ok(ApiResponse.Ok(
            $"Notification broadcasted to {targetUserIds.Count} recipient(s); home marquee for {displayHours}h (until {expiresUtc:u})"));
    }

    /// <summary>
    /// Get notification campaigns history with status and metrics
    /// </summary>
    [HttpGet("notifications/campaigns")]
    public async Task<ActionResult<ApiResponse<List<NotificationCampaignDto>>>> GetCampaigns()
    {
        var campaigns = await _db.NotificationCampaigns
            .Include(c => c.SentByAdmin)
            .OrderByDescending(c => c.CreatedAt)
            .Take(100)
            .ToListAsync();

        var dtos = campaigns.Select(c =>
        {
            List<string> audiences;
            try
            {
                audiences = System.Text.Json.JsonSerializer.Deserialize<List<string>>(c.TargetAudiences) ?? new List<string>();
            }
            catch
            {
                audiences = new List<string>();
            }

            return new NotificationCampaignDto
            {
                Id = c.Id,
                Title = c.Title,
                Body = c.Body,
                ImageUrl = c.ImageUrl,
                TargetAudiences = audiences,
                DeepLink = c.DeepLink,
                ScheduledFor = c.ScheduledFor,
                Status = c.Status,
                SentByAdminId = c.SentByAdminId,
                SentByAdminName = c.SentByAdmin?.FullName ?? "Admin",
                TotalTargeted = c.TotalTargeted,
                AcceptedByFcm = c.AcceptedByFcm,
                DeviceFailed = c.DeviceFailed,
                DevicePruned = c.DevicePruned,
                OpenedCount = c.OpenedCount,
                FailureReason = c.FailureReason,
                CreatedAt = c.CreatedAt,
                SentAt = c.SentAt
            };
        }).ToList();

        return Ok(ApiResponse<List<NotificationCampaignDto>>.Ok(dtos));
    }

    /// <summary>
    /// Create and optionally dispatch a new push notification campaign
    /// </summary>
    [HttpPost("notifications/campaigns")]
    public async Task<ActionResult<ApiResponse<NotificationCampaignDto>>> CreateCampaign([FromBody] CreateNotificationCampaignRequest request)
    {
        if (string.IsNullOrWhiteSpace(request?.Title) || string.IsNullOrWhiteSpace(request?.Body))
            return BadRequest(ApiResponse<NotificationCampaignDto>.Fail("Title and Body are required."));

        long? adminId = null;
        var adminIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        if (!string.IsNullOrWhiteSpace(adminIdClaim) && long.TryParse(adminIdClaim, out var parsedAdminId))
        {
            adminId = parsedAdminId;
        }

        var campaign = new NotificationCampaign
        {
            Title = request.Title.Trim(),
            Body = request.Body.Trim(),
            ImageUrl = string.IsNullOrWhiteSpace(request.ImageUrl) ? null : request.ImageUrl.Trim(),
            TargetAudiences = System.Text.Json.JsonSerializer.Serialize(request.TargetAudiences ?? new List<string> { "ALL_CUSTOMERS" }),
            DeepLink = string.IsNullOrWhiteSpace(request.DeepLink) ? null : request.DeepLink.Trim(),
            ScheduledFor = request.ScheduledFor,
            Status = request.ScheduledFor.HasValue && request.ScheduledFor.Value > DateTime.UtcNow ? "SCHEDULED" : "PENDING",
            SentByAdminId = adminId,
            CreatedAt = DateTime.UtcNow
        };

        _db.NotificationCampaigns.Add(campaign);
        await _db.SaveChangesAsync();

        if (campaign.Status == "PENDING" && _notificationService != null)
        {
            var result = await _notificationService.ExecuteCampaignAsync(campaign.Id);
            return Ok(ApiResponse<NotificationCampaignDto>.Ok(result, "Campaign dispatched successfully."));
        }

        return Ok(ApiResponse<NotificationCampaignDto>.Ok(new NotificationCampaignDto
        {
            Id = campaign.Id,
            Title = campaign.Title,
            Body = campaign.Body,
            ImageUrl = campaign.ImageUrl,
            TargetAudiences = request.TargetAudiences ?? new List<string>(),
            DeepLink = campaign.DeepLink,
            ScheduledFor = campaign.ScheduledFor,
            Status = campaign.Status,
            CreatedAt = campaign.CreatedAt
        }, campaign.Status == "SCHEDULED" ? "Campaign scheduled successfully." : "Campaign saved."));
    }

    /// <summary>
    /// Clean up dummy test data and ensure phone numbers on real restaurants
    /// </summary>
    [HttpPost("cleanup-dummy-data")]
    public async Task<ActionResult<ApiResponse>> CleanupDummyData()
    {
        // 1. Clean up test restaurants created during automated tests
        var testRestaurants = await _db.Restaurants
            .Where(r => r.Name.StartsWith("Playwright") || r.Name.StartsWith("DB Test"))
            .ToListAsync();

        if (testRestaurants.Any())
        {
            var testRestIds = testRestaurants.Select(r => r.Id).ToList();

            var testItems = await _db.FoodItems.Where(f => testRestIds.Contains(f.RestaurantId)).ToListAsync();
            _db.FoodItems.RemoveRange(testItems);

            var testCats = await _db.RestaurantCategories.Where(c => testRestIds.Contains(c.RestaurantId)).ToListAsync();
            _db.RestaurantCategories.RemoveRange(testCats);

            var testOrders = await _db.FoodOrders.Where(o => testRestIds.Contains(o.RestaurantId)).ToListAsync();
            _db.FoodOrders.RemoveRange(testOrders);

            _db.Restaurants.RemoveRange(testRestaurants);
            await _db.SaveChangesAsync();
        }

        // 2. Set realistic verified phone numbers & addresses for active real restaurants
        var restaurants = await _db.Restaurants.Where(r => r.IsActive).ToListAsync();
        foreach (var r in restaurants)
        {
            if (r.Name.Contains("Meghana", StringComparison.OrdinalIgnoreCase))
            {
                r.Phone = "+919845012345";
                r.AddressLine = "5th Block, Koramangala";
                r.City = "Bengaluru";
            }
            else if (r.Name.Contains("Haldiram", StringComparison.OrdinalIgnoreCase))
            {
                r.Phone = "+911141517777";
                r.AddressLine = "Barakhamba Road, Connaught Place";
                r.City = "New Delhi";
            }
            else if (r.Name.Contains("Burger King", StringComparison.OrdinalIgnoreCase))
            {
                r.Phone = "+919820054321";
                r.AddressLine = "Sector 18 Market";
                r.City = "Noida";
            }
            else if (r.Name.Contains("Dosa Plaza", StringComparison.OrdinalIgnoreCase))
            {
                r.Phone = "+919833067890";
                r.AddressLine = "Indiranagar 100ft Road";
                r.City = "Bengaluru";
            }
            else if (r.Name.Contains("Pizza Hub", StringComparison.OrdinalIgnoreCase))
            {
                r.Phone = "+919876511223";
                r.AddressLine = "Chappan Dukan";
                r.City = "Indore";
            }
            else if (r.Name.Contains("Roll Junction", StringComparison.OrdinalIgnoreCase))
            {
                r.Phone = "+919810088990";
                r.AddressLine = "Hauz Khas Village";
                r.City = "New Delhi";
            }
            else if (r.Name.Contains("Sweet Tooth", StringComparison.OrdinalIgnoreCase))
            {
                r.Phone = "+919899044556";
                r.AddressLine = "Khan Market";
                r.City = "New Delhi";
            }
            else if (string.IsNullOrWhiteSpace(r.Phone))
            {
                r.Phone = "+919876543210";
            }
        }
        await _db.SaveChangesAsync();

        return Ok(ApiResponse.Ok("Dummy test restaurants removed and real restaurant phone numbers updated successfully."));
    }

    /// <summary>
    /// Hotel commission summary and ledger balances for Admin
    /// </summary>
    [HttpGet("hotel-commissions")]
    public async Task<ActionResult<ApiResponse<List<HotelCommissionSummaryDto>>>> GetHotelCommissions()
    {
        var defaultRateSetting = await _db.AppSettings.AsNoTracking().FirstOrDefaultAsync(s => s.SettingKey == "platform_commission_percent");
        var defaultRate = (defaultRateSetting != null && decimal.TryParse(defaultRateSetting.SettingValue, out var dr)) ? dr : 15.00m;

        var restaurants = await _db.Restaurants.AsNoTracking().OrderBy(r => r.Name).ToListAsync();
        var ledgers = await _db.HotelCommissionLedgers.AsNoTracking().ToListAsync();
        var deliveredOrders = await _db.FoodOrders.AsNoTracking().Where(o => o.Status == OrderStatus.Delivered).ToListAsync();

        var summaries = new List<HotelCommissionSummaryDto>();
        foreach (var r in restaurants)
        {
            var rLedgers = ledgers.Where(l => l.RestaurantId == r.Id).ToList();
            var rOrders = deliveredOrders.Where(o => o.RestaurantId == r.Id).ToList();
            var rate = r.CommissionRatePercent ?? defaultRate;
            var grossSales = rOrders.Sum(o => o.GrandTotal);
            var totalCommission = rLedgers.Sum(l => l.CommissionAmount);
            var settledAmount = rLedgers.Where(l => l.Status == "SETTLED").Sum(l => l.CommissionAmount);
            var pendingBalance = rLedgers.Where(l => l.Status == "PENDING").Sum(l => l.CommissionAmount);

            summaries.Add(new HotelCommissionSummaryDto
            {
                RestaurantId = r.Id,
                RestaurantName = r.Name,
                ConfiguredRatePercent = rate,
                GrossDeliveredSales = grossSales,
                TotalCommissionEarned = totalCommission,
                PendingCommissionBalance = pendingBalance,
                SettledCommissionAmount = settledAmount,
                DeliveredOrdersCount = rOrders.Count
            });
        }

        return Ok(ApiResponse<List<HotelCommissionSummaryDto>>.Ok(summaries));
    }

    /// <summary>
    /// Update prospective commission rate for a specific hotel
    /// </summary>
    [HttpPut("restaurants/{id:long}/commission-rate")]
    public async Task<ActionResult<ApiResponse>> UpdateHotelCommissionRate(long id, [FromBody] UpdateHotelCommissionRateRequest request)
    {
        if (request.CommissionRatePercent < 0 || request.CommissionRatePercent > 100)
            return BadRequest(ApiResponse.Fail("Commission rate percentage must be between 0 and 100"));

        var restaurant = await _db.Restaurants.FirstOrDefaultAsync(r => r.Id == id);
        if (restaurant == null)
            return NotFound(ApiResponse.Fail("Restaurant not found"));

        restaurant.CommissionRatePercent = Math.Round(request.CommissionRatePercent, 2);
        restaurant.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        return Ok(ApiResponse.Ok($"Commission rate for {restaurant.Name} updated to {restaurant.CommissionRatePercent:F2}% (applies prospectively)"));
    }

    /// <summary>
    /// Get detailed ledger entries for a hotel
    /// </summary>
    [HttpGet("hotel-commissions/{restaurantId:long}/ledger")]
    public async Task<ActionResult<ApiResponse<List<HotelCommissionLedgerEntryDto>>>> GetHotelLedger(long restaurantId)
    {
        var entries = await _db.HotelCommissionLedgers
            .Include(l => l.Restaurant)
            .Where(l => l.RestaurantId == restaurantId)
            .OrderByDescending(l => l.CreatedAt)
            .Take(100)
            .Select(l => new HotelCommissionLedgerEntryDto
            {
                Id = l.Id,
                RestaurantId = l.RestaurantId,
                RestaurantName = l.Restaurant.Name,
                FoodOrderId = l.FoodOrderId,
                OrderNumber = l.OrderNumber,
                CommissionBaseAmount = l.CommissionBaseAmount,
                CommissionRatePercent = l.CommissionRatePercent,
                CommissionAmount = l.CommissionAmount,
                NetHotelProceeds = l.NetHotelProceeds,
                PlatformFundedDiscount = l.PlatformFundedDiscount,
                Status = l.Status,
                SettlementBatchId = l.SettlementBatchId,
                CreatedAt = l.CreatedAt,
                SettledAt = l.SettledAt
            })
            .ToListAsync();

        return Ok(ApiResponse<List<HotelCommissionLedgerEntryDto>>.Ok(entries));
    }

    /// <summary>
    /// Get settlement batches
    /// </summary>
    [HttpGet("settlement-batches")]
    public async Task<ActionResult<ApiResponse<List<HotelSettlementBatch>>>> GetSettlementBatches([FromQuery] long? restaurantId)
    {
        var query = _db.HotelSettlementBatches
            .Include(b => b.Restaurant)
            .AsQueryable();

        if (restaurantId.HasValue && restaurantId.Value > 0)
        {
            query = query.Where(b => b.RestaurantId == restaurantId.Value);
        }

        var batches = await query.OrderByDescending(b => b.CreatedAt).Take(50).ToListAsync();
        return Ok(ApiResponse<List<HotelSettlementBatch>>.Ok(batches));
    }

    /// <summary>
    /// Create a collection / settlement batch for pending hotel commission entries
    /// </summary>
    [HttpPost("settlement-batches")]
    public async Task<ActionResult<ApiResponse<HotelSettlementBatch>>> CreateSettlementBatch([FromBody] CreateSettlementBatchRequest request)
    {
        if (request.RestaurantId <= 0)
            return BadRequest(ApiResponse<HotelSettlementBatch>.Fail("Restaurant ID is required"));

        var restaurant = await _db.Restaurants.FindAsync(request.RestaurantId);
        if (restaurant == null)
            return NotFound(ApiResponse<HotelSettlementBatch>.Fail("Restaurant not found"));

        if (request.ReferenceProof?.Length > 100)
            return BadRequest(ApiResponse<HotelSettlementBatch>.Fail("Receipt reference is limited to 100 characters"));
        var pStart = request.PeriodStart ?? DateTime.UnixEpoch;
        var pEnd = request.PeriodEnd ?? DateTime.UtcNow;
        if (pStart >= pEnd)
            return BadRequest(ApiResponse<HotelSettlementBatch>.Fail("Invalid settlement period"));

        var pendingEntries = await _db.HotelCommissionLedgers
            .Where(l => l.RestaurantId == request.RestaurantId && l.Status == "PENDING" &&
                l.SettlementBatchId == null && l.CreatedAt >= pStart && l.CreatedAt <= pEnd)
            .ToListAsync();

        if (!pendingEntries.Any())
            return BadRequest(ApiResponse<HotelSettlementBatch>.Fail("No pending ledger entries found for this hotel to batch"));

        var totalCommission = pendingEntries.Sum(e => e.CommissionAmount);
        var batch = new HotelSettlementBatch
        {
            BatchNumber = "SB-" + Guid.NewGuid().ToString("N")[..12].ToUpperInvariant(),
            RestaurantId = request.RestaurantId,
            PeriodStart = pStart,
            PeriodEnd = pEnd,
            OrderCount = pendingEntries.Count,
            TotalCommissionAmount = totalCommission,
            TotalSettledAmount = 0,
            ReferenceProof = request.ReferenceProof,
            Status = "PENDING_APPROVAL",
            CreatedAt = DateTime.UtcNow
        };

        // Save the batch and all assignments in a single EF transaction.
        _db.HotelSettlementBatches.Add(batch);
        foreach (var entry in pendingEntries) entry.SettlementBatch = batch;
        try { await _db.SaveChangesAsync(); }
        catch (DbUpdateConcurrencyException)
        {
            return Conflict(ApiResponse<HotelSettlementBatch>.Fail("Ledger changed. Refresh before creating a batch."));
        }

        return Ok(ApiResponse<HotelSettlementBatch>.Ok(batch, "Settlement batch created successfully"));
    }

    /// <summary>
    /// Approve settlement batch: transitions batch to APPROVED and ledger entries to SETTLED (deducts from pending balance)
    /// </summary>
    [HttpPost("settlement-batches/{batchId:long}/approve")]
    public async Task<ActionResult<ApiResponse<HotelSettlementBatch>>> ApproveSettlementBatch(long batchId, [FromBody] ApproveSettlementBatchRequest? request)
    {
        var batch = await _db.HotelSettlementBatches
            .Include(b => b.Restaurant)
            .FirstOrDefaultAsync(b => b.Id == batchId);

        if (batch == null)
            return NotFound(ApiResponse<HotelSettlementBatch>.Fail("Settlement batch not found"));

        if (batch.Status == "APPROVED")
            return Ok(ApiResponse<HotelSettlementBatch>.Ok(batch, "Batch is already approved"));

        var adminIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier);
        long? adminId = (adminIdClaim != null && long.TryParse(adminIdClaim.Value, out var aid)) ? aid : null;
        var adminName = User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";

        if (batch.Status != "PENDING_APPROVAL" || adminId == null)
            return Conflict(ApiResponse<HotelSettlementBatch>.Fail("Batch cannot be approved"));
        if (request?.ReferenceProof?.Length > 100)
            return BadRequest(ApiResponse<HotelSettlementBatch>.Fail("Receipt reference is limited to 100 characters"));
        if (string.IsNullOrWhiteSpace(request?.ReferenceProof) && string.IsNullOrWhiteSpace(batch.ReferenceProof))
            return BadRequest(ApiResponse<HotelSettlementBatch>.Fail("A collection reference is required for approval"));

        batch.TotalSettledAmount = batch.TotalCommissionAmount;
        batch.Status = "APPROVED";
        batch.ApprovedByAdminId = adminId;
        batch.ApprovedByAdminName = adminName;
        batch.ApprovedAt = DateTime.UtcNow;
        if (!string.IsNullOrWhiteSpace(request?.ReferenceProof))
            batch.ReferenceProof = request.ReferenceProof;

        var entries = await _db.HotelCommissionLedgers
            .Where(l => l.SettlementBatchId == batch.Id && l.Status == "PENDING")
            .ToListAsync();

        if (entries.Count == 0 || entries.Count != batch.OrderCount ||
            entries.Any(l => l.RestaurantId != batch.RestaurantId) ||
            entries.Sum(l => l.CommissionAmount) != batch.TotalCommissionAmount)
            return Conflict(ApiResponse<HotelSettlementBatch>.Fail("Ledger totals changed. Review this batch."));

        foreach (var entry in entries)
        {
            entry.Status = "SETTLED";
            entry.SettledAt = DateTime.UtcNow;
        }

        try { await _db.SaveChangesAsync(); }
        catch (DbUpdateConcurrencyException)
        {
            return Conflict(ApiResponse<HotelSettlementBatch>.Fail("Batch changed. Refresh before approving."));
        }
        return Ok(ApiResponse<HotelSettlementBatch>.Ok(batch, "Settlement batch approved. Pending balances updated."));
    }

    /// <summary>
    /// Ride Fare Configuration: Get all vehicle fare rules and options
    /// </summary>
    [HttpGet("ride-fares")]
    public async Task<ActionResult<ApiResponse<object>>> GetRideFares()
    {
        var rules = await _db.RideFareRules.AsNoTracking().ToListAsync();
        var options = await _db.RideFareOptions.AsNoTracking().ToListAsync();
        if (rules.Count == 0) rules = RideFareEngine.DefaultRules();
        if (options.Count == 0) options = RideFareEngine.DefaultOptions();

        return Ok(ApiResponse<object>.Ok(new { rules, options }));
    }

    /// <summary>
    /// Ride Fare Configuration: Update vehicle fare rule (BIKE, AUTO, CAB)
    /// </summary>
    [HttpPut("ride-fares/rules/{vehicleType}")]
    public async Task<ActionResult<ApiResponse<RideFareRule>>> UpdateRideFareRule(string vehicleType, [FromBody] RideFareRule updatedRule)
    {
        var typeUpper = vehicleType.Trim().ToUpperInvariant();
        if (typeUpper is not ("BIKE" or "AUTO" or "CAB"))
            return BadRequest(ApiResponse<RideFareRule>.Fail("Vehicle type must be BIKE, AUTO, or CAB"));

        if (updatedRule.MinimumFare < 0 || updatedRule.BaseFare < 0 || updatedRule.PerKmRate < 0 ||
            updatedRule.PerMinuteRate < 0 || updatedRule.BookingFee < 0 || updatedRule.PlatformFee < 0)
        {
            return BadRequest(ApiResponse<RideFareRule>.Fail("Fare amounts must be non-negative"));
        }

        var existing = await _db.RideFareRules.FirstOrDefaultAsync(r => r.VehicleType == typeUpper && r.City == "DEFAULT");
        if (existing == null)
        {
            existing = new RideFareRule
            {
                VehicleType = typeUpper,
                City = "DEFAULT",
                MinimumFare = updatedRule.MinimumFare,
                BaseFare = updatedRule.BaseFare,
                IncludedDistanceKm = updatedRule.IncludedDistanceKm,
                PerKmRate = updatedRule.PerKmRate,
                PerMinuteRate = updatedRule.PerMinuteRate,
                BookingFee = updatedRule.BookingFee,
                PlatformFee = updatedRule.PlatformFee,
                NightSurchargePercent = updatedRule.NightSurchargePercent,
                PeakMultiplier = updatedRule.PeakMultiplier > 0 ? updatedRule.PeakMultiplier : 1.0m,
                TaxPercentage = updatedRule.TaxPercentage,
                IsActive = updatedRule.IsActive
            };
            _db.RideFareRules.Add(existing);
        }
        else
        {
            existing.MinimumFare = updatedRule.MinimumFare;
            existing.BaseFare = updatedRule.BaseFare;
            existing.IncludedDistanceKm = updatedRule.IncludedDistanceKm;
            existing.PerKmRate = updatedRule.PerKmRate;
            existing.PerMinuteRate = updatedRule.PerMinuteRate;
            existing.BookingFee = updatedRule.BookingFee;
            existing.PlatformFee = updatedRule.PlatformFee;
            existing.NightSurchargePercent = updatedRule.NightSurchargePercent;
            existing.PeakMultiplier = updatedRule.PeakMultiplier > 0 ? updatedRule.PeakMultiplier : 1.0m;
            existing.TaxPercentage = updatedRule.TaxPercentage;
            existing.IsActive = updatedRule.IsActive;
        }

        var prefix = "ride_" + typeUpper.ToLowerInvariant();
        void SyncKey(string key, decimal val)
        {
            var s = _db.AppSettings.FirstOrDefault(a => a.SettingKey == key);
            if (s != null) { s.SettingValue = val.ToString("G"); s.UpdatedAt = DateTime.UtcNow; }
            else { _db.AppSettings.Add(new AppSetting { SettingKey = key, SettingValue = val.ToString("G"), UpdatedAt = DateTime.UtcNow }); }
        }

        SyncKey(prefix + "_base_fare", existing.BaseFare);
        SyncKey(prefix + "_per_km_rate", existing.PerKmRate);
        SyncKey(prefix + "_minimum_fare", existing.MinimumFare);

        await _db.SaveChangesAsync();
        return Ok(ApiResponse<RideFareRule>.Ok(existing, $"{typeUpper} fare rule updated successfully"));
    }

    /// <summary>List citizen role applications (DRIVER / RESTAURANT_OWNER) for admin review.</summary>
    [HttpGet("role-applications")]
    public async Task<ActionResult<ApiResponse<List<RoleApplicationDto>>>> ListRoleApplications([FromQuery] string? status = null)
    {
        var query = _db.RoleApplications.AsNoTracking().Include(a => a.User).AsQueryable();
        if (!string.IsNullOrWhiteSpace(status))
        {
            var st = status.Trim().ToUpperInvariant();
            query = query.Where(a => a.Status == st);
        }

        var list = await query.OrderByDescending(a => a.CreatedAt).Take(200).ToListAsync();
        return Ok(ApiResponse<List<RoleApplicationDto>>.Ok(
            list.Select(a => RoleApplicationService.ToDto(a, a.User)).ToList()));
    }

    [HttpPost("role-applications/{id:long}/approve")]
    public async Task<ActionResult<ApiResponse<RoleApplicationDto>>> ApproveRoleApplication(long id)
    {
        var adminIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        long.TryParse(adminIdClaim, out var adminId);
        var adminName = User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";

        var (app, error) = await _roleApplications.ApproveAsync(id, adminId, adminName);
        if (error != null || app == null)
            return BadRequest(ApiResponse<RoleApplicationDto>.Fail(error ?? "Approve failed"));

        if (_notificationService != null)
        {
            string title;
            string body;
            if (app.RequestedRole == RoleNames.Driver)
            {
                var vLabel = string.IsNullOrWhiteSpace(app.VehicleType) ? "vehicle" : app.VehicleType;
                title = "Rider vehicle approved";
                body =
                    $"Your {vLabel} application was approved" +
                    (string.IsNullOrWhiteSpace(app.VehicleRegistrationNumber)
                        ? "."
                        : $" ({app.VehicleRegistrationNumber}).") +
                    " Open Profile → switch to Rider to use it. You can also apply for another vehicle anytime.";
            }
            else if (app.RequestedRole == RoleNames.HotelOwner)
            {
                title = "Hotel approved";
                body = $"{app.HotelName} is approved. Open Hotels → Manage property to add room types and set rates.";
            }
            else
            {
                var outlet = string.IsNullOrWhiteSpace(app.HotelName) ? "outlet" : app.HotelName;
                title = "Hotel / cafe outlet approved";
                body =
                    $"\"{outlet}\" was approved. Open Profile → Restaurant Owner to manage it. You can apply for another hotel or cafe anytime.";
            }
            try
            {
                await _notificationService.SendPushNotificationAsync(
                    app.UserId,
                    title,
                    body,
                    "ROLE_APPLICATION",
                    app.Id.ToString());
            }
            catch
            {
                // Approval already committed; notification failure must not fail the API.
            }
        }

        return Ok(ApiResponse<RoleApplicationDto>.Ok(RoleApplicationService.ToDto(app, app.User), "Application approved; role granted"));
    }

    [HttpPost("role-applications/{id:long}/reject")]
    public async Task<ActionResult<ApiResponse<RoleApplicationDto>>> RejectRoleApplication(long id, [FromBody] RejectRoleApplicationRequest? request)
    {
        var adminIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        long.TryParse(adminIdClaim, out var adminId);
        var adminName = User.FindFirst(System.Security.Claims.ClaimTypes.Name)?.Value ?? "Admin";

        var (app, error) = await _roleApplications.RejectAsync(id, adminId, adminName, request?.AdminNotes);
        if (error != null || app == null)
            return BadRequest(ApiResponse<RoleApplicationDto>.Fail(error ?? "Reject failed"));

        if (_notificationService != null)
        {
            var roleLabel = app.RequestedRole == RoleNames.Driver
                ? "Rider / Captain"
                : "Hotel / Restaurant";
            var notes = string.IsNullOrWhiteSpace(app.AdminNotes) ? "" : $" Reason: {app.AdminNotes.Trim()}";
            var title = $"{roleLabel} application rejected";
            var body = $"Your application was not approved.{notes} You can open Profile and apply again.";
            try
            {
                await _notificationService.SendPushNotificationAsync(
                    app.UserId,
                    title,
                    body,
                    "ROLE_APPLICATION",
                    app.Id.ToString());
            }
            catch
            {
                // Rejection already committed; notification failure must not fail the API.
            }
        }

        return Ok(ApiResponse<RoleApplicationDto>.Ok(RoleApplicationService.ToDto(app), "Application rejected"));
    }
}
