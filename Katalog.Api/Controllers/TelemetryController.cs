using System.Data;
using System.Globalization;
using System.Security.Claims;
using Katalog.Api.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Katalog.Api.Controllers;

public sealed class CreateActivityLogDto
{
    public string Action { get; set; } = "UPDATE";
    public string Category { get; set; } = "PROJECT";
    public string Target { get; set; } = string.Empty;
    public string Details { get; set; } = string.Empty;
}

public sealed class TrackMetricDto
{
    public string Type { get; set; } = string.Empty; // CATALOG_VIEW | CHAT_QUESTION | PROJECT_CLICK | UNIT_CLICK
    public string? Key { get; set; }
}

[ApiController]
[Route("api/[controller]")]
public class TelemetryController : ControllerBase
{
    private readonly ApplicationDbContext _context;
    private readonly ILogger<TelemetryController> _logger;

    private static readonly HashSet<string> AllowedMetricTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "CATALOG_VIEW", "CHAT_QUESTION", "PROJECT_CLICK", "UNIT_CLICK"
    };

    public TelemetryController(ApplicationDbContext context, ILogger<TelemetryController> logger)
    {
        _context = context;
        _logger = logger;
    }

    private static void AddParam(IDbCommand cmd, string name, object? value)
    {
        var p = cmd.CreateParameter();
        p.ParameterName = name;
        p.Value = value ?? DBNull.Value;
        cmd.Parameters.Add(p);
    }

    private static string FormatWibTimestamp(DateTime utcNow) =>
        utcNow.AddHours(7).ToString("dd MMM yyyy, HH:mm", new CultureInfo("id-ID"));

    // GET: api/telemetry/logs (RBAC: Admin biasa hanya lihat PROJECT & UNIT; Super Admin lihat semua)
    [HttpGet("logs")]
    [Authorize(Policy = "AdminOrSuperAdmin")]
    public async Task<IActionResult> GetLogs()
    {
        var isSuperAdmin = User.IsInRole("SUPER_ADMIN");
        var list = new List<object>();

        try
        {
            var conn = _context.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open) await conn.OpenAsync();

            using var cmd = conn.CreateCommand();
            cmd.CommandText = isSuperAdmin
                ? @"SELECT ""Id"", ""ActorName"", ""ActorEmail"", ""ActorRole"", ""Action"", ""Category"", ""Target"", ""Details"", ""TimestampText""
                    FROM ""ActivityLogs""
                    ORDER BY ""CreatedAt"" DESC
                    LIMIT 250;"
                : @"SELECT ""Id"", ""ActorName"", ""ActorEmail"", ""ActorRole"", ""Action"", ""Category"", ""Target"", ""Details"", ""TimestampText""
                    FROM ""ActivityLogs""
                    WHERE ""Category"" IN ('PROJECT', 'UNIT')
                    ORDER BY ""CreatedAt"" DESC
                    LIMIT 250;";

            using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                list.Add(new
                {
                    id = reader.GetString(0),
                    actorName = reader.GetString(1),
                    actorEmail = reader.GetString(2),
                    actorRole = reader.GetString(3),
                    action = reader.GetString(4),
                    category = reader.GetString(5),
                    target = reader.GetString(6),
                    details = reader.GetString(7),
                    timestamp = reader.GetString(8)
                });
            }

            return Ok(list);
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Gagal membaca ActivityLogs: {Msg}", ex.Message);
            return Ok(list);
        }
    }

    // POST: api/telemetry/logs (Identitas actor diambil langsung dari token sesi server)
    [HttpPost("logs")]
    [Authorize(Policy = "AdminOrSuperAdmin")]
    public async Task<IActionResult> CreateLog([FromBody] CreateActivityLogDto dto)
    {
        var actorName = User.FindFirstValue(ClaimTypes.Name) ?? "Admin";
        var actorEmail = User.FindFirstValue(ClaimTypes.Email) ?? "";
        var actorRole = User.FindFirstValue(ClaimTypes.Role) ?? "ADMIN";

        var nowUtc = DateTime.UtcNow;
        var entry = new
        {
            id = $"log-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}-{Random.Shared.Next(100, 999)}",
            actorName,
            actorEmail,
            actorRole,
            action = string.IsNullOrWhiteSpace(dto.Action) ? "UPDATE" : dto.Action.Trim().ToUpperInvariant(),
            category = string.IsNullOrWhiteSpace(dto.Category) ? "PROJECT" : dto.Category.Trim().ToUpperInvariant(),
            target = (dto.Target ?? "").Trim(),
            details = (dto.Details ?? "").Trim(),
            timestamp = FormatWibTimestamp(nowUtc)
        };

        try
        {
            var conn = _context.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open) await conn.OpenAsync();

            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                INSERT INTO ""ActivityLogs""
                    (""Id"", ""ActorName"", ""ActorEmail"", ""ActorRole"", ""Action"", ""Category"", ""Target"", ""Details"", ""TimestampText"", ""CreatedAt"")
                VALUES
                    (@id, @name, @email, @role, @action, @cat, @target, @details, @ts, @now);";
            AddParam(cmd, "@id", entry.id);
            AddParam(cmd, "@name", entry.actorName);
            AddParam(cmd, "@email", entry.actorEmail);
            AddParam(cmd, "@role", entry.actorRole);
            AddParam(cmd, "@action", entry.action);
            AddParam(cmd, "@cat", entry.category);
            AddParam(cmd, "@target", entry.target);
            AddParam(cmd, "@details", entry.details);
            AddParam(cmd, "@ts", entry.timestamp);
            AddParam(cmd, "@now", nowUtc);
            await cmd.ExecuteNonQueryAsync();
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Gagal menyimpan ActivityLog: {Msg}", ex.Message);
        }

        return Ok(entry);
    }

    // GET: api/telemetry/analytics (Khusus Admin / Super Admin)
    [HttpGet("analytics")]
    [Authorize(Policy = "AdminOrSuperAdmin")]
    public async Task<IActionResult> GetAnalytics()
    {
        long catalogViews = 0;
        long chatQuestionsCount = 0;
        var projectClicks = new Dictionary<string, long>(StringComparer.Ordinal);
        var unitClicks = new Dictionary<string, long>(StringComparer.Ordinal);

        try
        {
            var conn = _context.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open) await conn.OpenAsync();

            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"SELECT ""MetricType"", ""MetricKey"", ""Count"" FROM ""AnalyticsMetrics"";";
            using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                var type = reader.GetString(0);
                var key = reader.GetString(1);
                var count = reader.GetInt64(2);

                switch (type)
                {
                    case "CATALOG_VIEW":
                        catalogViews += count;
                        break;
                    case "CHAT_QUESTION":
                        chatQuestionsCount += count;
                        break;
                    case "PROJECT_CLICK":
                        projectClicks[key] = count;
                        break;
                    case "UNIT_CLICK":
                        unitClicks[key] = count;
                        break;
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Gagal membaca AnalyticsMetrics: {Msg}", ex.Message);
        }

        return Ok(new
        {
            catalogViews,
            chatQuestionsCount,
            projectClicks,
            unitClicks
        });
    }

    // POST: api/telemetry/track (Publik: mencatat kunjungan & klik pengunjung non-Admin secara atomik)
    [HttpPost("track")]
    public async Task<IActionResult> TrackMetric([FromBody] TrackMetricDto dto)
    {
        // Abaikan jika pengirim adalah Admin/Super Admin yang sedang login
        if (User.Identity?.IsAuthenticated == true)
            return Ok(new { ignored = true });

        var metricType = (dto.Type ?? "").Trim().ToUpperInvariant();
        if (!AllowedMetricTypes.Contains(metricType))
            return BadRequest(new { message = "Tipe metrik tidak valid." });

        var metricKey = metricType is "CATALOG_VIEW" or "CHAT_QUESTION"
            ? "GLOBAL"
            : (dto.Key ?? "").Trim();

        if (string.IsNullOrWhiteSpace(metricKey))
            return BadRequest(new { message = "Key metrik wajib diisi." });

        if (metricKey.Length > 150)
            metricKey = metricKey[..150];

        try
        {
            var conn = _context.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open) await conn.OpenAsync();

            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                INSERT INTO ""AnalyticsMetrics"" (""MetricType"", ""MetricKey"", ""Count"", ""UpdatedAt"")
                VALUES (@type, @key, 1, @now)
                ON CONFLICT (""MetricType"", ""MetricKey"") DO UPDATE SET
                    ""Count"" = ""AnalyticsMetrics"".""Count"" + 1,
                    ""UpdatedAt"" = EXCLUDED.""UpdatedAt"";";
            AddParam(cmd, "@type", metricType);
            AddParam(cmd, "@key", metricKey);
            AddParam(cmd, "@now", DateTime.UtcNow);
            await cmd.ExecuteNonQueryAsync();
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Gagal mencatat metrik {Type}: {Msg}", metricType, ex.Message);
        }

        return Ok(new { tracked = true });
    }
}