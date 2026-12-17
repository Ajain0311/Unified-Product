using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace SuperApp.API.Services;

public class PushNotificationSchedulerService : BackgroundService
{
    private readonly ILogger<PushNotificationSchedulerService> _logger;
    private readonly IServiceProvider _serviceProvider;

    public PushNotificationSchedulerService(ILogger<PushNotificationSchedulerService> logger, IServiceProvider serviceProvider)
    {
        _logger = logger;
        _serviceProvider = serviceProvider;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation("PushNotificationSchedulerService started.");

        while (!stoppingToken.IsCancellationRequested)
        {
            DateTime now;
            try 
            {
                now = TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, TimeZoneInfo.FindSystemTimeZoneById("India Standard Time"));
            }
            catch (TimeZoneNotFoundException)
            {
                // Fallback for non-Windows environments if TZ is missing
                now = DateTime.UtcNow.AddHours(5).AddMinutes(30); 
            }
            
            // Check for lunch deal at 12:30
            if (now.Hour == 12 && now.Minute == 30)
            {
                await SendBroadcastAsync("Hungry?", "Check out our exclusive lunch deals now!", stoppingToken);
                await Task.Delay(TimeSpan.FromMinutes(1), stoppingToken); // Prevent multiple triggers in the same minute
            }
            // Check for evening rides at 18:00
            else if (now.Hour == 18 && now.Minute == 0)
            {
                await SendBroadcastAsync("Time to commute?", "Book a ride with us for a safe and comfortable journey.", stoppingToken);
                await Task.Delay(TimeSpan.FromMinutes(1), stoppingToken);
            }
            // Check for dinner specials at 20:00
            else if (now.Hour == 20 && now.Minute == 0)
            {
                await SendBroadcastAsync("Dinner Time!", "Craving something delicious? Explore our dinner specials.", stoppingToken);
                await Task.Delay(TimeSpan.FromMinutes(1), stoppingToken);
            }

            await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken); // Check every 30 seconds
        }
    }

    private async Task SendBroadcastAsync(string title, string body, CancellationToken stoppingToken)
    {
        try
        {
            _logger.LogInformation($"Sending broadcast: {title} - {body}");
            using var scope = _serviceProvider.CreateScope();
            var notifications = scope.ServiceProvider.GetRequiredService<INotificationService>();
            var delivered = await notifications.SendBroadcastNotificationAsync(title, body, "PROMO", persistInApp: false);
            if (!delivered) _logger.LogWarning("Some scheduled promotion pushes were not accepted by a gateway.");
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error occurred while sending push notifications.");
        }
    }
}
