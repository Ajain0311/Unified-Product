using Microsoft.EntityFrameworkCore;
using SuperApp.API.Data;
using SuperApp.API.Models;

namespace SuperApp.API.Services;

/// <summary>
/// Development OTP service. Generates a random 6-digit OTP and returns it
/// so the client can display it for testing. Replace with RealOtpService for SMS.
/// </summary>
public class MockOtpService : IOtpService
{
    private readonly AppDbContext _db;
    private const int OtpExpiryMinutes = 5;
    private const int MaxAttempts = 5;

    public MockOtpService(AppDbContext db, IWebHostEnvironment environment)
    {
        var isProd = string.Equals(Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT"), "Production", StringComparison.OrdinalIgnoreCase);
        if (isProd || environment.IsProduction())
        {
            throw new InvalidOperationException("MockOtpService is strictly forbidden in Production environment.");
        }
        var provider = Environment.GetEnvironmentVariable("OTP_PROVIDER");
        if (!string.IsNullOrEmpty(provider) && !string.Equals(provider, "Mock", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException($"MockOtpService is strictly disabled when OTP_PROVIDER is '{provider}'. Production OTP provider must be used.");
        }
        _db = db;
    }

    public async Task<string> GenerateAndSendOtpAsync(string mobileNumber, string purpose = "LOGIN")
    {
        var cleanMobile = BigBSmsService.NormalizeMobileNumber(mobileNumber);

        // Invalidate previous unused OTPs for this number
        var previousOtps = await _db.OtpRequests
            .Where(o => (o.MobileNumber == mobileNumber || o.MobileNumber == cleanMobile) && !o.IsUsed && o.Purpose == purpose)
            .ToListAsync();
        
        foreach (var otp in previousOtps)
        {
            otp.IsUsed = true;
        }

        var isTestMode = string.Equals(Environment.GetEnvironmentVariable("OTP_TEST_MODE"), "true", StringComparison.OrdinalIgnoreCase);
        var isProd = string.Equals(Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT"), "Production", StringComparison.OrdinalIgnoreCase);
        var testOtp = Environment.GetEnvironmentVariable("TEST_OTP");
        var otpCode = (!isProd && isTestMode && !string.IsNullOrWhiteSpace(testOtp))
            ? testOtp
            : System.Security.Cryptography.RandomNumberGenerator.GetInt32(100000, 1000000).ToString();

        var otpRequest = new OtpRequest
        {
            MobileNumber = cleanMobile,
            OtpCode = otpCode,
            Purpose = purpose,
            ExpiresAt = DateTime.UtcNow.AddMinutes(OtpExpiryMinutes),
            CreatedAt = DateTime.UtcNow
        };

        _db.OtpRequests.Add(otpRequest);
        await _db.SaveChangesAsync();

        // In development / testing, return the OTP directly for testing convenience
        return otpCode;
    }

    public async Task<bool> VerifyOtpAsync(string mobileNumber, string otpCode, string purpose = "LOGIN")
    {
        var cleanMobile = BigBSmsService.NormalizeMobileNumber(mobileNumber);
        var cleanInputOtp = otpCode?.Trim() ?? string.Empty;
        var otpRequest = await _db.OtpRequests
            .Where(o => (o.MobileNumber == mobileNumber || o.MobileNumber == cleanMobile)
                     && !o.IsUsed
                     && o.Purpose == purpose
                     && o.ExpiresAt > DateTime.UtcNow)
            .OrderByDescending(o => o.CreatedAt)
            .FirstOrDefaultAsync();

        if (otpRequest == null)
            return false;

        var valid = otpRequest.OtpCode == (otpCode?.Trim() ?? string.Empty);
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
