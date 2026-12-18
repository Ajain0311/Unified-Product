using Microsoft.EntityFrameworkCore;
using SuperApp.API.Data;
using SuperApp.API.Models;

namespace SuperApp.API.Services;

/// <summary>
/// Real OTP service backed by the BIGB SMS gateway API.
/// Generates a 6-digit random code, saves it to the database with 3-minute expiry,
/// and dispatches SMS via the registered DLT template.
/// When OTP_TEST_MODE=true outside Production, stores TEST_OTP and skips live SMS
/// so overnight multi-agent volume runs can authenticate without SMS spam.
/// </summary>
public class BigBOtpService : IOtpService
{
    private readonly AppDbContext _db;
    private readonly IServiceProvider _serviceProvider;
    private readonly ISmsService _smsService;
    private readonly IConfiguration _configuration;
    private readonly ILogger<BigBOtpService> _logger;
    private const int OtpExpiryMinutes = 3;
    private const int MaxAttempts = 5;
    private readonly string _templateId;
    private readonly string _testOtp;
    private readonly bool _isProduction;

    public BigBOtpService(
        AppDbContext db,
        ISmsService smsService,
        IConfiguration configuration,
        ILogger<BigBOtpService> logger,
        IServiceProvider serviceProvider, IWebHostEnvironment environment)
    {
        _db = db;
        _smsService = smsService;
        _configuration = configuration;
        _logger = logger;
        _serviceProvider = serviceProvider;
        _templateId = Environment.GetEnvironmentVariable("SMS_TEMPLATE_ID")
            ?? configuration["Sms:TemplateId"]
            ?? "1407177633307627182";
        _isProduction = environment.IsProduction() ||
            string.Equals(Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT"), "Production", StringComparison.OrdinalIgnoreCase);
        var configuredTestOtp = Environment.GetEnvironmentVariable("TEST_OTP")
            ?? configuration["Otp:TestOtp"] ?? configuration["Auth:TestOtp"];
        _testOtp = configuredTestOtp?.Trim() ?? string.Empty;
    }

    private bool IsOtpTestModeEnabled()
    {
        if (_isProduction) return false;
        var mode = Environment.GetEnvironmentVariable("OTP_MODE") ?? _configuration["Otp:Mode"];
        return string.Equals(mode, "test", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(Environment.GetEnvironmentVariable("OTP_TEST_MODE"), "true", StringComparison.OrdinalIgnoreCase);
    }

    private bool IsBlockedProductionOtp(string code) =>
        _isProduction && (code == "123456" || (!string.IsNullOrEmpty(_testOtp) && code == _testOtp));

    public async Task<string> GenerateAndSendOtpAsync(string mobileNumber, string purpose = "LOGIN")
    {
        var cleanMobile = BigBSmsService.NormalizeMobileNumber(mobileNumber);

        // 1. Invalidate previous unused OTPs for this number and purpose
        var previousOtps = await _db.OtpRequests
            .Where(o => (o.MobileNumber == mobileNumber || o.MobileNumber == cleanMobile) && !o.IsUsed && o.Purpose == purpose)
            .ToListAsync();

        foreach (var otp in previousOtps)
        {
            otp.IsUsed = true;
        }

        // 2. OTP_TEST_MODE (non-Production): store configured TEST_OTP and skip live SMS spam for overnight/UAT.
        var useTestOtp = IsOtpTestModeEnabled() && !string.IsNullOrWhiteSpace(_testOtp);
        var otpCode = useTestOtp
            ? _testOtp
            : System.Security.Cryptography.RandomNumberGenerator.GetInt32(100000, 1000000).ToString();

        while (IsBlockedProductionOtp(otpCode))
            otpCode = System.Security.Cryptography.RandomNumberGenerator.GetInt32(100000, 1000000).ToString();

        // 3. Save to database with 3-minute validity
        var otpRequest = new OtpRequest
        {
            MobileNumber = cleanMobile,
            OtpCode = otpCode,
            Purpose = purpose,
            ExpiresAt = DateTime.UtcNow.AddMinutes(OtpExpiryMinutes),
            CreatedAt = DateTime.UtcNow,
            AttemptCount = 0,
            IsUsed = false
        };

        _db.OtpRequests.Add(otpRequest);
        await _db.SaveChangesAsync();

        if (useTestOtp)
        {
            _logger.LogInformation("[BigBOtpService] OTP_TEST_MODE active — stored TEST_OTP for {Mobile}, skipped live SMS.", cleanMobile);
            return otpCode;
        }

        // 4. Construct registered DLT message with dynamic OTP
        var message = $"Your login OTP is {otpCode}. Valid for 3 mins. Do not share this code with anyone. Govt. of Punjab";

        // 5. Dispatch SMS via Gateway asynchronously in background so mobile client transitions instantly
        var targetMobile = cleanMobile;
        var targetMsg = message;
        var targetTid = _templateId;
        var sp = _serviceProvider;
        var log = _logger;

        _ = Task.Run(async () =>
        {
            try
            {
                using var scope = sp.CreateScope();
                var scopedSms = scope.ServiceProvider.GetRequiredService<ISmsService>();
                var sent = await scopedSms.SendSmsAsync(targetMobile, targetMsg, targetTid);
                if (sent)
                {
                    log.LogInformation("[BigBOtpService] Live OTP SMS dispatched successfully to {Mobile}", targetMobile);
                }
                else
                {
                    log.LogWarning("[BigBOtpService] Live SMS gateway returned false for {Mobile}. OTP is already saved in database.", targetMobile);
                }
            }
            catch (Exception ex)
            {
                log.LogError(ex, "[BigBOtpService] Background SMS delivery failed for {Mobile}", targetMobile);
            }
        });

        return otpCode;
    }

    public async Task<bool> VerifyOtpAsync(string mobileNumber, string otpCode, string purpose = "LOGIN")
    {
        var cleanMobile = BigBSmsService.NormalizeMobileNumber(mobileNumber);

        var otpRequest = await _db.OtpRequests
            .Where(o => (o.MobileNumber == mobileNumber || o.MobileNumber == cleanMobile)
                     && !o.IsUsed
                     && o.Purpose == purpose
                     && o.ExpiresAt > DateTime.UtcNow)
            .OrderByDescending(o => o.CreatedAt)
            .FirstOrDefaultAsync();

        if (otpRequest == null)
            return false;

        var submittedCode = otpCode?.Trim() ?? string.Empty;
        var valid = !IsBlockedProductionOtp(submittedCode) && otpRequest.OtpCode == submittedCode;
        var now = DateTime.UtcNow;
        if (_db.Database.IsRelational())
        {
            var changed = await _db.OtpRequests
                .Where(o => o.Id == otpRequest.Id && !o.IsUsed && o.ExpiresAt > now && o.AttemptCount < MaxAttempts)
                .ExecuteUpdateAsync(set => set
                    .SetProperty(o => o.AttemptCount, o => o.AttemptCount + 1)
                    .SetProperty(o => o.IsUsed, o => valid || o.AttemptCount + 1 >= MaxAttempts));
            return valid && changed == 1;
        }
        if (otpRequest.AttemptCount >= MaxAttempts) return false;
        otpRequest.AttemptCount++;
        otpRequest.IsUsed = valid || otpRequest.AttemptCount >= MaxAttempts;
        await _db.SaveChangesAsync();
        return valid;
    }
}
