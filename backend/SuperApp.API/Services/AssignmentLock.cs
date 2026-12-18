using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using SuperApp.API.Data;

namespace SuperApp.API.Services;

// Serialize competing assignments across API replicas, including requests that
// already run inside an idempotency transaction. Only commit transactions we own.
internal static class AssignmentLock
{
    // Never replay an MVC operation with external side effects on a transient failure.
    public static Task<T> RunAsync<T>(AppDbContext db, Func<Task<T>> action)
    {
        if (db.Database.CurrentTransaction != null || !db.Database.IsRelational()) return action();
        var invoked = false;
        return db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (invoked) throw new InvalidOperationException("Refresh before retrying the operation.");
            invoked = true;
            return await action();
        });
    }

    public static async Task<IDbContextTransaction?> AcquireAsync(AppDbContext db, string resource)
    {
        if (!db.Database.IsRelational()) return null;
        var transaction = db.Database.CurrentTransaction == null
            ? await db.Database.BeginTransactionAsync() : null;
        try
        {
            if (db.Database.IsNpgsql())
                await db.Database.ExecuteSqlInterpolatedAsync(
                    $"SELECT pg_advisory_xact_lock(hashtextextended({resource}, 0))");
            else if (db.Database.IsSqlServer())
                await db.Database.ExecuteSqlInterpolatedAsync(
                    $"DECLARE @rc int; EXEC @rc = sp_getapplock @Resource={resource}, @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=5000; IF @rc < 0 THROW 51000, 'Assignment lock unavailable', 1;");
            return transaction;
        }
        catch
        {
            if (transaction != null) await transaction.DisposeAsync();
            throw;
        }
    }
}
