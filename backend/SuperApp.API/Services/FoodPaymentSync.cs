using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using SuperApp.API.Controllers;
using SuperApp.API.Data;
using SuperApp.API.Hubs;
using SuperApp.API.Models;

namespace SuperApp.API.Services;

/// <summary>
/// Applies a gateway result onto the food order. PAID is written only when the
/// payment row itself is already PAID after server-side verification.
/// Supports multi-restaurant checkout groups where one payment covers multiple child orders.
/// </summary>
public static class FoodPaymentSync
{
    // All orders in a checkout group share one payment. A retry must never
    // charge only the selected child or mix users, COD orders or terminal orders.
    public static async Task<(decimal Amount, string? Error)> GetPayableAmountAsync(AppDbContext db, FoodOrder order)
    {
        var orders = string.IsNullOrEmpty(order.CheckoutGroupId)
            ? new List<FoodOrder> { order }
            : await db.FoodOrders.Where(o => o.CheckoutGroupId == order.CheckoutGroupId && o.UserId == order.UserId).ToListAsync();
        if (orders.Count == 0 || orders.Any(o => o.PaymentMethod != "ONLINE" ||
            o.Status == OrderStatus.Cancelled || o.PaymentStatus is "PAID" or "REFUNDED" or "REFUND_DUE" or "REFUND_PENDING"))
            return (0, "This checkout contains a cancelled, settled or non-online order. Contact support.");
        var total = orders.Sum(o => o.GrandTotal);
        return total < 1 ? (0, "Order amount must be at least ₹1") : (total, null);
    }

    public static async Task ApplyAsync(AppDbContext db, string? transactionId, bool verified, IHubContext<OrderStatusHub>? orderHub = null, INotificationService? notifications = null)
    {
        if (string.IsNullOrWhiteSpace(transactionId))
            return;

        var payment = await db.Payments.AsNoTracking().FirstOrDefaultAsync(p => p.TransactionId == transactionId);
        if (payment == null || !string.Equals(payment.Module, "FOOD", StringComparison.OrdinalIgnoreCase) || payment.OrderId <= 0)
            return;

        var primaryOrder = await db.FoodOrders.AsNoTracking().FirstOrDefaultAsync(o => o.Id == payment.OrderId);
        if (primaryOrder == null || primaryOrder.UserId != payment.UserId || !string.Equals(primaryOrder.PaymentMethod, "ONLINE", StringComparison.OrdinalIgnoreCase))
            return;

        List<FoodOrder> affectedOrders;
        if (!string.IsNullOrEmpty(primaryOrder.CheckoutGroupId))
        {
            affectedOrders = await db.FoodOrders.AsNoTracking()
                .Where(o => o.CheckoutGroupId == primaryOrder.CheckoutGroupId && o.UserId == payment.UserId)
                .ToListAsync();
        }
        else
        {
            affectedOrders = new List<FoodOrder> { primaryOrder };
        }

        if (affectedOrders.Any(o => o.PaymentMethod != "ONLINE") ||
            Math.Round(affectedOrders.Sum(o => o.GrandTotal), 2) != Math.Round(payment.Amount, 2))
            return; // A child-only or mismatched gateway payment must not settle a group.

        // Each order transition is claimed atomically. The predicate is evaluated
        // against the current database state, not the callback's stale snapshot.
        var captured = verified && payment.Status == "PAID";
        var gateway = (payment.Status ?? "").Trim().ToUpperInvariant();
        var failureStatus = gateway is "FAILED" or "FAILURE" or "DROPPED" or "BOUNCED" ? "FAILED" :
            gateway is "CANCELLED" or "USERCANCELLED" or "USER_CANCELLED" ? "CANCELLED" : null;
        if (!captured && failureStatus == null) return;

        foreach (var o in affectedOrders)
        {
            var now = DateTime.UtcNow;
            if (db.Database.IsRelational())
            {
                var eligible = db.FoodOrders.Where(x => x.Id == o.Id
                    && x.PaymentStatus != "PAID" && x.PaymentStatus != "REFUNDED"
                    && x.PaymentStatus != "REFUND_PENDING" && x.PaymentStatus != "REFUND_DUE");
                int changed;
                if (captured)
                {
                    changed = await eligible.Where(x => db.Payments.Any(p => p.Id == payment.Id && p.Status == "PAID"))
                        .ExecuteUpdateAsync(set => set
                            .SetProperty(x => x.PaymentStatus, x => x.Status == OrderStatus.Cancelled ? "REFUND_DUE" : "PAID")
                            .SetProperty(x => x.Status, x => x.Status == OrderStatus.Pending ? OrderStatus.Accepted : x.Status)
                            .SetProperty(x => x.UpdatedAt, now));
                }
                else
                {
                    changed = await eligible.Where(x => db.Payments.Any(p => p.Id == payment.Id && p.Status == payment.Status))
                        .ExecuteUpdateAsync(set => set.SetProperty(x => x.PaymentStatus, failureStatus!).SetProperty(x => x.UpdatedAt, now));
                }
                if (changed == 0 || !captured) continue;
            }
            else
            {
                // InMemory development provider; production uses the relational CAS above.
                var tracked = await db.FoodOrders.FirstAsync(x => x.Id == o.Id);
                if (tracked.PaymentStatus is "PAID" or "REFUNDED" or "REFUND_PENDING" or "REFUND_DUE") continue;
                tracked.PaymentStatus = captured
                    ? tracked.Status == OrderStatus.Cancelled ? "REFUND_DUE" : "PAID"
                    : failureStatus!;
                if (captured && tracked.Status == OrderStatus.Pending) tracked.Status = OrderStatus.Accepted;
                tracked.UpdatedAt = now;
                await db.SaveChangesAsync();
                if (!captured) continue;
            }

            if (orderHub == null && notifications == null) continue;
            try
            {
                var fullOrder = await db.FoodOrders.AsNoTracking()
                    .Include(x => x.Items).Include(x => x.Restaurant)
                    .Include(x => x.Address).Include(x => x.User)
                    .FirstOrDefaultAsync(x => x.Id == o.Id);
                if (fullOrder?.Restaurant != null && fullOrder.Status != OrderStatus.Cancelled && fullOrder.PaymentStatus == "PAID")
                {
                    var dto = FoodOrdersController.MapToOrderDto(fullOrder, fullOrder.Restaurant, fullOrder.Address, fullOrder.User);
                    if (orderHub != null)
                    {
                        try { await orderHub.Clients.Group($"restaurant-{fullOrder.RestaurantId}").SendAsync("NewIncomingOrder", dto); }
                        catch { /* push delivery is independent of SignalR */ }
                    }
                    if (notifications != null)
                    {
                        var kitchenUserIds = await db.RestaurantUsers
                            .Where(x => x.RestaurantId == fullOrder.RestaurantId && x.IsActive && x.User.IsActive)
                            .Select(x => x.UserId).Distinct().ToListAsync();
                        foreach (var id in kitchenUserIds)
                        {
                            try
                            {
                                await notifications.SendPushNotificationAsync(id, "New paid food order — please check!",
                                    $"Order #{fullOrder.OrderNumber} is paid. Open kitchen orders to review.",
                                    "FOOD_REQUEST", fullOrder.OrderNumber);
                            }
                            catch { /* Do not fail confirmed payment or skip other staff. */ }
                        }
                        await notifications.SendPushNotificationAsync(fullOrder.UserId, "Food payment confirmed",
                            $"Payment for order #{fullOrder.OrderNumber} is confirmed.", "FOOD_ORDER", fullOrder.OrderNumber);
                    }
                }
            }
            catch { /* payment remains settled even if realtime delivery fails */ }
        }
    }
}
