using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Google.Apis.Auth.OAuth2;
using Microsoft.EntityFrameworkCore;
using SuperApp.API.Data;
using SuperApp.API.DTOs;
using SuperApp.API.Models;

namespace SuperApp.API.Services;

public class PushNotificationDispatcherService : INotificationService
{
    private readonly AppDbContext _db;
    private readonly ILogger<PushNotificationDispatcherService> _logger;
    private readonly HttpClient _httpClient;
    private readonly IConfiguration _configuration;

    public PushNotificationDispatcherService(
        AppDbContext db,
        ILogger<PushNotificationDispatcherService> logger,
        HttpClient httpClient,
        IConfiguration configuration)
    {
        _db = db;
        _logger = logger;
        _httpClient = httpClient;
        _configuration = configuration;
    }

    private static string? ServiceAccount(IConfiguration config) =>
        Environment.GetEnvironmentVariable("FIREBASE_SERVICE_ACCOUNT_JSON")
        ?? Environment.GetEnvironmentVariable("GOOGLE_APPLICATION_CREDENTIALS")
        ?? config["Firebase:ServiceAccountJson"];

    public static bool HasFcmCredentials(IConfiguration config)
    {
        var value = ServiceAccount(config);
        return !string.IsNullOrWhiteSpace(value) &&
            (value.TrimStart().StartsWith("{") || File.Exists(value));
    }

    private static (string Channel, bool HighPriority, bool UrgentSound, int Ttl) DeliveryPolicy(object payload)
    {
        var data = GetProperty(payload, "data");
        var module = data == null ? "" : GetProperty(data, "module")?.ToString();
        return module switch
        {
            "RIDE_REQUEST" => ("ride-requests-v3", true, true, 300),
            "FOOD_REQUEST" => ("kitchen-orders-v3", true, true, 900),
            "HOTEL_REQUEST" => ("hotel-bookings-v3", true, true, 3600),
            "FOOD_DELIVERY_REQUEST" => ("kitchen-orders-v3", true, true, 300),
            // High priority wakes closed/Doze Android devices without the urgent siren sound.
            "MARKETPLACE" or "MARKETPLACE_NEW_LISTING" or "MARKETPLACE_CHAT" => ("marketplace-updates-v2", true, false, 86400),
            _ => ("default", false, false, 86400)
        };
    }

    public async Task<bool> SendPushNotificationAsync(long userId, string title, string body, string type, string? referenceId = null)
    {
        // 1. Record In-App notification
        var notification = new Notification
        {
            UserId = userId,
            Title = title.Length > 200 ? title[..200] : title,
            Body = body.Length > 1000 ? body[..1000] : body,
            Type = type.ToUpperInvariant(),
            ReferenceId = referenceId,
            IsRead = false,
            CreatedAt = DateTime.UtcNow
        };
        _db.Notifications.Add(notification);
        await _db.SaveChangesAsync();

        return await SendSavedNotificationAsync(notification);
    }

    public async Task<bool> SendSavedNotificationAsync(Notification notification)
    {
        var tokens = await _db.UserDeviceTokens
            .Where(t => t.UserId == notification.UserId && t.IsActive &&
                t.User.IsActive && t.User.NotificationsEnabled && !string.IsNullOrEmpty(t.DeviceToken))
            .ToListAsync();
        if (tokens.Count == 0) return true;

        var payload = new
        {
            title = notification.Title,
            body = notification.Body ?? "",
            data = new
            {
                module = notification.Type?.ToUpperInvariant() ?? "GENERAL",
                referenceId = notification.ReferenceId,
                notificationId = notification.Id.ToString(),
                timestamp = notification.CreatedAt.ToString("o")
            }
        };

        var (succeeded, failed, _) = await SendToTokensAsync(tokens, payload);
        return succeeded > 0 && failed == 0;
    }

    public async Task<bool> SendBroadcastNotificationAsync(string title, string body, string module, bool persistInApp = true, string? referenceId = null, long? excludeUserId = null, string? targetRole = null)
    {
        var users = _db.Users.Where(u => u.IsActive);
        if (excludeUserId.HasValue)
        {
            users = users.Where(u => u.Id != excludeUserId.Value);
        }
        if (!string.IsNullOrWhiteSpace(targetRole))
        {
            var role = targetRole.Trim().ToUpperInvariant();
            users = users.Where(u => u.UserRoles.Any(ur => ur.Role.Name == role));
        }
        var activeUserIds = await users.OrderBy(u => u.Id).Select(u => u.Id).ToListAsync();
        bool allSucceeded = true;
        foreach (var batch in activeUserIds.Chunk(500))
        {
            if (persistInApp)
            {
                foreach (var id in batch)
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
            }

            var tokens = await _db.UserDeviceTokens
                .Where(t => t.IsActive && batch.Contains(t.UserId) && t.User.IsActive && t.User.NotificationsEnabled && !string.IsNullOrEmpty(t.DeviceToken))
                .ToListAsync();

            if (!tokens.Any()) continue;

            var payload = new
            {
                title,
                body,
                data = new
                {
                    module = module.ToUpperInvariant(),
                    referenceId,
                    timestamp = DateTime.UtcNow.ToString("o")
                }
            };

            var (_, failed, _) = await SendToTokensAsync(tokens, payload);
            allSucceeded &= failed == 0;
        }
        return allSucceeded;
    }

    public async Task<PushDispatchResult> BroadcastRideToAllCaptainsAsync(Ride ride)
    {
        _logger.LogInformation("[PushDispatch] Broadcasting ride #{RideNumber} (ID {RideId}) to ALL registered captains", ride.RideNumber, ride.Id);

        // REQUIREMENT: Notify registered captains matching the vehicle type (or all if not specified)
        var query = _db.Drivers.Where(d => d.IsActive && d.User.IsActive && d.UserId != ride.UserId);
        if (!string.IsNullOrWhiteSpace(ride.VehicleType))
        {
            var targetType = ride.VehicleType.Trim().ToUpper();
            query = query.Where(d => d.Vehicles.Any(v => v.IsActive && v.Type.ToUpper() == targetType));
        }

        var captainUserIds = await query
            .Select(d => d.UserId)
            .Distinct()
            .ToListAsync();

        if (!captainUserIds.Any())
        {
            _logger.LogInformation("[PushDispatch] No active registered captains found in the database");
            return PushDispatchResult.NoCaptains();
        }

        // Save in-app notification records for all captains
        foreach (var captainUserId in captainUserIds)
        {
            _db.Notifications.Add(new Notification
            {
                UserId = captainUserId,
                Title = "🚖 New Ride Request!",
                Body = $"Pickup: {ride.PickupAddress} -> Drop: {ride.DropoffAddress} (₹{ride.EstimatedFare:F0})",
                Type = "RIDE_REQUEST",
                ReferenceId = ride.Id.ToString(),
                IsRead = false,
                CreatedAt = DateTime.UtcNow
            });
        }
        await _db.SaveChangesAsync();

        // Get all active device tokens for all registered captains (supports multiple devices per captain)
        var tokens = await _db.UserDeviceTokens
            .Where(t => t.IsActive && captainUserIds.Contains(t.UserId) && t.User.IsActive && t.User.NotificationsEnabled && !string.IsNullOrEmpty(t.DeviceToken))
            .ToListAsync();

        if (!tokens.Any())
        {
            _logger.LogInformation("[PushDispatch] Found {CaptainCount} captains, but 0 registered active device tokens", captainUserIds.Count);
            return PushDispatchResult.Success(captainUserIds.Count, 0, 0, 0, 0, "No device tokens registered for captains");
        }

        // Prepare push payload with essential identifiers only (no sensitive passenger PII)
        var pushData = new
        {
            module = "RIDE_REQUEST",
            rideId = ride.RideNumber,
            rideNumericId = ride.Id,
            fare = ride.EstimatedFare,
            vehicleType = ride.VehicleType,
            timestamp = DateTime.UtcNow.ToString("o")
        };

        var pushPayload = new
        {
            title = "New ride request!",
            body = $"Please check and accept if available. Estimated fare ₹{ride.EstimatedFare:F0}.",
            data = pushData
        };

        var (succeeded, failed, pruned) = await SendToTokensAsync(tokens, pushPayload);

        return PushDispatchResult.Success(
            captainsFound: captainUserIds.Count,
            tokensAttempted: tokens.Count,
            tokensSucceeded: succeeded,
            tokensFailed: failed,
            tokensPruned: pruned,
            message: $"Dispatched to {tokens.Count} devices across {captainUserIds.Count} captains ({succeeded} ok, {failed} fail, {pruned} pruned)");
    }

    private async Task<(int succeeded, int failed, int pruned)> SendToTokensAsync(List<UserDeviceToken> tokens, object payload)
    {
        int succeeded = 0;
        int failed = 0;
        int pruned = 0;

        var expoAccessToken = Environment.GetEnvironmentVariable("EXPO_ACCESS_TOKEN")
            ?? _configuration["Expo:AccessToken"];

        var expoTokens = tokens.Where(t => t.DeviceToken.StartsWith("ExponentPushToken[", StringComparison.OrdinalIgnoreCase) || t.DeviceToken.StartsWith("ExpoPushToken[", StringComparison.OrdinalIgnoreCase)).ToList();
        var fcmTokens = tokens.Except(expoTokens)
            .Where(t => t.Platform.Equals("android", StringComparison.OrdinalIgnoreCase)).ToList();
        failed += tokens.Count - expoTokens.Count - fcmTokens.Count;

        // 1. Dispatch Expo tokens
        if (expoTokens.Any())
        {
            var (expoOk, expoFail, expoPruned) = await DispatchExpoBatchAsync(expoTokens, payload, expoAccessToken);
            succeeded += expoOk;
            failed += expoFail;
            pruned += expoPruned;
        }

        // 2. Dispatch direct FCM tokens if any
        if (fcmTokens.Any())
        {
            var (fcmOk, fcmFail, fcmPruned) = await DispatchFcmBatchAsync(fcmTokens, payload);
            succeeded += fcmOk;
            failed += fcmFail;
            pruned += fcmPruned;
        }

        return (succeeded, failed, pruned);
    }

    private async Task<(int succeeded, int failed, int pruned)> DispatchExpoBatchAsync(List<UserDeviceToken> tokens, object payload, string? accessToken)
    {
        int succeeded = 0;
        int failed = 0;
        int pruned = 0;

        var policy = DeliveryPolicy(payload);
        // Group into batches of 100 for Expo
        var batches = tokens.Chunk(100).ToList();
        foreach (var batch in batches)
        {
            var messages = new List<object>();
            var tokenMap = new List<UserDeviceToken>();

            foreach (var token in batch)
            {
                // Validate token format
                if (string.IsNullOrWhiteSpace(token.DeviceToken) || token.DeviceToken.Length < 10)
                {
                    token.IsActive = false;
                    token.UpdatedAt = DateTime.UtcNow;
                    pruned++;
                    continue;
                }

                messages.Add(new
                {
                    to = token.DeviceToken,
                    title = GetProperty(payload, "title") ?? "RJ09 Sewa",
                    body = GetProperty(payload, "body") ?? "Tap to view",
                    data = GetProperty(payload, "data"),
                    sound = policy.UrgentSound && token.Platform.Equals("android", StringComparison.OrdinalIgnoreCase)
                        ? "request_alert.wav" : "default",
                    priority = policy.HighPriority ? "high" : "normal",
                    channelId = policy.Channel,
                    ttl = policy.Ttl
                });
                tokenMap.Add(token);
            }

            if (!messages.Any()) continue;

            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Post, "https://exp.host/--/api/v2/push/send");
                if (!string.IsNullOrWhiteSpace(accessToken))
                {
                    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
                }

                var json = JsonSerializer.Serialize(messages);
                request.Content = new StringContent(json, Encoding.UTF8, "application/json");

                using var response = await _httpClient.SendAsync(request);
                if (response.IsSuccessStatusCode)
                {
                    var responseBody = await response.Content.ReadAsStringAsync();
                    using var doc = JsonDocument.Parse(responseBody);
                    if (doc.RootElement.TryGetProperty("data", out var dataElement) && dataElement.ValueKind == JsonArrayKind())
                    {
                        int index = 0;
                        foreach (var ticket in dataElement.EnumerateArray())
                        {
                            if (index < tokenMap.Count)
                            {
                                var currentToken = tokenMap[index];
                                if (ticket.TryGetProperty("status", out var status) && status.GetString() == "ok")
                                {
                                    succeeded++;
                                }
                                else
                                {
                                    failed++;
                                    if (ticket.TryGetProperty("details", out var details) &&
                                        details.TryGetProperty("error", out var err) &&
                                        err.GetString() == "DeviceNotRegistered")
                                    {
                                        // Revoked or uninstalled device token -> prune
                                        currentToken.IsActive = false;
                                        currentToken.UpdatedAt = DateTime.UtcNow;
                                        pruned++;
                                        _logger.LogInformation("[PushDispatch] Pruning inactive device token #{TokenId}", currentToken.Id);
                                    }
                                }
                            }
                            index++;
                        }
                        failed += Math.Max(0, tokenMap.Count - index);
                    }
                    else
                    {
                        failed += tokenMap.Count;
                    }
                }
                else
                {
                    failed += tokenMap.Count;
                    _logger.LogError("[PushDispatch] Expo push service error status {StatusCode}", response.StatusCode);
                }
            }
            catch (Exception ex)
            {
                failed += tokenMap.Count;
                _logger.LogError(ex, "[PushDispatch] Failed to send Expo push notification batch");
            }
        }

        if (pruned > 0)
        {
            await _db.SaveChangesAsync();
        }

        return (succeeded, failed, pruned);
    }

    private static GoogleCredential? _cachedCredential;
    private static string? _cachedAccessToken;
    private static DateTime _tokenExpiry = DateTime.MinValue;
    private static string? _fcmProjectId;
    private static readonly SemaphoreSlim _credentialLock = new(1, 1);

    private async Task<(string? accessToken, string? projectId)> GetFcmV1TokenAsync()
    {
        if (_cachedAccessToken != null && DateTime.UtcNow < _tokenExpiry.AddMinutes(-5) && !string.IsNullOrEmpty(_fcmProjectId))
        {
            return (_cachedAccessToken, _fcmProjectId);
        }

        await _credentialLock.WaitAsync();
        try
        {
            if (_cachedAccessToken != null && DateTime.UtcNow < _tokenExpiry.AddMinutes(-5) && !string.IsNullOrEmpty(_fcmProjectId))
            {
                return (_cachedAccessToken, _fcmProjectId);
            }

            var account = ServiceAccount(_configuration);
            if (!HasFcmCredentials(_configuration) || account == null) return (null, null);
            var json = account.TrimStart().StartsWith("{") ? account : await File.ReadAllTextAsync(account);
            using var doc = JsonDocument.Parse(json);
            _fcmProjectId = doc.RootElement.GetProperty("project_id").GetString();
            _cachedCredential ??= CredentialFactory.FromJson<ServiceAccountCredential>(json).ToGoogleCredential()
                .CreateScoped("https://www.googleapis.com/auth/firebase.messaging");

            var token = await _cachedCredential.UnderlyingCredential.GetAccessTokenForRequestAsync();
            _cachedAccessToken = token;
            _tokenExpiry = DateTime.UtcNow.AddHours(1);

            return (_cachedAccessToken, _fcmProjectId);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "[PushDispatch] Failed to acquire Google OAuth2 token for FCM v1");
            return (null, null);
        }
        finally
        {
            _credentialLock.Release();
        }
    }

    private async Task<(int succeeded, int failed, int pruned)> DispatchFcmBatchAsync(List<UserDeviceToken> tokens, object payload)
    {
        int succeeded = 0;
        int failed = 0;
        int pruned = 0;

        var (v1Token, projectId) = await GetFcmV1TokenAsync();
        if (string.IsNullOrWhiteSpace(v1Token) || string.IsNullOrWhiteSpace(projectId))
        {
            _logger.LogWarning("[PushDispatch] Native FCM HTTP v1 credentials unavailable.");
            return (0, tokens.Count, 0);
        }

        var policy = DeliveryPolicy(payload);
        var title = GetProperty(payload, "title");
        var body = GetProperty(payload, "body");
        var dataObj = GetProperty(payload, "data");

        // Format data dictionary for FCM v1 (string-to-string mapping)
        var stringData = new Dictionary<string, string>();
        if (dataObj != null)
        {
            try
            {
                var json = JsonSerializer.Serialize(dataObj);
                using var doc = JsonDocument.Parse(json);
                foreach (var prop in doc.RootElement.EnumerateObject())
                {
                    if (prop.Value.ValueKind != JsonValueKind.Null) stringData[prop.Name] = prop.Value.ToString();
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "[PushDispatch] Failed to serialize FCM data payload");
            }
        }

        var unregistered = new System.Collections.Concurrent.ConcurrentBag<UserDeviceToken>();
        await Parallel.ForEachAsync(tokens, new ParallelOptions { MaxDegreeOfParallelism = 8 }, async (token, cancellationToken) =>
        {
            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Post, $"https://fcm.googleapis.com/v1/projects/{projectId}/messages:send");
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", v1Token);
                var v1Body = new
                {
                    message = new
                    {
                        token = token.DeviceToken,
                        notification = new { title, body },
                        data = stringData,
                        android = new
                        {
                            priority = policy.HighPriority ? "HIGH" : "NORMAL",
                            ttl = $"{policy.Ttl}s",
                            notification = new
                            {
                                sound = policy.UrgentSound ? "request_alert" : "default",
                                channel_id = policy.Channel,
                                notification_priority = policy.UrgentSound ? "PRIORITY_MAX" : "PRIORITY_HIGH",
                                visibility = policy.UrgentSound ? "PUBLIC" : "PRIVATE",
                                default_vibrate_timings = !policy.UrgentSound,
                                vibrate_timings = policy.UrgentSound
                                    ? new[] { "0.0s", "0.7s", "0.25s", "0.7s", "0.25s", "0.7s", "0.25s", "0.7s" }
                                    : null
                            }
                        }
                    }
                };
                request.Content = new StringContent(JsonSerializer.Serialize(v1Body), Encoding.UTF8, "application/json");
                using var response = await _httpClient.SendAsync(request, cancellationToken);

                if (response.IsSuccessStatusCode)
                {
                    Interlocked.Increment(ref succeeded);
                }
                else
                {
                    var resJson = await response.Content.ReadAsStringAsync();
                    // Prune unregistered / not registered / invalid tokens
                    if (IsUnregisteredFcmToken(resJson))
                    {
                        unregistered.Add(token);
                    }
                    Interlocked.Increment(ref failed);
                    _logger.LogWarning("[PushDispatch] FCM request failed with status {StatusCode} for device #{TokenId}", response.StatusCode, token.Id);
                }
            }
            catch (Exception ex)
            {
                Interlocked.Increment(ref failed);
                _logger.LogError(ex, "[PushDispatch] FCM push dispatch error for token #{TokenId}", token.Id);
            }
        });
        foreach (var token in unregistered)
        {
            token.IsActive = false;
            token.UpdatedAt = DateTime.UtcNow;
            pruned++;
        }

        if (pruned > 0)
        {
            await _db.SaveChangesAsync();
        }

        return (succeeded, failed, pruned);
    }

    private static bool IsUnregisteredFcmToken(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.TryGetProperty("error", out var error)
                && error.TryGetProperty("details", out var details)
                && details.ValueKind == JsonValueKind.Array
                && details.EnumerateArray().Any(d => d.TryGetProperty("errorCode", out var code)
                    && code.GetString() == "UNREGISTERED");
        }
        catch (JsonException) { return false; }
    }

    public async Task<NotificationCampaignDto> ExecuteCampaignAsync(long campaignId)
    {
        var campaign = await _db.NotificationCampaigns
            .Include(c => c.SentByAdmin)
            .FirstOrDefaultAsync(c => c.Id == campaignId);

        if (campaign == null)
            throw new KeyNotFoundException($"Campaign #{campaignId} not found.");

        if (campaign.Status == "PROCESSING" || campaign.Status == "SENT")
            throw new InvalidOperationException($"Campaign is already in '{campaign.Status}' state.");

        campaign.Status = "PROCESSING";
        await _db.SaveChangesAsync();

        try
        {
            List<string> audiences;
            try
            {
                audiences = JsonSerializer.Deserialize<List<string>>(campaign.TargetAudiences) ?? new List<string>();
            }
            catch
            {
                audiences = new List<string> { "ALL_CUSTOMERS" };
            }

            var targetUserIdsQuery = ResolveAudienceUserIds(audiences);
            var targetUserIds = await targetUserIdsQuery.Distinct().ToListAsync();

            campaign.TotalTargeted = targetUserIds.Count;

            if (!targetUserIds.Any())
            {
                campaign.Status = "SENT";
                campaign.SentAt = DateTime.UtcNow;
                campaign.FailureReason = "No users matched the selected audience criteria.";
                await _db.SaveChangesAsync();
                return MapToDto(campaign);
            }

            // Persist In-App notifications for all target users
            foreach (var uid in targetUserIds)
            {
                _db.Notifications.Add(new Notification
                {
                    UserId = uid,
                    Title = campaign.Title,
                    Body = campaign.Body,
                    Type = "CAMPAIGN",
                    ReferenceId = campaign.DeepLink ?? campaign.Id.ToString(),
                    IsRead = false,
                    CreatedAt = DateTime.UtcNow
                });
            }
            await _db.SaveChangesAsync();

            // Fetch active device tokens
            var tokens = await _db.UserDeviceTokens
                .Where(t => t.IsActive && targetUserIds.Contains(t.UserId) && t.User.IsActive && t.User.NotificationsEnabled && !string.IsNullOrEmpty(t.DeviceToken))
                .ToListAsync();

            if (!tokens.Any())
            {
                campaign.Status = "SENT";
                campaign.SentAt = DateTime.UtcNow;
                campaign.FailureReason = "In-app notifications saved; no active device tokens found for target users.";
                await _db.SaveChangesAsync();
                return MapToDto(campaign);
            }

            var payload = new
            {
                title = campaign.Title,
                body = campaign.Body,
                imageUrl = campaign.ImageUrl,
                data = new
                {
                    module = "CAMPAIGN",
                    campaignId = campaign.Id,
                    deepLink = campaign.DeepLink,
                    imageUrl = campaign.ImageUrl,
                    timestamp = DateTime.UtcNow.ToString("o")
                }
            };

            var (succeeded, failed, pruned) = await SendToTokensAsync(tokens, payload);

            campaign.Status = "SENT";
            campaign.SentAt = DateTime.UtcNow;
            campaign.AcceptedByFcm = succeeded;
            campaign.DeviceFailed = failed;
            campaign.DevicePruned = pruned;
            if (succeeded == 0 && failed > 0)
            {
                campaign.FailureReason = "Failed to dispatch to external push gateways.";
            }

            await _db.SaveChangesAsync();
            return MapToDto(campaign);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "[PushDispatch] Failed executing campaign #{CampaignId}", campaign.Id);
            campaign.Status = "FAILED";
            campaign.FailureReason = ex.Message;
            await _db.SaveChangesAsync();
            return MapToDto(campaign);
        }
    }

    private IQueryable<long> ResolveAudienceUserIds(List<string> audiences)
    {
        var upperAudiences = audiences.Select(a => a.ToUpperInvariant()).ToHashSet();

        if (upperAudiences.Contains("ALL") || upperAudiences.Contains("ALL_CUSTOMERS"))
        {
            return _db.Users.Where(u => u.IsActive).Select(u => u.Id);
        }

        var queries = new List<IQueryable<long>>();

        if (upperAudiences.Contains("FOOD_CUSTOMERS"))
        {
            queries.Add(_db.FoodOrders.Select(o => o.UserId));
        }

        if (upperAudiences.Contains("RIDE_CUSTOMERS"))
        {
            queries.Add(_db.Rides.Select(r => r.UserId));
        }

        if (upperAudiences.Contains("MARKETPLACE_CUSTOMERS"))
        {
            queries.Add(_db.MarketplaceOffers.Select(m => m.BuyerId));
        }

        if (upperAudiences.Contains("RESTAURANT_OWNERS") || upperAudiences.Contains("HOTEL_OWNERS"))
        {
            queries.Add(_db.RestaurantUsers.Where(ru => ru.IsActive).Select(ru => ru.UserId));
        }

        if (upperAudiences.Contains("DRIVERS"))
        {
            queries.Add(_db.Drivers.Where(d => d.IsActive).Select(d => d.UserId));
        }

        if (upperAudiences.Contains("MARKETPLACE_SELLERS"))
        {
            queries.Add(_db.MarketplaceListings.Select(l => l.UserId));
        }

        if (upperAudiences.Contains("BAR_CUSTOMERS"))
        {
            queries.Add(_db.BarReservations.Select(b => b.UserId));
        }

        if (upperAudiences.Contains("BAR_OWNERS"))
        {
            queries.Add(_db.RestaurantUsers.Where(ru => ru.IsActive && ru.Restaurant.BusinessType == "BAR").Select(ru => ru.UserId));
        }

        if (upperAudiences.Contains("CAFE_CUSTOMERS"))
        {
            queries.Add(_db.FoodOrders.Where(o => o.Restaurant.BusinessType == "CAFE").Select(o => o.UserId));
        }

        if (upperAudiences.Contains("CAFE_OWNERS"))
        {
            queries.Add(_db.RestaurantUsers.Where(ru => ru.IsActive && ru.Restaurant.BusinessType == "CAFE").Select(ru => ru.UserId));
        }

        if (upperAudiences.Contains("B2B_WATER_CUSTOMERS"))
        {
            queries.Add(_db.WaterOrders.Select(w => w.CustomerId));
        }

        if (upperAudiences.Contains("B2B_SUPPLIERS"))
        {
            queries.Add(_db.WaterSuppliers.Where(s => s.Status == "APPROVED").Select(s => s.UserId));
        }

        if (upperAudiences.Contains("INACTIVE_USERS"))
        {
            var thirtyDaysAgo = DateTime.UtcNow.AddDays(-30);
            queries.Add(_db.Users.Where(u => u.IsActive && (u.LastLoginAt == null || u.LastLoginAt < thirtyDaysAgo)).Select(u => u.Id));
        }

        if (!queries.Any())
        {
            return _db.Users.Where(u => u.IsActive).Select(u => u.Id);
        }

        var unionQuery = queries[0];
        for (int i = 1; i < queries.Count; i++)
        {
            unionQuery = unionQuery.Union(queries[i]);
        }

        return unionQuery;
    }

    private static NotificationCampaignDto MapToDto(NotificationCampaign c)
    {
        List<string> audiences;
        try
        {
            audiences = JsonSerializer.Deserialize<List<string>>(c.TargetAudiences) ?? new List<string>();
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
    }

    private static object? GetProperty(object obj, string name)
    {
        var prop = obj.GetType().GetProperty(name);
        return prop?.GetValue(obj);
    }

    private static JsonValueKind JsonArrayKind() => JsonValueKind.Array;
}
