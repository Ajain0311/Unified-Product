using SuperApp.API.DTOs;
using SuperApp.API.Models;

namespace SuperApp.API.Services;

public interface INotificationService
{
    Task<bool> SendPushNotificationAsync(long userId, string title, string body, string type, string? referenceId = null);
    Task<bool> SendSavedNotificationAsync(Notification notification);
    /// <param name="persistInApp">When false, only device push is attempted (caller already wrote Notification rows).</param>
    Task<bool> SendBroadcastNotificationAsync(string title, string body, string module, bool persistInApp = true, string? referenceId = null, long? excludeUserId = null, string? targetRole = null);
    Task<PushDispatchResult> BroadcastRideToAllCaptainsAsync(Ride ride);
    Task<NotificationCampaignDto> ExecuteCampaignAsync(long campaignId);
}

