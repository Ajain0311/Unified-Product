using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using SuperApp.API.Data;

#nullable disable

namespace SuperApp.API.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261218094500_DisableLegacySeededAdmin")]
public sealed class DisableLegacySeededAdmin : Migration
{
    // Exact historical test seed from AddThumbObject, not an operator credential.
    private const string SeededHash = "$2a$11$kEvB4pFxE0IhjD28yqLBZO.8xYR7daOP4JsmF8Ls4Oxfpcl3MYh5O";

    protected override void Up(MigrationBuilder migrationBuilder)
    {
        if (migrationBuilder.ActiveProvider?.Contains("Npgsql", StringComparison.OrdinalIgnoreCase) == true)
        {
            // UPDATE locks the matching row. Only the row returned by that update can lose its roles.
            migrationBuilder.Sql($"""
                WITH disabled AS (
                    UPDATE users
                    SET is_active = FALSE, password_hash = NULL
                    WHERE id = 1 AND mobile_number = '9999999999'
                      AND password_hash = '{SeededHash}'
                    RETURNING id
                )
                DELETE FROM user_roles
                WHERE user_id IN (SELECT id FROM disabled);
                """);
        }
        else if (migrationBuilder.ActiveProvider?.Contains("SqlServer", StringComparison.OrdinalIgnoreCase) == true)
        {
            // Use a binary collation so a changed hash cannot match case-insensitively.
            migrationBuilder.Sql($"""
                DECLARE @disabled TABLE (Id bigint);
                UPDATE Users
                SET IsActive = 0, PasswordHash = NULL
                OUTPUT inserted.Id INTO @disabled
                WHERE Id = 1 AND MobileNumber = '9999999999'
                  AND PasswordHash COLLATE Latin1_General_100_BIN2 = '{SeededHash}'
                  AND LEN(PasswordHash + N'#') = LEN(N'{SeededHash}#')
                  AND LEN(MobileNumber + N'#') = 11;
                DELETE FROM UserRoles WHERE UserId IN (SELECT Id FROM @disabled);
                """);
        }
        else
        {
            throw new NotSupportedException("Legacy seeded admin cleanup requires PostgreSQL or SQL Server.");
        }
    }

    // Never restore an insecure account or its role grants on rollback.
    protected override void Down(MigrationBuilder migrationBuilder) { }
}
