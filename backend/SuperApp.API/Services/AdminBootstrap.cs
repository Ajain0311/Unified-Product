using System.Data;
using System.Text;
using Microsoft.EntityFrameworkCore;
using SuperApp.API.Data;
using SuperApp.API.Models;

namespace SuperApp.API.Services;

public static class AdminBootstrap
{
    public static async Task CreateAsync(AppDbContext db)
    {
        var mobile = BigBSmsService.NormalizeMobileNumber(Environment.GetEnvironmentVariable("BOOTSTRAP_ADMIN_MOBILE") ?? "");
        var password = Environment.GetEnvironmentVariable("BOOTSTRAP_ADMIN_PASSWORD") ?? "";
        var roleName = Environment.GetEnvironmentVariable("BOOTSTRAP_ADMIN_ROLE") ?? RoleNames.Admin;
        if (roleName != RoleNames.Admin && roleName != RoleNames.MasterAdmin)
            throw new InvalidOperationException("Bootstrap role must be ADMIN or MASTER_ADMIN.");
        if (mobile.Length != 10 || !mobile.All(char.IsDigit) || password.Length < 16 || Encoding.UTF8.GetByteCount(password) > 72)
            throw new InvalidOperationException("Provide a valid mobile and a strong 16–72 byte bootstrap password.");
        if (!db.Database.IsRelational())
            throw new InvalidOperationException("Bootstrap requires a persistent relational database.");
        // The configured provider uses retrying execution strategies; encompass the
        // complete serializable transaction in one retryable operation.
        var strategy = db.Database.CreateExecutionStrategy();
        await strategy.ExecuteAsync(async () =>
        {
            db.ChangeTracker.Clear();
            await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable);
            var role = await db.Roles.SingleAsync(r => r.Name == roleName);
            if (await db.UserRoles.AnyAsync(ur => ur.RoleId == role.Id))
                throw new InvalidOperationException("An account with this admin role already exists; bootstrap refused.");
            if (await db.Users.AnyAsync(u => u.MobileNumber == mobile || u.MobileNumber == "+91" + mobile))
                throw new InvalidOperationException("This mobile already belongs to a user; bootstrap refused.");
            db.Users.Add(new User
            {
                MobileNumber = mobile,
                FullName = roleName == RoleNames.MasterAdmin ? "Master Admin" : "Administrator",
                PasswordHash = BCrypt.Net.BCrypt.HashPassword(password),
                IsActive = true,
                UserRoles = new List<UserRole> { new() { RoleId = role.Id } }
            });
            await db.SaveChangesAsync();
            await transaction.CommitAsync();
        });
    }
}
