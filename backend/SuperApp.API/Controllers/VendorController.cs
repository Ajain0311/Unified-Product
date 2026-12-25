using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SuperApp.API.Data;
using SuperApp.API.DTOs;
using SuperApp.API.Models;
using SuperApp.API.Hubs;
using SuperApp.API.Services;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.Authorization;

namespace SuperApp.API.Controllers;

[Authorize]
[ApiController]
[Route("api/[controller]")]
public class VendorController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly IHubContext<OrderStatusHub> _orderHub;
    private readonly IHubContext<RideTrackingHub>? _rideHub;
    private readonly INotificationService? _notifications;

    public VendorController(
        AppDbContext db,
        IHubContext<OrderStatusHub> orderHub,
        IHubContext<RideTrackingHub>? rideHub = null,
        INotificationService? notifications = null)
    {
        _db = db;
        _orderHub = orderHub;
        _rideHub = rideHub;
        _notifications = notifications;
    }

    private async Task<List<long>> GetAuthorizedRestaurantIdsAsync()
    {
        var claim = User.FindFirst(ClaimTypes.NameIdentifier);
        if (claim == null || !long.TryParse(claim.Value, out var userId))
            return new List<long>();

        var userRestaurantIds = await _db.RestaurantUsers
            .Where(ru => ru.UserId == userId && ru.IsActive)
            .Select(ru => ru.RestaurantId)
            .ToListAsync();

        if (userRestaurantIds.Any())
            return userRestaurantIds;

        if (User.IsInRole(RoleNames.Admin))
        {
            return await _db.Restaurants.Where(r => r.IsActive).Select(r => r.Id).ToListAsync();
        }

        return new List<long>();
    }

    private async Task<Restaurant?> GetAuthorizedRestaurantAsync()
    {
        var claim = User.FindFirst(ClaimTypes.NameIdentifier);
        if (claim == null || !long.TryParse(claim.Value, out var userId))
            return null;

        // Check if user is explicitly mapped via RestaurantUsers
        var mapping = await _db.RestaurantUsers
            .Include(ru => ru.Restaurant)
            .FirstOrDefaultAsync(ru => ru.UserId == userId && ru.IsActive);

        if (mapping != null && mapping.Restaurant != null)
            return mapping.Restaurant;

        // System administrators are authorized to access the primary active restaurant
        if (User.IsInRole(RoleNames.Admin))
        {
            return await _db.Restaurants.FirstOrDefaultAsync(r => r.IsActive);
        }

        // Restaurant owner MUST be mapped through RestaurantUsers. No fallback.
        return null;
    }

    /// <summary>
    /// Get vendor restaurant profile
    /// </summary>
    [HttpGet("my-restaurant")]
    public async Task<ActionResult<ApiResponse<RestaurantDetailDto>>> GetMyRestaurant()
    {
        var restaurant = await GetAuthorizedRestaurantAsync();
        if (restaurant == null)
            return StatusCode(StatusCodes.Status403Forbidden, ApiResponse<RestaurantDetailDto>.Fail("Restaurant not found or not authorized"));

        return Ok(ApiResponse<RestaurantDetailDto>.Ok(new RestaurantDetailDto
        {
            Id = restaurant.Id,
            Name = restaurant.Name,
            Description = restaurant.Description,
            ImageUrl = restaurant.ImageUrl,
            AddressLine = restaurant.AddressLine,
            City = restaurant.City,
            Rating = restaurant.Rating,
            TotalRatings = restaurant.TotalRatings,
            IsVeg = restaurant.IsVeg,
            MinOrderAmount = restaurant.MinOrderAmount,
            DeliveryFee = restaurant.DeliveryFee,
            AvgDeliveryTimeMinutes = restaurant.AvgDeliveryTimeMinutes,
            IsFeatured = restaurant.IsFeatured,
            OpeningTime = restaurant.OpeningTime,
            ClosingTime = restaurant.ClosingTime
        }));
    }

    /// <summary>
    /// Minimal API: Master CRUD operations for Food Items using action pattern (ADD, EDIT, DELETE, STATUS)
    /// </summary>
    [HttpPost("food-items")]
    public async Task<ActionResult<ApiResponse>> ManageFoodItem([FromBody] VendorFoodItemActionRequest request)
    {
        var restaurant = await GetAuthorizedRestaurantAsync();
        if (restaurant == null)
            return StatusCode(StatusCodes.Status403Forbidden, ApiResponse.Fail("Restaurant not found or not authorized"));

        var action = request.Action?.ToUpperInvariant() ?? string.Empty;

        switch (action)
        {
            case "ADD":
                if (string.IsNullOrWhiteSpace(request.Name) || !request.BasePrice.HasValue || !request.RestaurantCategoryId.HasValue)
                    return BadRequest(ApiResponse.Fail("Name, BasePrice, and Category are required"));
                if (request.BasePrice.Value < 0)
                    return BadRequest(ApiResponse.Fail("BasePrice must be >= 0"));
                if (request.DiscountPercent.HasValue && (request.DiscountPercent.Value < 0 || request.DiscountPercent.Value > 100))
                    return BadRequest(ApiResponse.Fail("DiscountPercent must be between 0 and 100"));

                var category = await _db.RestaurantCategories.FirstOrDefaultAsync(c =>
                    c.Id == request.RestaurantCategoryId.Value && c.RestaurantId == restaurant.Id);

                if (category == null)
                    return BadRequest(ApiResponse.Fail("Category does not belong to this restaurant"));

                var newItem = new FoodItem
                {
                    RestaurantId = restaurant.Id,
                    RestaurantCategoryId = request.RestaurantCategoryId.Value,
                    Name = request.Name.Trim(),
                    Description = request.Description,
                    ImageUrl = request.ImageUrl,
                    BasePrice = request.BasePrice.Value,
                    DiscountPercent = request.DiscountPercent ?? 0,
                    IsVeg = request.IsVeg ?? false,
                    IsAvailable = request.IsAvailable ?? true,
                    IsBestseller = request.IsBestseller ?? false,
                    IsCustomizable = request.IsCustomizable ?? false,
                    IsActive = true,
                    CreatedAt = DateTime.UtcNow
                };
                _db.FoodItems.Add(newItem);
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok("Food item added successfully"));

            case "EDIT":
                if (!request.Id.HasValue)
                    return BadRequest(ApiResponse.Fail("Item Id is required"));

                var item = await _db.FoodItems.FirstOrDefaultAsync(f => f.Id == request.Id.Value && f.RestaurantId == restaurant.Id);
                if (item == null)
                    return NotFound(ApiResponse.Fail("Item not found in this restaurant"));

                if (request.BasePrice.HasValue && request.BasePrice.Value < 0)
                    return BadRequest(ApiResponse.Fail("BasePrice must be >= 0"));
                if (request.DiscountPercent.HasValue && (request.DiscountPercent.Value < 0 || request.DiscountPercent.Value > 100))
                    return BadRequest(ApiResponse.Fail("DiscountPercent must be between 0 and 100"));
                if (request.RestaurantCategoryId.HasValue)
                {
                    var moveCat = await _db.RestaurantCategories.AnyAsync(c =>
                        c.Id == request.RestaurantCategoryId.Value && c.RestaurantId == restaurant.Id);
                    if (!moveCat)
                        return BadRequest(ApiResponse.Fail("Category does not belong to this restaurant"));
                    item.RestaurantCategoryId = request.RestaurantCategoryId.Value;
                }

                if (!string.IsNullOrWhiteSpace(request.Name)) item.Name = request.Name.Trim();
                if (request.Description != null) item.Description = request.Description;
                if (request.ImageUrl != null) item.ImageUrl = request.ImageUrl;
                if (request.BasePrice.HasValue) item.BasePrice = request.BasePrice.Value;
                if (request.DiscountPercent.HasValue) item.DiscountPercent = request.DiscountPercent.Value;
                if (request.IsVeg.HasValue) item.IsVeg = request.IsVeg.Value;
                if (request.IsAvailable.HasValue) item.IsAvailable = request.IsAvailable.Value;
                if (request.IsBestseller.HasValue) item.IsBestseller = request.IsBestseller.Value;
                item.UpdatedAt = DateTime.UtcNow;

                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok("Food item updated successfully"));

            case "DELETE":
                if (!request.Id.HasValue)
                    return BadRequest(ApiResponse.Fail("Item Id is required"));

                var toDelete = await _db.FoodItems.FirstOrDefaultAsync(f => f.Id == request.Id.Value && f.RestaurantId == restaurant.Id);
                if (toDelete == null)
                    return NotFound(ApiResponse.Fail("Item not found"));

                toDelete.IsActive = false; // Soft delete
                toDelete.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok("Food item removed successfully"));

            case "STATUS":
                if (!request.Id.HasValue || !request.IsAvailable.HasValue)
                    return BadRequest(ApiResponse.Fail("Item Id and IsAvailable status are required"));

                var toToggle = await _db.FoodItems.FirstOrDefaultAsync(f => f.Id == request.Id.Value && f.RestaurantId == restaurant.Id);
                if (toToggle == null)
                    return NotFound(ApiResponse.Fail("Item not found"));

                toToggle.IsAvailable = request.IsAvailable.Value;
                toToggle.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok($"Item availability changed to {request.IsAvailable.Value}"));

            default:
                return BadRequest(ApiResponse.Fail($"Unknown action: '{request.Action}'. Expected ADD, EDIT, DELETE, or STATUS"));
        }
    }

    /// <summary>
    /// Get kitchen orders for the vendor (strictly isolated to owner's authorized restaurants)
    /// </summary>
    [HttpGet("orders")]
    public async Task<ActionResult<ApiResponse<List<FoodOrderDto>>>> GetVendorOrders([FromQuery] string? status, [FromQuery] long? restaurantId)
    {
        var authorizedRestaurantIds = await GetAuthorizedRestaurantIdsAsync();
        if (!authorizedRestaurantIds.Any())
            return Forbid();

        if (restaurantId.HasValue && !authorizedRestaurantIds.Contains(restaurantId.Value))
            return Forbid();

        var targetIds = restaurantId.HasValue ? new List<long> { restaurantId.Value } : authorizedRestaurantIds;

        var query = _db.FoodOrders
            .Include(o => o.Items)
            .Include(o => o.Restaurant)
            .Include(o => o.Address)
            .Include(o => o.Driver).ThenInclude(d => d!.User)
            .Where(o => targetIds.Contains(o.RestaurantId))
            .AsQueryable();

        if (!string.IsNullOrWhiteSpace(status))
        {
            query = query.Where(o => o.Status.ToUpper() == status.Trim().ToUpper());
        }

        var orders = await query
            .OrderByDescending(o => o.CreatedAt)
            .Take(100)
            .Select(o => new FoodOrderDto
            {
                Id = o.Id,
                OrderNumber = o.OrderNumber,
                RestaurantId = o.RestaurantId,
                RestaurantName = o.Restaurant.Name,
                RestaurantPhone = o.Restaurant.Phone,
                DeliveryAddress = o.Address != null ? $"{o.Address.AddressLine1}, {o.Address.City}" : null,
                Status = o.Status,
                SubTotal = o.SubTotal,
                DiscountAmount = o.DiscountAmount,
                CouponDiscount = o.CouponDiscount,
                DeliveryFee = o.DeliveryFee,
                TaxAmount = o.TaxAmount,
                GrandTotal = o.GrandTotal,
                PaymentMethod = o.PaymentMethod,
                PaymentStatus = o.PaymentStatus,
                DriverId = o.DriverId,
                DriverName = o.Driver != null && o.Driver.User != null ? o.Driver.User.FullName : null,
                Notes = o.Notes,
                EstimatedDeliveryMinutes = o.EstimatedDeliveryMinutes,
                CreatedAt = o.CreatedAt,
                Items = o.Items.Select(i => new FoodOrderItemDto
                {
                    Id = i.Id,
                    FoodItemId = i.FoodItemId,
                    ItemName = i.ItemName,
                    Quantity = i.Quantity,
                    UnitPrice = i.UnitPrice,
                    VariantName = i.VariantName,
                    VariantPrice = i.VariantPrice,
                    AddonsSummary = i.AddonsJson,
                    TotalPrice = i.TotalPrice
                }).ToList()
            })
            .ToListAsync();

        return Ok(ApiResponse<List<FoodOrderDto>>.Ok(orders));
    }

    /// <summary>
    /// Update kitchen order status (ACCEPTED, PREPARING, READY, CANCELLED)
    /// </summary>
    [HttpPut("orders/{id:long}/status")]
    public async Task<ActionResult<ApiResponse>> UpdateOrderStatus(long id, [FromBody] UpdateOrderStatusRequest request)
    {
        var authorizedRestaurantIds = await GetAuthorizedRestaurantIdsAsync();
        if (!authorizedRestaurantIds.Any())
            return Forbid();

        var order = await _db.FoodOrders.Include(o => o.Restaurant).FirstOrDefaultAsync(o => o.Id == id);
        if (order == null)
            return NotFound(ApiResponse.Fail("Order not found"));

        if (!authorizedRestaurantIds.Contains(order.RestaurantId))
            return Forbid();

        var currentStatus = order.Status.Trim().ToUpperInvariant();
        var targetStatus = request.Status?.Trim().ToUpperInvariant() ?? string.Empty;

        // Hotel self-delivery: kitchen owns the full lifecycle (no captain food dispatch).
        // PENDING -> ACCEPTED, CANCELLED
        // ACCEPTED -> PREPARING, CANCELLED
        // PREPARING -> READY, CANCELLED
        // READY -> DELIVERED, CANCELLED
        // PICKED_UP (legacy) -> DELIVERED, CANCELLED blocked after pickup historically; cancel still blocked after PICKED_UP
        if (targetStatus == OrderStatus.Accepted
            && string.Equals(order.PaymentMethod, "ONLINE", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(order.PaymentStatus, "PAID", StringComparison.OrdinalIgnoreCase))
        {
            return BadRequest(ApiResponse.Fail("Online payment is not verified yet. Order cannot be accepted."));
        }

        if (targetStatus == OrderStatus.Cancelled && !FoodOrderCancellation.CanVendorCancel(currentStatus))
        {
            return BadRequest(ApiResponse.Fail("Order cannot be cancelled after pickup / out for delivery"));
        }

        if (targetStatus == OrderStatus.Delivered && order.DriverId != null)
            return Conflict(ApiResponse.Fail("The assigned captain must complete this delivery."));
        bool isValidTransition = (currentStatus, targetStatus) switch
        {
            (OrderStatus.Pending, OrderStatus.Accepted) => true,
            (OrderStatus.Pending, OrderStatus.Cancelled) => true,
            (OrderStatus.Accepted, OrderStatus.Preparing) => true,
            (OrderStatus.Accepted, OrderStatus.Cancelled) => true,
            (OrderStatus.Preparing, OrderStatus.Ready) => true,
            (OrderStatus.Preparing, OrderStatus.Cancelled) => true,
            (OrderStatus.Ready, OrderStatus.Delivered) => true,
            (OrderStatus.Ready, OrderStatus.Cancelled) => true,
            (OrderStatus.PickedUp, OrderStatus.Delivered) => true,
            _ => false
        };

        if (!isValidTransition)
        {
            if (targetStatus == OrderStatus.Accepted && currentStatus != OrderStatus.Pending)
            {
                return Conflict(ApiResponse.Fail($"Order #{order.OrderNumber} is no longer pending or has already been accepted by another staff member."));
            }
            return BadRequest(ApiResponse.Fail($"Invalid status transition from '{currentStatus}' to '{targetStatus}'"));
        }

        if (_db.Database.ProviderName?.Contains("InMemory", StringComparison.OrdinalIgnoreCase) == true)
        {
            if (order.Status != currentStatus)
            {
                return Conflict(ApiResponse.Fail($"Order #{order.OrderNumber} was updated by another request."));
            }
            order.Status = targetStatus;
        }
        else
        {
            var claimed = await _db.FoodOrders
                .Where(o => o.Id == order.Id && o.Status == currentStatus &&
                    (targetStatus != OrderStatus.Delivered || o.DriverId == null))
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(o => o.Status, targetStatus)
                    .SetProperty(o => o.UpdatedAt, DateTime.UtcNow));
            if (claimed == 0)
                return Conflict(ApiResponse.Fail($"Order #{order.OrderNumber} was updated by another request."));

            order.Status = targetStatus;
            _db.Entry(order).Property(o => o.Status).IsModified = false;
        }

        // Requirement 3.B: COD status transition on delivery
        if (string.Equals(targetStatus, OrderStatus.Delivered, StringComparison.OrdinalIgnoreCase))
        {
            if (string.Equals(order.PaymentMethod, "COD", StringComparison.OrdinalIgnoreCase) &&
                string.Equals(order.PaymentStatus, "PENDING", StringComparison.OrdinalIgnoreCase))
            {
                order.PaymentStatus = "PAID";
            }
        }

        order.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        if (string.Equals(targetStatus, OrderStatus.Cancelled, StringComparison.OrdinalIgnoreCase))
        {
            // Clear captain assignment + SignalR pool/kitchen/customer (avoids stuck active food job).
            var previousDriverId = await FoodOrderCancellation.ReleaseCaptainAndNotifyAsync(
                _db, order, _orderHub, _rideHub, cancelledBy: "vendor");
            await _db.SaveChangesAsync();

            long? actingUserId = null;
            var claim = User.FindFirst(ClaimTypes.NameIdentifier);
            if (claim != null && long.TryParse(claim.Value, out var uid))
                actingUserId = uid;

            try
            {
                await FoodOrderCancellation.NotifyCancelStakeholdersAsync(
                    _db, order, previousDriverId, cancelledBy: "vendor", _notifications, actingUserId);
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[Vendor] Cancel stakeholder notify failed for order {order.Id}: {ex.Message}");
            }

            return Ok(ApiResponse.Ok($"Order status updated to {targetStatus}"));
        }

        // Broadcast to customer tracking screen via OrderStatusHub
        await _orderHub.Clients.Group($"order-{order.Id}").SendAsync("OrderStatusUpdated", new
        {
            orderId = order.Id,
            status = targetStatus,
            message = $"Order is now {targetStatus}",
            estimatedMinutes = order.EstimatedDeliveryMinutes,
            updatedAt = DateTime.UtcNow
        });

        // Broadcast to restaurant kitchen group to sync across all kitchen staff screens
        await _orderHub.Clients.Group($"restaurant-{order.RestaurantId}").SendAsync("OrderAcceptedByOther", new
        {
            orderId = order.Id,
            status = targetStatus,
            updatedAt = DateTime.UtcNow
        });

        // Broadcast ready COD/paid orders to online captains immediately and wake closed captain apps.
        if (string.Equals(targetStatus, OrderStatus.Ready, StringComparison.OrdinalIgnoreCase)
            && order.DriverId == null
            && (string.Equals(order.PaymentMethod, "COD", StringComparison.OrdinalIgnoreCase)
                || string.Equals(order.PaymentStatus, "PAID", StringComparison.OrdinalIgnoreCase)))
        {
            if (_rideHub != null)
            {
                try
                {
                    await _rideHub.Clients.Group("drivers-pool").SendAsync("FoodDeliveryAvailable", new
                    {
                        orderId = order.Id,
                        orderNumber = order.OrderNumber,
                        restaurantName = order.Restaurant?.Name ?? "Restaurant",
                        grandTotal = order.GrandTotal,
                        paymentMethod = order.PaymentMethod,
                        status = targetStatus,
                        updatedAt = DateTime.UtcNow
                    });
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"[Vendor] FoodDeliveryAvailable broadcast failed for order {order.Id}: {ex.Message}");
                }
            }

            if (_notifications != null)
            {
                try
                {
                    await _notifications.SendBroadcastNotificationAsync(
                        "New food delivery ready!",
                        $"Order #{order.OrderNumber} from {order.Restaurant?.Name ?? "Restaurant"} (₹{order.GrandTotal:F0}) is ready for pickup.",
                        "FOOD_DELIVERY_REQUEST",
                        persistInApp: true,
                        referenceId: order.Id.ToString(),
                        excludeUserId: order.UserId,
                        targetRole: RoleNames.Driver);
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"[Vendor] FOOD_DELIVERY_REQUEST push failed for order {order.Id}: {ex.Message}");
                }
            }
        }

        if (string.Equals(targetStatus, OrderStatus.Delivered, StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                await HotelCommissionLedgerService.RecordDeliveryCommissionAsync(_db, order.Id);
            }
            catch (Exception ex)
            {
                // Commission must not block delivery confirmation for the kitchen.
                Console.Error.WriteLine($"[Vendor] Commission recording failed for order {order.Id}: {ex.Message}");
            }
        }

        try
        {
            string notifTitle = targetStatus switch
            {
                "ACCEPTED" => "Chef ne tadka laga diya hai! 🔥",
                "PREPARING" => "Khana bhati par chadh chuka hai! 🍲",
                "READY" => "Khana pack ho gaya! Hotel se delivery nikalne wali hai! 🛵",
                "PICKED_UP" => "Aapka order delivery pe hai! 🛵💨",
                "DELIVERED" => "Dastak ho chuki hai! 🚪😋 Pet bhar ke khao!",
                _ => $"Order update: {targetStatus}"
            };
            string notifBody = targetStatus switch
            {
                "ACCEPTED" => $"{order.Restaurant?.Name ?? "Restaurant"} ne aapka order accept kar liya hai! Masale bhun rahe hain! 😋",
                "PREPARING" => "Aapka khana ban raha hai, khushbu mast aa rahi hai! Bas thodi der aur!",
                "READY" => "Garma-garam khana ready hai — restaurant khud deliver karega!",
                "PICKED_UP" => "Order aapki taraf nikal chuka hai. Bas 5-10 minute!",
                "DELIVERED" => "Khana kaisa laga? Review deke chef ka din bana do! ❤️",
                _ => $"Aapka order #{order.OrderNumber} ab {targetStatus} hai."
            };

            var notification = new Notification
            {
                UserId = order.UserId,
                Title = notifTitle,
                Body = notifBody,
                Type = "FOOD_ORDER",
                ReferenceId = order.OrderNumber,
                IsRead = false,
                CreatedAt = DateTime.UtcNow
            };
            _db.Notifications.Add(notification);
            await _db.SaveChangesAsync();
            if (_notifications != null) await _notifications.SendSavedNotificationAsync(notification);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[Vendor] Status notification failed for order {order.Id}: {ex.Message}");
        }

        return Ok(ApiResponse.Ok($"Order status updated to {targetStatus}"));
    }

    /// <summary>
    /// Get vendor analytics & dashboard metrics
    /// </summary>
    [HttpGet("dashboard")]
    public async Task<ActionResult<ApiResponse<VendorDashboardDto>>> GetVendorDashboard()
    {
        var restaurant = await GetAuthorizedRestaurantAsync();
        if (restaurant == null)
            return StatusCode(StatusCodes.Status403Forbidden, ApiResponse<VendorDashboardDto>.Fail("Restaurant not found or not authorized"));

        var today = DateTime.UtcNow.Date;

        var orders = await _db.FoodOrders
            .Where(o => o.RestaurantId == restaurant.Id && o.CreatedAt >= today)
            .ToListAsync();

        var activeMenuItems = await _db.FoodItems
            .CountAsync(f => f.RestaurantId == restaurant.Id && f.IsActive && f.IsAvailable);

        var pendingCount = orders.Count(o => o.Status == OrderStatus.Pending || o.Status == OrderStatus.Accepted || o.Status == OrderStatus.Preparing);
        var completedCount = orders.Count(o => o.Status == OrderStatus.Delivered);
        var todaySales = orders.Where(o => o.Status != OrderStatus.Cancelled).Sum(o => o.GrandTotal);

        return Ok(ApiResponse<VendorDashboardDto>.Ok(new VendorDashboardDto
        {
            RestaurantName = restaurant.Name,
            TodayOrdersCount = orders.Count,
            PendingOrdersCount = pendingCount,
            CompletedOrdersCount = completedCount,
            TodaySalesAmount = todaySales,
            ActiveMenuItemsCount = activeMenuItems
        }));
    }

    /// <summary>
    /// Toggle restaurant open/closed status
    /// </summary>
    [HttpPost("toggle-status")]
    public async Task<ActionResult<ApiResponse<bool>>> ToggleStatus([FromBody] ToggleRestaurantStatusRequest request)
    {
        if (request?.IsOpen is null)
            return BadRequest(ApiResponse<bool>.Fail("isOpen is required (true or false)"));

        var restaurant = await GetAuthorizedRestaurantAsync();
        if (restaurant == null)
            return StatusCode(StatusCodes.Status403Forbidden, ApiResponse<bool>.Fail("Restaurant not found or not authorized"));

        restaurant.IsActive = request.IsOpen.Value;
        restaurant.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        return Ok(ApiResponse<bool>.Ok(restaurant.IsActive, restaurant.IsActive ? "Restaurant is now OPEN" : "Restaurant is now CLOSED"));
    }

    /// <summary>
    /// Get restaurant menu categories and items for vendor management
    /// </summary>
    [HttpGet("menu")]
    public async Task<ActionResult<ApiResponse<List<RestaurantCategoryDto>>>> GetVendorMenu()
    {
        var restaurant = await GetAuthorizedRestaurantAsync();
        if (restaurant == null)
            return StatusCode(StatusCodes.Status403Forbidden, ApiResponse<List<RestaurantCategoryDto>>.Fail("Restaurant not found or not authorized"));

        var categories = await _db.RestaurantCategories
            .Include(c => c.FoodItems.Where(f => f.IsActive))
            .Where(c => c.RestaurantId == restaurant.Id && c.IsActive)
            .OrderBy(c => c.SortOrder)
            .Select(c => new RestaurantCategoryDto
            {
                Id = c.Id,
                Name = c.Name,
                Description = c.Description,
                SortOrder = c.SortOrder,
                Items = c.FoodItems.Select(f => new FoodItemDto
                {
                    Id = f.Id,
                    RestaurantId = restaurant.Id,
                    RestaurantCategoryId = c.Id,
                    Name = f.Name,
                    Description = f.Description,
                    ImageUrl = f.ImageUrl,
                    BasePrice = f.BasePrice,
                    DiscountPercent = f.DiscountPercent,
                    DiscountedPrice = f.BasePrice * (1 - (f.DiscountPercent / 100m)),
                    IsVeg = f.IsVeg,
                    IsAvailable = f.IsAvailable,
                    IsBestseller = f.IsBestseller,
                    IsCustomizable = f.IsCustomizable
                }).ToList()
            })
            .ToListAsync();

        return Ok(ApiResponse<List<RestaurantCategoryDto>>.Ok(categories));
    }

    /// <summary>
    /// Get vendor settled earnings
    /// </summary>
    [HttpGet("earnings")]
    public async Task<ActionResult<ApiResponse<object>>> GetEarnings()
    {
        var restaurant = await GetAuthorizedRestaurantAsync();
        if (restaurant == null)
            return StatusCode(StatusCodes.Status403Forbidden, ApiResponse<object>.Fail("Restaurant not found or not authorized"));

        var deliveredOrders = await _db.FoodOrders
            .Where(o => o.RestaurantId == restaurant.Id && o.Status == OrderStatus.Delivered)
            .ToListAsync();

        var hotelRatePercent = await SuperApp.API.Services.HotelCommissionLedgerService.ResolveCommissionRateAsync(_db, restaurant.Id);
        var totalRevenue = deliveredOrders.Sum(o => o.SubTotal - o.DiscountAmount);
        var commission = Math.Round(totalRevenue * (hotelRatePercent / 100m), 2);
        var netPayout = totalRevenue - commission;

        var ledgers = await _db.HotelCommissionLedgers
            .Where(l => l.RestaurantId == restaurant.Id)
            .OrderByDescending(l => l.CreatedAt)
            .Take(50)
            .Select(l => new
            {
                id = l.Id,
                orderNumber = l.OrderNumber,
                grossAmount = l.CommissionBaseAmount,
                commissionRate = l.CommissionRatePercent,
                commissionAmount = l.CommissionAmount,
                netProceeds = l.NetHotelProceeds,
                status = l.Status,
                settlementBatchId = l.SettlementBatchId,
                createdAt = l.CreatedAt,
                settledAt = l.SettledAt
            })
            .ToListAsync();

        var batches = await _db.HotelSettlementBatches
            .Where(b => b.RestaurantId == restaurant.Id)
            .OrderByDescending(b => b.CreatedAt)
            .Take(20)
            .Select(b => new
            {
                id = b.Id,
                batchNumber = b.BatchNumber,
                orderCount = b.OrderCount,
                settledAmount = b.TotalSettledAmount,
                referenceProof = b.ReferenceProof,
                status = b.Status,
                createdAt = b.CreatedAt,
                approvedAt = b.ApprovedAt
            })
            .ToListAsync();

        var pendingCollectible = await _db.HotelCommissionLedgers
            .Where(l => l.RestaurantId == restaurant.Id && l.Status == "PENDING")
            .SumAsync(l => (decimal?)l.CommissionAmount) ?? 0;

        return Ok(ApiResponse<object>.Ok(new
        {
            totalOrders = deliveredOrders.Count,
            grossSales = totalRevenue,
            commissionDeducted = commission,
            pendingCommissionDues = pendingCollectible,
            netEarnings = netPayout,
            settlementStatus = pendingCollectible > 0 ? "PENDING_DUES" : "UP_TO_DATE",
            batches = batches,
            ledger = ledgers
        }));
    }

    /// <summary>
    /// Get vendor settlements and approved payout batches
    /// </summary>
    [HttpGet("settlements")]
    public async Task<ActionResult<ApiResponse<object>>> GetSettlements()
    {
        return await GetEarnings();
    }

    /// <summary>
    /// Category management for restaurant owner: ADD, EDIT, DELETE
    /// </summary>
    [HttpPost("categories")]
    public async Task<ActionResult<ApiResponse>> ManageCategory([FromBody] VendorCategoryActionRequest request)
    {
        var restaurant = await GetAuthorizedRestaurantAsync();
        if (restaurant == null)
            return StatusCode(StatusCodes.Status403Forbidden, ApiResponse.Fail("Restaurant not found or not authorized"));

        var action = request.Action?.ToUpperInvariant() ?? string.Empty;
        switch (action)
        {
            case "ADD":
                if (string.IsNullOrWhiteSpace(request.Name))
                    return BadRequest(ApiResponse.Fail("Category Name is required"));

                var newCat = new RestaurantCategory
                {
                    RestaurantId = restaurant.Id,
                    Name = request.Name.Trim(),
                    Description = request.Description?.Trim(),
                    SortOrder = request.SortOrder ?? 0,
                    IsActive = true,
                    CreatedAt = DateTime.UtcNow
                };
                _db.RestaurantCategories.Add(newCat);
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok("Category created successfully"));

            case "EDIT":
                if (!request.Id.HasValue)
                    return BadRequest(ApiResponse.Fail("Category ID is required for EDIT"));

                var catToEdit = await _db.RestaurantCategories.FirstOrDefaultAsync(c => c.Id == request.Id.Value && c.RestaurantId == restaurant.Id);
                if (catToEdit == null)
                    return NotFound(ApiResponse.Fail("Category not found"));

                if (!string.IsNullOrWhiteSpace(request.Name)) catToEdit.Name = request.Name.Trim();
                if (request.Description != null) catToEdit.Description = request.Description.Trim();
                if (request.SortOrder.HasValue) catToEdit.SortOrder = request.SortOrder.Value;
                catToEdit.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok("Category updated successfully"));

            case "DELETE":
                if (!request.Id.HasValue)
                    return BadRequest(ApiResponse.Fail("Category ID is required for DELETE"));

                var catToDelete = await _db.RestaurantCategories.FirstOrDefaultAsync(c => c.Id == request.Id.Value && c.RestaurantId == restaurant.Id);
                if (catToDelete == null)
                    return NotFound(ApiResponse.Fail("Category not found"));

                catToDelete.IsActive = false;
                catToDelete.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync();
                return Ok(ApiResponse.Ok("Category removed successfully"));

            default:
                return BadRequest(ApiResponse.Fail($"Unknown category action: '{request.Action}'. Use ADD, EDIT, or DELETE."));
        }
    }
}

public class ToggleRestaurantStatusRequest
{
    /// <summary>Required. Empty body must not silently close the restaurant.</summary>
    public bool? IsOpen { get; set; }
}

