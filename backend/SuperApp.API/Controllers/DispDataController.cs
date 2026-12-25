using System.Data;
using System.Data.Common;
using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using NpgsqlTypes;
using SuperApp.API.Data;
using SuperApp.API.DTOs;

namespace SuperApp.API.Controllers;

[ApiController]
[Route("api/dispdata")]
[Authorize(Policy = "MasterAdminOnly")]
public class DispDataController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly ILogger<DispDataController> _logger;

    private static readonly HashSet<string> SensitiveColumns = new(StringComparer.OrdinalIgnoreCase)
    {
        "password_hash",
        "totp_secret",
        "totp_recovery_codes",
        "blob_object",
        "thumb_object"
    };

    private static readonly HashSet<string> ReadOnlyTables = new(StringComparer.OrdinalIgnoreCase)
    {
        "__ef_migrations_history",
        "idempotency_records",
        "documents"
    };

    private static readonly string[] OverviewKeyTables =
    {
        "users",
        "marketplace_listings",
        "marketplace_offers",
        "restaurants",
        "food_items",
        "food_orders",
        "rides",
        "payments",
        "chat_conversations",
        "chat_messages",
        "coupons",
        "banners"
    };

    public DispDataController(AppDbContext db, ILogger<DispDataController> logger)
    {
        _db = db;
        _logger = logger;
    }

    private string ActorLabel =>
        $"user#{User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? "?"}";

    private static string QuoteIdent(string ident) =>
        "\"" + ident.Replace("\"", "\"\"") + "\"";

    private sealed class ColumnMeta
    {
        public string Name { get; set; } = string.Empty;
        public string DataType { get; set; } = string.Empty;
        public string UdtName { get; set; } = string.Empty;
        public bool IsNullable { get; set; }
        public bool IsPrimaryKey { get; set; }
        public bool HasDefault { get; set; }
        public bool IsIdentity { get; set; }
        public bool IsGenerated { get; set; }
        public int? MaxLength { get; set; }
        public bool IsSensitiveHidden { get; set; }
        public bool IsReadOnly { get; set; }
    }

    private sealed class TableMeta
    {
        public string Name { get; set; } = string.Empty;
        public string Group { get; set; } = "Other";
        public long RowCount { get; set; }
        public string? PrimaryKey { get; set; }
        public bool ReadOnly { get; set; }
        public bool CompositePrimaryKey { get; set; }
    }

    private static string ResolveGroup(string table)
    {
        var t = table.ToLowerInvariant();
        if (t.StartsWith("marketplace") || t is "listing_images" or "favorites" or "chat_conversations" or "chat_messages")
            return "Marketplace";
        if (t.StartsWith("food") || t.StartsWith("restaurant") || t is "bar_reservations")
            return "Food & Bars";
        if (t.StartsWith("ride") || t.StartsWith("driver"))
            return "Rides & Drivers";
        if (t.StartsWith("payment") || t.Contains("commission") || t.Contains("settlement") || t.StartsWith("coupon"))
            return "Finance";
        if (t.StartsWith("user") || t is "roles" or "addresses" or "otp_requests" or "role_applications" or "deletion_requests")
            return "Users & Auth";
        if (t.StartsWith("stay") || t.StartsWith("water") || t.StartsWith("business"))
            return "Other Modules";
        if (t is "banners" or "reviews" or "notifications" or "notification_campaigns" or "app_settings")
            return "Content & Config";
        return "System";
    }

    private async Task<DbConnection> OpenConnectionAsync(CancellationToken ct)
    {
        var conn = _db.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open)
            await conn.OpenAsync(ct);
        return conn;
    }

    private async Task<HashSet<string>> GetPublicTablesAsync(DbConnection conn, CancellationToken ct)
    {
        var tables = new HashSet<string>(StringComparer.Ordinal);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = @"
            SELECT table_name
            FROM information_schema.tables
            WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
            ORDER BY table_name;";
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            tables.Add(reader.GetString(0));
        }
        return tables;
    }

    private async Task<List<ColumnMeta>> GetColumnsAsync(DbConnection conn, string table, CancellationToken ct)
    {
        var pkCols = new HashSet<string>(StringComparer.Ordinal);
        await using (var pkCmd = conn.CreateCommand())
        {
            pkCmd.CommandText = @"
                SELECT kcu.column_name
                FROM information_schema.table_constraints tc
                JOIN information_schema.key_column_usage kcu
                  ON tc.constraint_name = kcu.constraint_name
                 AND tc.table_schema = kcu.table_schema
                 AND tc.table_name = kcu.table_name
                WHERE tc.table_schema = 'public'
                  AND tc.table_name = @t
                  AND tc.constraint_type = 'PRIMARY KEY';";
            var p = pkCmd.CreateParameter();
            p.ParameterName = "@t";
            p.Value = table;
            pkCmd.Parameters.Add(p);
            await using var r = await pkCmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct)) pkCols.Add(r.GetString(0));
        }

        var cols = new List<ColumnMeta>();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = @"
            SELECT
                column_name,
                data_type,
                udt_name,
                is_nullable,
                column_default,
                is_identity,
                is_generated,
                character_maximum_length
            FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = @t
            ORDER BY ordinal_position;";
        var tp = cmd.CreateParameter();
        tp.ParameterName = "@t";
        tp.Value = table;
        cmd.Parameters.Add(tp);

        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            var name = reader.GetString(0);
            var isPk = pkCols.Contains(name);
            var hasDefault = !reader.IsDBNull(4);
            var isIdentity = string.Equals(reader.GetString(5), "YES", StringComparison.OrdinalIgnoreCase);
            var isGenerated = !string.Equals(reader.GetString(6), "NEVER", StringComparison.OrdinalIgnoreCase);
            var isHidden = SensitiveColumns.Contains(name);
            var udt = reader.GetString(2);
            if (string.Equals(udt, "bytea", StringComparison.OrdinalIgnoreCase))
                isHidden = true;

            cols.Add(new ColumnMeta
            {
                Name = name,
                DataType = reader.GetString(1),
                UdtName = udt,
                IsNullable = string.Equals(reader.GetString(3), "YES", StringComparison.OrdinalIgnoreCase),
                IsPrimaryKey = isPk,
                HasDefault = hasDefault,
                IsIdentity = isIdentity,
                IsGenerated = isGenerated,
                MaxLength = reader.IsDBNull(7) ? null : reader.GetInt32(7),
                IsSensitiveHidden = isHidden,
                IsReadOnly = isHidden || isIdentity || isGenerated
            });
        }
        return cols;
    }

    private async Task<long> EstimateOrCountRowsAsync(DbConnection conn, string table, CancellationToken ct)
    {
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = $"SELECT COUNT(*) FROM {QuoteIdent("public")}.{QuoteIdent(table)};";
        var result = await cmd.ExecuteScalarAsync(ct);
        return result == null || result == DBNull.Value ? 0 : Convert.ToInt64(result, CultureInfo.InvariantCulture);
    }

    private static object? NormalizeDbValue(object? val)
    {
        if (val == null || val == DBNull.Value) return null;
        return val switch
        {
            DateTime dt => dt.Kind == DateTimeKind.Unspecified ? DateTime.SpecifyKind(dt, DateTimeKind.Utc).ToString("O") : dt.ToUniversalTime().ToString("O"),
            DateTimeOffset dto => dto.ToUniversalTime().ToString("O"),
            byte[] => "[binary]",
            Guid g => g.ToString(),
            _ => val
        };
    }

    private static NpgsqlParameter CreateTypedParameter(string name, object? rawJsonValue, ColumnMeta col)
    {
        var param = new NpgsqlParameter { ParameterName = name };

        if (rawJsonValue == null)
        {
            param.Value = DBNull.Value;
            return param;
        }

        string str;
        if (rawJsonValue is JsonElement je)
        {
            if (je.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
            {
                param.Value = DBNull.Value;
                return param;
            }
            if (col.UdtName is "json" or "jsonb")
            {
                param.NpgsqlDbType = col.UdtName == "jsonb" ? NpgsqlDbType.Jsonb : NpgsqlDbType.Json;
                param.Value = je.ValueKind == JsonValueKind.String ? je.GetString() ?? "null" : je.GetRawText();
                return param;
            }
            if (col.UdtName == "bool")
            {
                param.NpgsqlDbType = NpgsqlDbType.Boolean;
                param.Value = je.ValueKind == JsonValueKind.True || (je.ValueKind == JsonValueKind.String && bool.TryParse(je.GetString(), out var b) && b);
                return param;
            }
            str = je.ValueKind == JsonValueKind.String ? (je.GetString() ?? string.Empty) : je.GetRawText();
        }
        else
        {
            str = Convert.ToString(rawJsonValue, CultureInfo.InvariantCulture) ?? string.Empty;
        }

        if (string.IsNullOrEmpty(str) && col.IsNullable && col.UdtName is not ("text" or "varchar" or "bpchar" or "char"))
        {
            param.Value = DBNull.Value;
            return param;
        }

        switch (col.UdtName.ToLowerInvariant())
        {
            case "int2":
                param.NpgsqlDbType = NpgsqlDbType.Smallint;
                param.Value = short.Parse(str, CultureInfo.InvariantCulture);
                break;
            case "int4":
                param.NpgsqlDbType = NpgsqlDbType.Integer;
                param.Value = int.Parse(str, CultureInfo.InvariantCulture);
                break;
            case "int8":
                param.NpgsqlDbType = NpgsqlDbType.Bigint;
                param.Value = long.Parse(str, CultureInfo.InvariantCulture);
                break;
            case "numeric":
            case "decimal":
                param.NpgsqlDbType = NpgsqlDbType.Numeric;
                param.Value = decimal.Parse(str, CultureInfo.InvariantCulture);
                break;
            case "float4":
                param.NpgsqlDbType = NpgsqlDbType.Real;
                param.Value = float.Parse(str, CultureInfo.InvariantCulture);
                break;
            case "float8":
                param.NpgsqlDbType = NpgsqlDbType.Double;
                param.Value = double.Parse(str, CultureInfo.InvariantCulture);
                break;
            case "bool":
                param.NpgsqlDbType = NpgsqlDbType.Boolean;
                param.Value = bool.Parse(str);
                break;
            case "uuid":
                param.NpgsqlDbType = NpgsqlDbType.Uuid;
                param.Value = Guid.Parse(str);
                break;
            case "date":
                param.NpgsqlDbType = NpgsqlDbType.Date;
                param.Value = DateOnly.Parse(str, CultureInfo.InvariantCulture);
                break;
            case "timestamptz":
                param.NpgsqlDbType = NpgsqlDbType.TimestampTz;
                param.Value = DateTimeOffset.Parse(str, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal).UtcDateTime;
                break;
            case "timestamp":
                param.NpgsqlDbType = NpgsqlDbType.Timestamp;
                param.Value = DateTime.SpecifyKind(DateTime.Parse(str, CultureInfo.InvariantCulture), DateTimeKind.Unspecified);
                break;
            case "jsonb":
                param.NpgsqlDbType = NpgsqlDbType.Jsonb;
                param.Value = str;
                break;
            case "json":
                param.NpgsqlDbType = NpgsqlDbType.Json;
                param.Value = str;
                break;
            default:
                param.Value = str;
                break;
        }
        return param;
    }

    private static bool IsTextSearchable(ColumnMeta c) =>
        !c.IsSensitiveHidden &&
        c.UdtName is "varchar" or "text" or "bpchar" or "char" or "int2" or "int4" or "int8" or "numeric" or "uuid" or "jsonb" or "json";

    [HttpGet("overview")]
    public async Task<ActionResult<ApiResponse<object>>> GetOverview(CancellationToken ct)
    {
        var conn = await OpenConnectionAsync(ct);
        var tables = await GetPublicTablesAsync(conn, ct);

        string dbName = string.Empty;
        string dbSize = string.Empty;
        await using (var metaCmd = conn.CreateCommand())
        {
            metaCmd.CommandText = "SELECT current_database(), pg_size_pretty(pg_database_size(current_database()));";
            await using var r = await metaCmd.ExecuteReaderAsync(ct);
            if (await r.ReadAsync(ct))
            {
                dbName = r.GetString(0);
                dbSize = r.GetString(1);
            }
        }

        var counts = new Dictionary<string, long>(StringComparer.Ordinal);
        foreach (var t in OverviewKeyTables)
        {
            if (tables.Contains(t))
                counts[t] = await EstimateOrCountRowsAsync(conn, t, ct);
        }

        return Ok(ApiResponse<object>.Ok(new
        {
            database = dbName,
            databaseSize = dbSize,
            tableCount = tables.Count,
            environment = Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT") ?? "Unknown",
            version = Environment.GetEnvironmentVariable("APP_VERSION") ?? "local",
            counts
        }));
    }

    [HttpGet("tables")]
    public async Task<ActionResult<ApiResponse<List<object>>>> GetTables(CancellationToken ct)
    {
        var conn = await OpenConnectionAsync(ct);
        var tableNames = await GetPublicTablesAsync(conn, ct);
        var results = new List<object>();

        foreach (var table in tableNames)
        {
            var cols = await GetColumnsAsync(conn, table, ct);
            var pks = cols.Where(c => c.IsPrimaryKey).Select(c => c.Name).ToList();
            var count = await EstimateOrCountRowsAsync(conn, table, ct);
            results.Add(new TableMeta
            {
                Name = table,
                Group = ResolveGroup(table),
                RowCount = count,
                PrimaryKey = pks.Count == 1 ? pks[0] : null,
                CompositePrimaryKey = pks.Count > 1,
                ReadOnly = ReadOnlyTables.Contains(table) || pks.Count != 1
            });
        }

        return Ok(ApiResponse<List<object>>.Ok(results));
    }

    [HttpGet("tables/{table}/schema")]
    public async Task<ActionResult<ApiResponse<object>>> GetSchema(string table, CancellationToken ct)
    {
        var conn = await OpenConnectionAsync(ct);
        var tables = await GetPublicTablesAsync(conn, ct);
        if (!tables.Contains(table))
            return NotFound(ApiResponse<object>.Fail($"Table '{table}' not found"));

        var cols = await GetColumnsAsync(conn, table, ct);
        var pks = cols.Where(c => c.IsPrimaryKey).Select(c => c.Name).ToList();
        return Ok(ApiResponse<object>.Ok(new
        {
            table,
            readOnly = ReadOnlyTables.Contains(table) || pks.Count != 1,
            primaryKey = pks.Count == 1 ? pks[0] : null,
            columns = cols.Where(c => !c.IsSensitiveHidden).ToList(),
            hiddenColumns = cols.Where(c => c.IsSensitiveHidden).Select(c => c.Name).ToList()
        }));
    }

    [HttpGet("tables/{table}/rows")]
    public async Task<ActionResult<ApiResponse<object>>> GetRows(
        string table,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 25,
        [FromQuery] string? search = null,
        [FromQuery] string? sortBy = null,
        [FromQuery] string? sortDir = "desc",
        CancellationToken ct = default)
    {
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 200);

        var conn = await OpenConnectionAsync(ct);
        var tables = await GetPublicTablesAsync(conn, ct);
        if (!tables.Contains(table))
            return NotFound(ApiResponse<object>.Fail($"Table '{table}' not found"));

        var cols = await GetColumnsAsync(conn, table, ct);
        var visibleCols = cols.Where(c => !c.IsSensitiveHidden).ToList();
        if (visibleCols.Count == 0)
            return Ok(ApiResponse<object>.Ok(new { table, rows = Array.Empty<object>(), totalCount = 0, page, pageSize, columns = visibleCols }));

        var pks = cols.Where(c => c.IsPrimaryKey).Select(c => c.Name).ToList();
        var pkCol = pks.Count == 1 ? pks[0] : null;
        var selectList = string.Join(", ", visibleCols.Select(c => QuoteIdent(c.Name)));
        var fullTable = $"{QuoteIdent("public")}.{QuoteIdent(table)}";

        var whereClause = string.Empty;
        string? searchTerm = null;
        if (!string.IsNullOrWhiteSpace(search))
        {
            var searchable = visibleCols.Where(IsTextSearchable).Take(12).ToList();
            if (searchable.Count > 0)
            {
                searchTerm = $"%{search.Trim()}%";
                whereClause = " WHERE " + string.Join(" OR ", searchable.Select(c => $"{QuoteIdent(c.Name)}::text ILIKE @q"));
            }
        }

        var orderCol = !string.IsNullOrWhiteSpace(sortBy) && visibleCols.Any(c => c.Name == sortBy)
            ? sortBy
            : pkCol ?? visibleCols[0].Name;
        var dir = string.Equals(sortDir, "asc", StringComparison.OrdinalIgnoreCase) ? "ASC" : "DESC";

        long totalCount;
        await using (var countCmd = conn.CreateCommand())
        {
            countCmd.CommandText = $"SELECT COUNT(*) FROM {fullTable}{whereClause};";
            if (searchTerm != null)
            {
                var p = new NpgsqlParameter("@q", NpgsqlDbType.Text) { Value = searchTerm };
                countCmd.Parameters.Add(p);
            }
            totalCount = Convert.ToInt64(await countCmd.ExecuteScalarAsync(ct), CultureInfo.InvariantCulture);
        }

        var rows = new List<Dictionary<string, object?>>();
        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = $"SELECT {selectList} FROM {fullTable}{whereClause} ORDER BY {QuoteIdent(orderCol)} {dir} LIMIT @lim OFFSET @off;";
            if (searchTerm != null)
                cmd.Parameters.Add(new NpgsqlParameter("@q", NpgsqlDbType.Text) { Value = searchTerm });
            cmd.Parameters.Add(new NpgsqlParameter("@lim", NpgsqlDbType.Integer) { Value = pageSize });
            cmd.Parameters.Add(new NpgsqlParameter("@off", NpgsqlDbType.Integer) { Value = (page - 1) * pageSize });

            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                var row = new Dictionary<string, object?>(StringComparer.Ordinal);
                for (var i = 0; i < visibleCols.Count; i++)
                {
                    row[visibleCols[i].Name] = NormalizeDbValue(reader.IsDBNull(i) ? null : reader.GetValue(i));
                }
                rows.Add(row);
            }
        }

        return Ok(ApiResponse<object>.Ok(new
        {
            table,
            readOnly = ReadOnlyTables.Contains(table) || pkCol == null,
            primaryKey = pkCol,
            columns = visibleCols,
            hiddenColumns = cols.Where(c => c.IsSensitiveHidden).Select(c => c.Name).ToList(),
            rows,
            totalCount,
            page,
            pageSize,
            sortBy = orderCol,
            sortDir = dir.ToLowerInvariant()
        }));
    }

    [HttpPost("tables/{table}/rows")]
    public async Task<ActionResult<ApiResponse<object>>> InsertRow(
        string table,
        [FromBody] Dictionary<string, JsonElement> values,
        CancellationToken ct)
    {
        if (ReadOnlyTables.Contains(table))
            return StatusCode(403, ApiResponse<object>.Fail($"Table '{table}' is read-only."));

        var conn = await OpenConnectionAsync(ct);
        var tables = await GetPublicTablesAsync(conn, ct);
        if (!tables.Contains(table))
            return NotFound(ApiResponse<object>.Fail($"Table '{table}' not found"));

        var cols = await GetColumnsAsync(conn, table, ct);
        var colMap = cols.ToDictionary(c => c.Name, StringComparer.Ordinal);
        var visibleCols = cols.Where(c => !c.IsSensitiveHidden).ToList();

        var insertCols = new List<string>();
        var insertParams = new List<string>();
        var npgParams = new List<NpgsqlParameter>();
        var idx = 0;

        foreach (var kv in values)
        {
            if (!colMap.TryGetValue(kv.Key, out var col)) continue;
            if (col.IsSensitiveHidden || col.IsIdentity || col.IsGenerated) continue;
            if (kv.Value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined && col.HasDefault) continue;
            if (kv.Value.ValueKind == JsonValueKind.String && string.IsNullOrEmpty(kv.Value.GetString()) && col.HasDefault && col.IsPrimaryKey) continue;

            var pName = $"@p{idx++}";
            try
            {
                npgParams.Add(CreateTypedParameter(pName, kv.Value, col));
            }
            catch (Exception ex)
            {
                return BadRequest(ApiResponse<object>.Fail($"Invalid value for '{col.Name}' ({col.DataType}): {ex.Message}"));
            }
            insertCols.Add(QuoteIdent(col.Name));
            insertParams.Add(pName);
        }

        var fullTable = $"{QuoteIdent("public")}.{QuoteIdent(table)}";
        var returnList = string.Join(", ", visibleCols.Select(c => QuoteIdent(c.Name)));

        await using var cmd = conn.CreateCommand();
        cmd.CommandText = insertCols.Count == 0
            ? $"INSERT INTO {fullTable} DEFAULT VALUES RETURNING {returnList};"
            : $"INSERT INTO {fullTable} ({string.Join(", ", insertCols)}) VALUES ({string.Join(", ", insertParams)}) RETURNING {returnList};";
        foreach (var p in npgParams) cmd.Parameters.Add(p);

        try
        {
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            var created = new Dictionary<string, object?>(StringComparer.Ordinal);
            if (await reader.ReadAsync(ct))
            {
                for (var i = 0; i < visibleCols.Count; i++)
                    created[visibleCols[i].Name] = NormalizeDbValue(reader.IsDBNull(i) ? null : reader.GetValue(i));
            }
            _logger.LogInformation("[DispData Audit] {Actor} INSERT table={Table} cols={Cols}", ActorLabel, table, string.Join(",", insertCols));
            return Ok(ApiResponse<object>.Ok(created, "Row created successfully"));
        }
        catch (PostgresException ex)
        {
            return BadRequest(ApiResponse<object>.Fail($"Database rejected insert: {ex.MessageText}"));
        }
    }

    [HttpPut("tables/{table}/rows/{pk}")]
    public async Task<ActionResult<ApiResponse<object>>> UpdateRow(
        string table,
        string pk,
        [FromBody] Dictionary<string, JsonElement> values,
        CancellationToken ct)
    {
        if (ReadOnlyTables.Contains(table))
            return StatusCode(403, ApiResponse<object>.Fail($"Table '{table}' is read-only."));

        var conn = await OpenConnectionAsync(ct);
        var tables = await GetPublicTablesAsync(conn, ct);
        if (!tables.Contains(table))
            return NotFound(ApiResponse<object>.Fail($"Table '{table}' not found"));

        var cols = await GetColumnsAsync(conn, table, ct);
        var pks = cols.Where(c => c.IsPrimaryKey).ToList();
        if (pks.Count != 1)
            return BadRequest(ApiResponse<object>.Fail("Only tables with a single primary key column can be updated here."));
        var pkCol = pks[0];

        var colMap = cols.ToDictionary(c => c.Name, StringComparer.Ordinal);
        var visibleCols = cols.Where(c => !c.IsSensitiveHidden).ToList();

        var setClauses = new List<string>();
        var npgParams = new List<NpgsqlParameter>();
        var changedNames = new List<string>();
        var idx = 0;

        foreach (var kv in values)
        {
            if (!colMap.TryGetValue(kv.Key, out var col)) continue;
            if (col.IsPrimaryKey || col.IsSensitiveHidden || col.IsIdentity || col.IsGenerated) continue;

            var pName = $"@p{idx++}";
            try
            {
                npgParams.Add(CreateTypedParameter(pName, kv.Value, col));
            }
            catch (Exception ex)
            {
                return BadRequest(ApiResponse<object>.Fail($"Invalid value for '{col.Name}' ({col.DataType}): {ex.Message}"));
            }
            setClauses.Add($"{QuoteIdent(col.Name)} = {pName}");
            changedNames.Add(col.Name);
        }

        if (setClauses.Count == 0)
            return BadRequest(ApiResponse<object>.Fail("No editable columns provided."));

        NpgsqlParameter pkParam;
        try
        {
            pkParam = CreateTypedParameter("@pk", pk, pkCol);
        }
        catch (Exception ex)
        {
            return BadRequest(ApiResponse<object>.Fail($"Invalid primary key '{pk}': {ex.Message}"));
        }

        var fullTable = $"{QuoteIdent("public")}.{QuoteIdent(table)}";
        var returnList = string.Join(", ", visibleCols.Select(c => QuoteIdent(c.Name)));

        await using var cmd = conn.CreateCommand();
        cmd.CommandText = $"UPDATE {fullTable} SET {string.Join(", ", setClauses)} WHERE {QuoteIdent(pkCol.Name)} = @pk RETURNING {returnList};";
        foreach (var p in npgParams) cmd.Parameters.Add(p);
        cmd.Parameters.Add(pkParam);

        try
        {
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
                return NotFound(ApiResponse<object>.Fail($"Row '{pk}' not found in '{table}'."));

            var updated = new Dictionary<string, object?>(StringComparer.Ordinal);
            for (var i = 0; i < visibleCols.Count; i++)
                updated[visibleCols[i].Name] = NormalizeDbValue(reader.IsDBNull(i) ? null : reader.GetValue(i));

            _logger.LogInformation("[DispData Audit] {Actor} UPDATE table={Table} pk={Pk} cols={Cols}", ActorLabel, table, pk, string.Join(",", changedNames));
            return Ok(ApiResponse<object>.Ok(updated, "Row updated successfully"));
        }
        catch (PostgresException ex)
        {
            return BadRequest(ApiResponse<object>.Fail($"Database rejected update: {ex.MessageText}"));
        }
    }

    [HttpDelete("tables/{table}/rows/{pk}")]
    public async Task<ActionResult<ApiResponse<object>>> DeleteRow(string table, string pk, CancellationToken ct)
    {
        if (ReadOnlyTables.Contains(table))
            return StatusCode(403, ApiResponse<object>.Fail($"Table '{table}' is read-only."));

        var conn = await OpenConnectionAsync(ct);
        var tables = await GetPublicTablesAsync(conn, ct);
        if (!tables.Contains(table))
            return NotFound(ApiResponse<object>.Fail($"Table '{table}' not found"));

        var cols = await GetColumnsAsync(conn, table, ct);
        var pks = cols.Where(c => c.IsPrimaryKey).ToList();
        if (pks.Count != 1)
            return BadRequest(ApiResponse<object>.Fail("Only tables with a single primary key column can be deleted here."));
        var pkCol = pks[0];

        NpgsqlParameter pkParam;
        try
        {
            pkParam = CreateTypedParameter("@pk", pk, pkCol);
        }
        catch (Exception ex)
        {
            return BadRequest(ApiResponse<object>.Fail($"Invalid primary key '{pk}': {ex.Message}"));
        }

        await using var cmd = conn.CreateCommand();
        cmd.CommandText = $"DELETE FROM {QuoteIdent("public")}.{QuoteIdent(table)} WHERE {QuoteIdent(pkCol.Name)} = @pk;";
        cmd.Parameters.Add(pkParam);

        try
        {
            var affected = await cmd.ExecuteNonQueryAsync(ct);
            if (affected == 0)
                return NotFound(ApiResponse<object>.Fail($"Row '{pk}' not found in '{table}'."));

            _logger.LogInformation("[DispData Audit] {Actor} DELETE table={Table} pk={Pk}", ActorLabel, table, pk);
            return Ok(ApiResponse<object>.Ok(new { table, pk, deleted = affected }, "Row deleted successfully"));
        }
        catch (PostgresException ex)
        {
            return BadRequest(ApiResponse<object>.Fail($"Database rejected delete: {ex.MessageText}"));
        }
    }
}
