using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using SuperApp.API.Data;
using SuperApp.API.Models;

namespace SuperApp.API.Controllers;

[ApiController]
[Route("api/deletion-requests")]
public class DeletionRequestsController(AppDbContext db) : ControllerBase
{
    public sealed record Submission(
        [Required, RegularExpression(@"^[6-9][0-9]{9}$")] string Phone);

    // The existing admin review queue records requests only. A submitted number
    // is never proof of identity or authorization to erase an account.
    [HttpPost]
    [AllowAnonymous]
    [EnableRateLimiting("deletion-policy")]
    public async Task<IActionResult> Submit(Submission input, CancellationToken ct)
    {
        var phone = input.Phone;
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u =>
            u.MobileNumber == phone || u.MobileNumber == "+91" + phone || u.MobileNumber == "91" + phone, ct);
        if (user != null && !await db.BusinessRequests.AnyAsync(r =>
                r.UserId == user.Id && r.RequestType == "ACCOUNT_DELETION" &&
                r.Status != BusinessRequestStatuses.Completed && r.Status != BusinessRequestStatuses.Rejected, ct))
        {
            db.BusinessRequests.Add(new BusinessRequest
            {
                UserId = user.Id,
                RequestType = "ACCOUNT_DELETION",
                Title = "Account deletion request — identity unverified",
                Description = "Verify ownership directly with the registered account holder before processing. This ticket alone does not authorize deletion.",
                BusinessName = "RJ09 Sewa support",
                ContactPhone = user.MobileNumber
            });
            await db.SaveChangesAsync(ct);
        }

        // Give the same acknowledgement for unknown numbers and repeat requests.
        return Accepted(new { received = true });
    }
}
