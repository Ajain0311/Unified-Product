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
            o.Status == OrderStatus.Cancelled || o.PaymentStatus is "PAID" or "REFUNDED" or "REFUND_DUE"))
            return (0, "This checkout contains a cancelled, settled or non-online order. Contact support.");
        var total = orders.Sum(o => o.GrandTotal);
        return total < 1 ? (0, "Order amount must be at least ₹1") : (total, null);
    }

    public static async Task ApplyAsync(AppDbContext db, string? transactionId, bool verified, IHubContext<OrderStatusHub>? orderHub = null)
    {
        if (string.IsNullOrWhiteSpace(transactionId))
            return;

        var payment = await db.Payments.FirstOrDefaultAsync(p => p.TransactionId == transactionId);
        if (payment == null || !string.Equals(payment.Module, "FOOD", StringComparison.OrdinalIgnoreCase) || payment.OrderId <= 0)
            return;

        var primaryOrder = await db.FoodOrders.FirstOrDefaultAsync(o => o.Id == payment.OrderId);
        if (primaryOrder == null || primaryOrder.UserId != payment.UserId || !string.Equals(primaryOrder.PaymentMethod, "ONLINE", StringComparison.OrdinalIgnoreCase))
            return;

        List<FoodOrder> affectedOrders;
        if (!string.IsNullOrEmpty(primaryOrder.CheckoutGroupId))
        {
            affectedOrders = await db.FoodOrders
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

        // Callback and webhook can both confirm a payment. A failed retry must
        // never undo settlement, and a replay must not notify the kitchen twice.
        affectedOrders.RemoveAll(o => o.PaymentStatus is "PAID" or "REFUNDED" or "REFUND_DUE");
        if (affectedOrders.Count == 0) return;

        if (verified && string.Equals(payment.Status, "PAID", StringComparison.OrdinalIgnoreCase))
        {
            foreach (var o in affectedOrders)
            {
                if (string.Equals(o.Status, OrderStatus.Cancelled, StringComparison.OrdinalIgnoreCase))
                {
                    o.PaymentStatus = "REFUND_DUE";
                }
                else
                {
                    o.PaymentStatus = "PAID";
                    if (o.Status == OrderStatus.Pending)
                    {
                        o.Status = OrderStatus.Accepted; // Auto-confirm on successful payment
                    }
                }
                o.UpdatedAt = DateTime.UtcNow;
            }
            await db.SaveChangesAsync();

            if (orderHub != null)
            {
                foreach (var o in affectedOrders)
                {
                    if (string.Equals(o.Status, OrderStatus.Cancelled, StringComparison.OrdinalIgnoreCase))
                        continue;

                    try
                    {
                        var fullOrder = await db.FoodOrders
                            .Include(x => x.Items)
                            .Include(x => x.Restaurant)
                            .Include(x => x.Address)
                            .Include(x => x.User)
                            .FirstOrDefaultAsync(x => x.Id == o.Id);

                        if (fullOrder != null && fullOrder.Restaurant != null)
                        {
                            var dto = FoodOrdersController.MapToOrderDto(fullOrder, fullOrder.Restaurant, fullOrder.Address, fullOrder.User);
                            await orderHub.Clients.Group($"restaurant-{fullOrder.RestaurantId}").SendAsync("NewIncomingOrder", dto);
                        }
                    }
                    catch
                    {
                        // Non-critical notification failure must not rollback payment sync
                    }
                }
            }
            return;
        }

        var gateway = (payment.Status ?? "").Trim().ToUpperInvariant();
        if (gateway is "FAILED" or "FAILURE" or "DROPPED" or "BOUNCED")
        {
            foreach (var o in affectedOrders)
            {
                o.PaymentStatus = "FAILED";
                o.UpdatedAt = DateTime.UtcNow;
            }
            await db.SaveChangesAsync();
        }
        else if (gateway is "CANCELLED" or "USERCANCELLED" or "USER_CANCELLED")
        {
            foreach (var o in affectedOrders)
            {
                o.PaymentStatus = "CANCELLED";
                o.UpdatedAt = DateTime.UtcNow;
            }
            await db.SaveChangesAsync();
        }
    }
}
