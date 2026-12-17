using Microsoft.EntityFrameworkCore;
using SuperApp.API.Data;
using SuperApp.API.DTOs;
using SuperApp.API.Models;

namespace SuperApp.API.Services;

public class MockNotificationService : INotificationService
{
    private readonly AppDbContext _db;
    private readonly ILogger<MockNotificationService> _logger;

    public MockNotificationService(AppDbContext db, ILogger<MockNotificationService> logger)
    {
        _db = db;
        _logger = logger;
    }

    public async Task<bool> SendPushNotificationAsync(long userId, string title, string body, string type, string? referenceId = null)
    {
        _logger.LogInformation("[PushNotification] To User #{UserId}: [{Type}] {Title} - {Body}", userId, type, title, body);

        var notification = new Notification
        {
            UserId = userId,
            Title = title,
            Body = body,
            Type = type.ToUpperInvariant(),
            ReferenceId = referenceId,
            IsRead = false,
            CreatedAt = DateTime.UtcNow
        };

        _db.Notifications.Add(notification);
        await _db.SaveChangesAsync();
        return true;
    }

    public Task<bool> SendSavedNotificationAsync(Notification notification) => Task.FromResult(true);

    public async Task<bool> SendBroadcastNotificationAsync(string title, string body, string module, bool persistInApp = true, string? referenceId = null, long? excludeUserId = null, string? targetRole = null)
    {
        _logger.LogInformation("[BroadcastPush] Module: {Module}: {Title} - {Body} persist={Persist}", module, title, body, persistInApp);

        if (!persistInApp)
            return true;

        var users = _db.Users.Where(u => u.IsActive && u.Id != excludeUserId);
        if (!string.IsNullOrWhiteSpace(targetRole))
        {
            var role = targetRole.Trim().ToUpperInvariant();
            users = users.Where(u => u.UserRoles.Any(ur => ur.Role.Name == role));
        }
        var activeUserIds = await users.OrderBy(u => u.Id).Select(u => u.Id).ToListAsync();

        foreach (var id in activeUserIds)
        {
            _db.Notifications.Add(new Notification
            {
                UserId = id,
                Title = title,
                Body = body,
                Type = module.ToUpperInvariant(),
                ReferenceId = referenceId,
                IsRead = false,
                CreatedAt = DateTime.UtcNow
            });
        }

        await _db.SaveChangesAsync();
        return true;
    }

    public async Task<PushDispatchResult> BroadcastRideToAllCaptainsAsync(Ride ride)
    {
        _logger.LogInformation("[MockNotification] Broadcasting ride #{RideNumber} (ID {RideId}) to all registered captains", ride.RideNumber, ride.Id);

        // Fetch all registered captains (do NOT filter by IsOnline)
        var captainUserIds = await _db.Drivers
            .Where(d => d.IsActive)
            .Select(d => d.UserId)
            .Distinct()
            .ToListAsync();

        if (!captainUserIds.Any())
        {
            return PushDispatchResult.NoCaptains();
        }

        var tokens = await _db.UserDeviceTokens
            .Where(t => t.IsActive && captainUserIds.Contains(t.UserId) && !string.IsNullOrEmpty(t.DeviceToken))
            .ToListAsync();

        // Create in-app notification records for all captains
        foreach (var userId in captainUserIds)
        {
            _db.Notifications.Add(new Notification
            {
                UserId = userId,
                Title = "🚖 New Ride Request!",
                Body = $"Pickup: {ride.PickupAddress} -> Drop: {ride.DropoffAddress} (₹{ride.EstimatedFare:F0})",
                Type = "RIDE_REQUEST",
                ReferenceId = ride.Id.ToString(),
                IsRead = false,
                CreatedAt = DateTime.UtcNow
            });
        }
        await _db.SaveChangesAsync();

        return PushDispatchResult.Success(
            captainsFound: captainUserIds.Count,
            tokensAttempted: tokens.Count,
            tokensSucceeded: tokens.Count,
            tokensFailed: 0,
            tokensPruned: 0,
            message: $"Mock broadcast dispatched to {captainUserIds.Count} captains ({tokens.Count} tokens)");
    }

    public async Task<NotificationCampaignDto> ExecuteCampaignAsync(long campaignId)
    {
        var campaign = await _db.NotificationCampaigns.FirstOrDefaultAsync(c => c.Id == campaignId);
        if (campaign == null)
            throw new InvalidOperationException("Campaign not found");

        campaign.Status = "SENT";
        campaign.SentAt = DateTime.UtcNow;
        campaign.TotalTargeted = 10;
        campaign.AcceptedByFcm = 10;
        await _db.SaveChangesAsync();

        return new NotificationCampaignDto
        {
            Id = campaign.Id,
            Title = campaign.Title,
            Body = campaign.Body,
            ImageUrl = campaign.ImageUrl,
            DeepLink = campaign.DeepLink,
            Status = campaign.Status,
            TotalTargeted = campaign.TotalTargeted,
            AcceptedByFcm = campaign.AcceptedByFcm,
            CreatedAt = campaign.CreatedAt,
            SentAt = campaign.SentAt
        };
    }
}

