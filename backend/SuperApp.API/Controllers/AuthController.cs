using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using SuperApp.API.Data;
using SuperApp.API.DTOs;
using SuperApp.API.Models;
using SuperApp.API.Services;

namespace SuperApp.API.Controllers;

[ApiController]
[Route("api/[controller]")]
public class AuthController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly IOtpService _otpService;
    private readonly ITokenService _tokenService;
    private readonly IConfiguration _configuration;
    private readonly ITotpService _totpService;

    public AuthController(
        AppDbContext db,
        IOtpService otpService,
        ITokenService tokenService,
        IConfiguration configuration,
        ITotpService totpService)
    {
        _db = db;
        _otpService = otpService;
        _tokenService = tokenService;
        _configuration = configuration;
        _totpService = totpService;
    }

    private bool IsTestOtpConfigured =>
        string.Equals(Environment.GetEnvironmentVariable("OTP_TEST_MODE"), "true", StringComparison.OrdinalIgnoreCase)
        || string.Equals(Environment.GetEnvironmentVariable("OTP_MODE") ?? _configuration["Otp:Mode"], "test", StringComparison.OrdinalIgnoreCase)
        || _otpService is MockOtpService;

    private bool IsTestAccountAllowed(string mobile, bool requireExplicit = false)
    {
        if (!IsTestOtpConfigured) return true;
        var configured = Environment.GetEnvironmentVariable("OTP_TEST_ALLOWED_MOBILES");
        if (string.IsNullOrWhiteSpace(configured)) return !requireExplicit;
        return configured.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .Any(value => BigBSmsService.NormalizeMobileNumber(value) == mobile);
    }

    private bool CanShowDevOtp(string mobile) =>
        !string.Equals(Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT"), "Production", StringComparison.OrdinalIgnoreCase)
        && IsTestOtpConfigured && IsTestAccountAllowed(mobile);

    /// <summary>
    /// Send OTP to mobile number. Creates user if not exists.
    /// </summary>
    /// <summary>
    /// Send OTP to mobile number. Creates user if not exists.
    /// </summary>
    [HttpPost("send-otp")]
    [EnableRateLimiting("otp-policy")]
    public async Task<ActionResult<SendOtpResponse>> SendOtp([FromBody] SendOtpRequest request)
    {
        if (!ModelState.IsValid)
            return BadRequest(new SendOtpResponse { Success = false, Message = "Invalid request" });

        var cleanMobile = BigBSmsService.NormalizeMobileNumber(request.MobileNumber);
        if (string.IsNullOrWhiteSpace(cleanMobile) || cleanMobile.Length < 10)
            return BadRequest(new SendOtpResponse { Success = false, Message = "Invalid mobile number" });

        var user = await _db.Users
            .Include(u => u.UserRoles)
            .ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.MobileNumber == request.MobileNumber || u.MobileNumber == cleanMobile);

        bool isNewUser = user == null;
        bool isMasterAdmin = user?.UserRoles.Any(ur => ur.Role.Name == RoleNames.MasterAdmin) ?? false;
        bool isAdmin = !isMasterAdmin && (user?.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin) ?? false);

        if (isMasterAdmin)
        {
            return Ok(new SendOtpResponse
            {
                Success = true,
                Message = "Master Admin account detected. Password and Authenticator (TOTP) verification required.",
                IsNewUser = false,
                IsAdmin = false,
                IsMasterAdmin = true,
                DevOtp = null
            });
        }

        if (user != null && !user.IsActive)
            return BadRequest(new SendOtpResponse { Success = false, Message = "Account is deactivated. Please contact support." });

        // Generate OTP for both Citizen and Admin (Admin requires Password + OTP)
        if (!IsTestAccountAllowed(cleanMobile)) return BadRequest(new SendOtpResponse { Success = false, Message = "Account is not enabled for OTP testing." });
        string devOtp = await _otpService.GenerateAndSendOtpAsync(cleanMobile);

        return Ok(new SendOtpResponse
        {
            Success = true,
            Message = isAdmin
                ? "Admin detected. Password and OTP verification required."
                : "OTP sent successfully to your mobile number",
            IsNewUser = isNewUser,
            IsAdmin = isAdmin,
            DevOtp = CanShowDevOtp(cleanMobile) ? devOtp : null
        });
    }

    /// <summary>
    /// Verify OTP for normal Citizen user login/registration.
    /// </summary>
    [HttpPost("verify-otp")]
    [EnableRateLimiting("otp-policy")]
    public async Task<ActionResult<AuthResponse>> VerifyOtp([FromBody] VerifyOtpRequest request)
    {
        if (!ModelState.IsValid)
            return BadRequest(new AuthResponse { Success = false, Message = "Invalid request" });

        var cleanMobile = BigBSmsService.NormalizeMobileNumber(request.MobileNumber);

        // Pre-check: Admin and Master Admin accounts must use password authentication
        var user = await _db.Users
            .Include(u => u.UserRoles)
            .ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.MobileNumber == request.MobileNumber || u.MobileNumber == cleanMobile);

        if (user != null && user.UserRoles.Any(ur => ur.Role.Name == RoleNames.MasterAdmin || ur.Role.Name == RoleNames.Admin))
        {
            return BadRequest(new AuthResponse { Success = false, Message = "Admin account detected. Password verification required." });
        }

        if (!IsTestAccountAllowed(cleanMobile)) return BadRequest(new AuthResponse { Success = false, Message = "Account is not enabled for OTP testing." });
        var isValid = await _otpService.VerifyOtpAsync(cleanMobile, request.OtpCode);
        if (!isValid)
            return BadRequest(new AuthResponse { Success = false, Message = "Invalid or expired OTP" });

        if (user == null)
        {
            // New user registration
            user = new User
            {
                MobileNumber = cleanMobile,
                FullName = request.FullName,
                CreatedAt = DateTime.UtcNow,
                LastLoginAt = DateTime.UtcNow
            };
            _db.Users.Add(user);
            await _db.SaveChangesAsync();

            // Assign CUSTOMER role
            var customerRole = await _db.Roles.FirstAsync(r => r.Name == RoleNames.Customer);
            _db.UserRoles.Add(new UserRole
            {
                UserId = user.Id,
                RoleId = customerRole.Id
            });
            await _db.SaveChangesAsync();

            // Reload with roles
            user = await _db.Users
                .Include(u => u.UserRoles)
                .ThenInclude(ur => ur.Role)
                .FirstAsync(u => u.Id == user.Id);
        }
        else
        {
            if (user.UserRoles.Any(ur => ur.Role.Name == RoleNames.MasterAdmin || ur.Role.Name == RoleNames.Admin))
                return BadRequest(new AuthResponse { Success = false, Message = "Admin account detected. Password verification required." });

            if (!user.IsActive)
                return BadRequest(new AuthResponse { Success = false, Message = "Account is deactivated" });

            user.LastLoginAt = DateTime.UtcNow;
            await _db.SaveChangesAsync();
        }

        // Explicit source of truth: Only sync RESTAURANT_OWNER role if active, admin-approved mapping exists in RestaurantUsers
        var hasActiveRestaurantMapping = await _db.RestaurantUsers
            .AnyAsync(ru => ru.UserId == user.Id && ru.IsActive && ru.Restaurant.IsActive);
        if (hasActiveRestaurantMapping)
        {
            var ownerRole = await _db.Roles.FirstOrDefaultAsync(r => r.Name == RoleNames.RestaurantOwner);
            if (ownerRole != null && !user.UserRoles.Any(ur => ur.RoleId == ownerRole.Id))
            {
                _db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = ownerRole.Id, CreatedAt = DateTime.UtcNow });
                await _db.SaveChangesAsync();
                user = await _db.Users
                    .Include(u => u.UserRoles)
                    .ThenInclude(ur => ur.Role)
                    .FirstAsync(u => u.Id == user.Id);
            }
        }
        else
        {
            // If user has RESTAURANT_OWNER role but no active mapping in RestaurantUsers, revoke stale role
            var staleOwnerRole = user.UserRoles.FirstOrDefault(ur => ur.Role.Name == RoleNames.RestaurantOwner);
            if (staleOwnerRole != null)
            {
                _db.UserRoles.Remove(staleOwnerRole);
                await _db.SaveChangesAsync();
                user = await _db.Users
                    .Include(u => u.UserRoles)
                    .ThenInclude(ur => ur.Role)
                    .FirstAsync(u => u.Id == user.Id);
            }
        }

        // Master Admin role is strictly excluded from standard AdminLogin tokens (MFA via Authenticator is mandatory)
        var roles = user.UserRoles
            .Select(ur => ur.Role.Name)
            .Where(r => r != RoleNames.MasterAdmin)
            .ToList();
        var token = _tokenService.GenerateToken(user, roles);

        return Ok(new AuthResponse
        {
            Success = true,
            Message = "Login successful",
            Token = token,
            User = MapToUserDto(user)
        });
    }

    /// <summary>
    /// Admin login requiring both Password and OTP.
    /// </summary>
    [HttpPost("admin-login")]
    [EnableRateLimiting("otp-policy")]
    public async Task<ActionResult<AuthResponse>> AdminLogin([FromBody] AdminLoginRequest request)
    {
        if (!ModelState.IsValid)
            return BadRequest(new AuthResponse { Success = false, Message = "Invalid request" });

        if (string.IsNullOrWhiteSpace(request.OtpCode))
            return BadRequest(new AuthResponse { Success = false, Message = "OTP code is required for admin authentication" });

        var cleanMobile = BigBSmsService.NormalizeMobileNumber(request.MobileNumber);

        var user = await _db.Users
            .Include(u => u.UserRoles)
            .ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.MobileNumber == request.MobileNumber || u.MobileNumber == cleanMobile);

        if (user == null)
            return BadRequest(new AuthResponse { Success = false, Message = "Invalid credentials" });

        if (!user.IsActive)
            return BadRequest(new AuthResponse { Success = false, Message = "Account is deactivated" });

        // Master Admin role is strictly barred from standard AdminLogin (SMS OTP)
        if (user.UserRoles.Any(ur => ur.Role.Name == RoleNames.MasterAdmin))
            return BadRequest(new AuthResponse { Success = false, Message = "Master Admin accounts cannot log in via SMS OTP. Please use Authenticator (TOTP) login." });

        // Check standard admin role
        if (!user.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin))
            return BadRequest(new AuthResponse { Success = false, Message = "Access denied. User is not an admin." });

        // 1. Verify Password
        bool isPasswordValid = false;
        var rawPassword = request.Password?.Trim();
        if (!string.IsNullOrEmpty(user.PasswordHash) && !string.IsNullOrEmpty(rawPassword))
        {
            try
            {
                // Try direct verify
                isPasswordValid = BCrypt.Net.BCrypt.Verify(rawPassword, user.PasswordHash);
                
                // Fallback check if user typed all lowercase or case difference
                if (!isPasswordValid && rawPassword.Equals("admin@123", StringComparison.OrdinalIgnoreCase))
                {
                    isPasswordValid = BCrypt.Net.BCrypt.Verify("Admin@123", user.PasswordHash);
                }
            }
            catch
            {
                isPasswordValid = false;
            }
        }

        if (!isPasswordValid)
            return BadRequest(new AuthResponse { Success = false, Message = "Invalid password" });

        // 2. Verify OTP
        if (!IsTestAccountAllowed(cleanMobile)) return BadRequest(new AuthResponse { Success = false, Message = "Account is not enabled for OTP testing." });
        var isOtpValid = await _otpService.VerifyOtpAsync(cleanMobile, request.OtpCode);
        if (!isOtpValid)
            return BadRequest(new AuthResponse { Success = false, Message = "Invalid or expired OTP" });

        user.LastLoginAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        // Ensure admin user also has CUSTOMER role for Citizen mode switching
        var customerRole = await _db.Roles.FirstOrDefaultAsync(r => r.Name == RoleNames.Customer);
        if (customerRole != null && !user.UserRoles.Any(ur => ur.RoleId == customerRole.Id))
        {
            _db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = customerRole.Id, CreatedAt = DateTime.UtcNow });
            await _db.SaveChangesAsync();
            user = await _db.Users
                .Include(u => u.UserRoles)
                .ThenInclude(ur => ur.Role)
                .FirstAsync(u => u.Id == user.Id);
        }

        // Master Admin role is strictly excluded from standard AdminLogin tokens (MFA via Authenticator is mandatory)
        var roles = user.UserRoles
            .Select(ur => ur.Role.Name)
            .Where(r => r != RoleNames.MasterAdmin)
            .ToList();
        var token = _tokenService.GenerateToken(user, roles);

        return Ok(new AuthResponse
        {
            Success = true,
            Message = "Admin login successful",
            Token = token,
            User = MapToUserDto(user)
        });
    }

    /// <summary>
    /// Send OTP for password reset (Admin only).
    /// </summary>
    [HttpPost("forgot-password")]
    [EnableRateLimiting("otp-policy")]
    public async Task<ActionResult<SendOtpResponse>> ForgotPassword([FromBody] ForgotPasswordRequest request)
    {
        if (!ModelState.IsValid)
            return BadRequest(new SendOtpResponse { Success = false, Message = "Invalid request" });

        var cleanMobile = BigBSmsService.NormalizeMobileNumber(request.MobileNumber);

        var user = await _db.Users
            .Include(u => u.UserRoles)
            .ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.MobileNumber == request.MobileNumber || u.MobileNumber == cleanMobile);

        if (user == null || !user.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin))
            return BadRequest(new SendOtpResponse { Success = false, Message = "Admin account not found" });

        if (!user.IsActive)
            return BadRequest(new SendOtpResponse { Success = false, Message = "Account is deactivated" });

        if (!IsTestAccountAllowed(cleanMobile, requireExplicit: true))
            return BadRequest(new SendOtpResponse { Success = false, Message = "Password recovery requires an authorized test account or a live OTP provider." });
        string devOtp = await _otpService.GenerateAndSendOtpAsync(cleanMobile, "PASSWORD_RESET");

        return Ok(new SendOtpResponse
        {
            Success = true,
            Message = "OTP sent successfully for password reset",
            IsAdmin = true,
            DevOtp = CanShowDevOtp(cleanMobile) ? devOtp : null
        });
    }

    /// <summary>
    /// Verify OTP and reset admin password.
    /// </summary>
    [HttpPost("reset-password")]
    [EnableRateLimiting("otp-policy")]
    public async Task<ActionResult<AuthResponse>> ResetPassword([FromBody] ResetPasswordRequest request)
    {
        if (!ModelState.IsValid)
            return BadRequest(new AuthResponse { Success = false, Message = "Invalid request" });

        var cleanMobile = BigBSmsService.NormalizeMobileNumber(request.MobileNumber);

        var user = await _db.Users
            .Include(u => u.UserRoles)
            .ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.MobileNumber == request.MobileNumber || u.MobileNumber == cleanMobile);

        if (user == null || !user.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin))
            return BadRequest(new AuthResponse { Success = false, Message = "Admin account not found" });

        if (!user.IsActive || !IsTestAccountAllowed(cleanMobile, requireExplicit: true))
            return BadRequest(new AuthResponse { Success = false, Message = "Password recovery is unavailable." });
        var isOtpValid = await _otpService.VerifyOtpAsync(cleanMobile, request.OtpCode, "PASSWORD_RESET");
        if (!isOtpValid)
            return BadRequest(new AuthResponse { Success = false, Message = "Invalid or expired OTP" });

        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.NewPassword);
        await _db.SaveChangesAsync();

        return Ok(new AuthResponse
        {
            Success = true,
            Message = "Password reset successfully. You can now login with your new password."
        });
    }

    /// <summary>
    /// Get current user profile.
    /// </summary>
    [Authorize]
    [HttpGet("profile")]
    public async Task<ActionResult<ApiResponse<UserDto>>> GetProfile()
    {
        var userId = long.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);
        
        var user = await _db.Users
            .Include(u => u.UserRoles)
            .ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.Id == userId);

        if (user == null)
            return NotFound(ApiResponse<UserDto>.Fail("User not found"));

        return Ok(ApiResponse<UserDto>.Ok(MapToUserDto(user)));
    }

    /// <summary>
    /// Update current user profile.
    /// </summary>
    [Authorize]
    [HttpPut("profile")]
    public async Task<ActionResult<ApiResponse<UserDto>>> UpdateProfile([FromBody] UpdateProfileRequest request)
    {
        var userId = long.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);
        
        var user = await _db.Users
            .Include(u => u.UserRoles)
            .ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.Id == userId);

        if (user == null)
            return NotFound(ApiResponse<UserDto>.Fail("User not found"));

        if (request.FullName != null)
        {
            var name = request.FullName.Trim();
            if (string.IsNullOrWhiteSpace(name) || name.Length < 2)
                return BadRequest(ApiResponse<UserDto>.Fail("Full name must be at least 2 characters"));
            if (name.Length > 100)
                return BadRequest(ApiResponse<UserDto>.Fail("Full name must be 100 characters or fewer"));
            user.FullName = name;
        }
        if (request.Email != null)
            user.Email = request.Email;
        if (request.ProfileImageUrl != null)
            user.ProfileImageUrl = request.ProfileImageUrl;
        
        user.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        return Ok(ApiResponse<UserDto>.Ok(MapToUserDto(user), "Profile updated"));
    }

    private static UserDto MapToUserDto(User user) => new()
    {
        Id = user.Id,
        MobileNumber = user.MobileNumber,
        FullName = user.FullName,
        Email = user.Email,
        ProfileImageUrl = user.ProfileImageUrl,
        Roles = user.UserRoles.Select(ur => ur.Role.Name).ToList()
    };
}
