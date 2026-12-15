using System.Data;
using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using Katalog.Api.Data;
using Katalog.Api.Services;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);

// Batas payload aman (15 MB) karena media foto diunggah ke Cloudflare R2, bukan Base64 raksasa
const long MaxPayloadSizeBytes = 15_728_640;

builder.WebHost.ConfigureKestrel(options =>
{
    options.Limits.MaxRequestBodySize = MaxPayloadSizeBytes;
});

builder.Services.Configure<FormOptions>(options =>
{
    options.MultipartBodyLengthLimit = MaxPayloadSizeBytes;
});

// 1. Database Context (PostgreSQL + pgvector)
var rawConnStr = builder.Configuration.GetConnectionString("DefaultConnection") ?? "";
var connStringBuilder = new NpgsqlConnectionStringBuilder(rawConnStr)
{
    Timeout = 30,
    CommandTimeout = 30,
    KeepAlive = 30,
    Pooling = true,
    MinPoolSize = 1,
    MaxPoolSize = 20
};

builder.Services.AddDbContext<ApplicationDbContext>(options =>
    options.UseNpgsql(
        connStringBuilder.ConnectionString,
        o =>
        {
            o.UseVector();
            o.CommandTimeout(30);
            o.EnableRetryOnFailure(maxRetryCount: 3, maxRetryDelay: TimeSpan.FromSeconds(5), errorCodesToAdd: null);
        }
    ));

// 2. CORS Whitelist (Dev lokal + origin produksi dari konfigurasi/env var Cors__AllowedOrigins__0)
var configuredOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? Array.Empty<string>();
var allowedOrigins = configuredOrigins
    .Concat(new[]
    {
        "http://localhost:3000",
        "http://localhost:5173",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:5173"
    })
    .Select(o => o.Trim().TrimEnd('/'))
    .Where(o => !string.IsNullOrWhiteSpace(o))
    .Distinct(StringComparer.OrdinalIgnoreCase)
    .ToArray();

builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowFrontend", policy =>
    {
        policy.WithOrigins(allowedOrigins)
              .WithMethods("GET", "POST", "PUT", "DELETE", "OPTIONS")
              .WithHeaders("Content-Type", "Authorization", "X-Session-Token");
    });
});

// 3. Autentikasi Token Sesi & Otorisasi RBAC (NFR-4)
builder.Services.AddSingleton<SessionTokenStore>();
builder.Services
    .AddAuthentication(SessionAuthHandler.SchemeName)
    .AddScheme<AuthenticationSchemeOptions, SessionAuthHandler>(SessionAuthHandler.SchemeName, _ => { });

builder.Services.AddAuthorizationBuilder()
    .AddPolicy("SuperAdminOnly", policy => policy.RequireRole("SUPER_ADMIN"))
    .AddPolicy("AdminOrSuperAdmin", policy => policy.RequireRole("ADMIN", "SUPER_ADMIN"));

// 4. Controllers + IgnoreCycles
builder.Services.AddControllers()
    .AddJsonOptions(options =>
    {
        options.JsonSerializerOptions.ReferenceHandler = ReferenceHandler.IgnoreCycles;
        options.JsonSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
    });

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

// 5. HttpClient untuk layanan Embedding & RAG Chatbot
builder.Services.AddHttpClient<IEmbeddingService, OpenAiEmbeddingService>(client =>
{
    client.Timeout = TimeSpan.FromSeconds(90);
});

// 6. MemoryCache
builder.Services.AddMemoryCache();

// Helper resolusi IP klien yang aman dari spoofing header CF-Connecting-IP
static bool IsTrustedProxyIp(IPAddress? ip)
{
    if (ip == null) return false;
    if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
    if (IPAddress.IsLoopback(ip)) return true;

    var bytes = ip.GetAddressBytes();
    if (bytes.Length != 4) return false;

    return bytes[0] == 10 ||
           (bytes[0] == 172 && bytes[1] >= 16 && bytes[1] <= 31) ||
           (bytes[0] == 192 && bytes[1] == 168) ||
           (bytes[0] == 100 && bytes[1] >= 64 && bytes[1] <= 127); // CGNAT internal cloud proxy (Render)
}

static string ResolveClientIp(HttpContext httpContext)
{
    var remoteIp = httpContext.Connection.RemoteIpAddress;
    if (remoteIp?.IsIPv4MappedToIPv6 == true) remoteIp = remoteIp.MapToIPv4();

    // Hanya baca X-Forwarded-For jika koneksi langsung datang dari reverse proxy internal
    if (IsTrustedProxyIp(remoteIp))
    {
        var forwarded = httpContext.Request.Headers["X-Forwarded-For"].FirstOrDefault();
        if (!string.IsNullOrWhiteSpace(forwarded))
        {
            var hops = forwarded.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            // Ambil hop paling kanan yang bukan IP internal proxy agar tidak bisa dipalsukan klien
            for (int i = hops.Length - 1; i >= 0; i--)
            {
                if (IPAddress.TryParse(hops[i], out var hopIp) && !IsTrustedProxyIp(hopIp))
                    return hopIp.ToString();
            }
            if (hops.Length > 0) return hops[^1];
        }
    }

    return remoteIp?.ToString() ?? "unknown";
}

// 7. Rate Limiters (Chatbot, Login anti brute-force, dan Auto-Translate)
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.OnRejected = async (context, ct) =>
    {
        context.HttpContext.Response.ContentType = "application/json; charset=utf-8";
        await context.HttpContext.Response.WriteAsync(
            "{\"message\":\"Terlalu banyak permintaan. Mohon tunggu sebentar sebelum mencoba lagi.\",\"reply\":\"Permintaan Anda terlalu cepat. Mohon tunggu sebentar sebelum mengirim pesan berikutnya.\"}",
            ct);
    };

    options.AddPolicy("chat-limit", ctx =>
        RateLimitPartition.GetFixedWindowLimiter(ResolveClientIp(ctx), _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = 8,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0
        }));

    options.AddPolicy("login-limit", ctx =>
        RateLimitPartition.GetFixedWindowLimiter(ResolveClientIp(ctx), _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = 5,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0
        }));

    options.AddPolicy("translate-limit", ctx =>
        RateLimitPartition.GetFixedWindowLimiter(ResolveClientIp(ctx), _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = 20,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0
        }));
});

var app = builder.Build();

static void AddParam(IDbCommand cmd, string name, object? value)
{
    var p = cmd.CreateParameter();
    p.ParameterName = name;
    p.Value = value ?? DBNull.Value;
    cmd.Parameters.Add(p);
}

// Auto-inisialisasi skema tabel & migrasi otomatis password plaintext lama ke PBKDF2 hash (NFR-3)
using (var scope = app.Services.CreateScope())
{
    try
    {
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        db.Database.ExecuteSqlRaw("CREATE EXTENSION IF NOT EXISTS vector;");
        db.Database.ExecuteSqlRaw(@"
            CREATE TABLE IF NOT EXISTS ""Projects"" (
                ""Id"" uuid PRIMARY KEY,
                ""Name"" text NOT NULL,
                ""Location"" text NOT NULL DEFAULT '',
                ""Description"" text NOT NULL DEFAULT '',
                ""CreatedAt"" timestamp with time zone NOT NULL,
                ""Photos"" text[] NOT NULL DEFAULT ARRAY[]::text[],
                ""Videos"" text[] NOT NULL DEFAULT ARRAY[]::text[]
            );
            CREATE TABLE IF NOT EXISTS ""Properties"" (
                ""Id"" uuid PRIMARY KEY,
                ""ProjectId"" uuid NOT NULL REFERENCES ""Projects""(""Id"") ON DELETE CASCADE,
                ""UnitCode"" text NOT NULL DEFAULT '',
                ""Title"" text NOT NULL DEFAULT '',
                ""Price"" numeric NOT NULL DEFAULT 0,
                ""Status"" text NOT NULL DEFAULT 'Tersedia',
                ""Description"" text NOT NULL DEFAULT '',
                ""LandArea"" text NOT NULL DEFAULT '',
                ""BuildArea"" text NOT NULL DEFAULT '',
                ""Beds"" integer NOT NULL DEFAULT 0,
                ""Baths"" integer NOT NULL DEFAULT 0,
                ""CreatedAt"" timestamp with time zone NOT NULL,
                ""Photos"" text[] NOT NULL DEFAULT ARRAY[]::text[],
                ""Videos"" text[] NOT NULL DEFAULT ARRAY[]::text[]
            );
            CREATE TABLE IF NOT EXISTS ""DocumentChunks"" (
                ""Id"" uuid PRIMARY KEY,
                ""PropertyId"" uuid NOT NULL REFERENCES ""Properties""(""Id"") ON DELETE CASCADE,
                ""Content"" text NOT NULL DEFAULT '',
                ""Source"" text NOT NULL DEFAULT '',
                ""Embedding"" vector(1536),
                ""CreatedAt"" timestamp with time zone NOT NULL
            );
            CREATE TABLE IF NOT EXISTS ""UserAccounts"" (
                ""Id"" text PRIMARY KEY,
                ""Name"" text NOT NULL,
                ""Email"" text NOT NULL UNIQUE,
                ""Password"" text NOT NULL,
                ""Phone"" text NOT NULL DEFAULT '',
                ""Slug"" text NOT NULL DEFAULT '',
                ""Role"" text NOT NULL DEFAULT 'ADMIN',
                ""Title"" text NOT NULL DEFAULT 'Property Agent',
                ""CreatedAt"" text NOT NULL DEFAULT '',
                ""ActiveSessionToken"" text,
                ""LastActiveAt"" timestamp with time zone
            );
            CREATE TABLE IF NOT EXISTS ""KnowledgeDocuments"" (
                ""Id"" text PRIMARY KEY,
                ""Title"" text NOT NULL,
                ""Category"" text NOT NULL DEFAULT 'SOP / Umum',
                ""FileName"" text NOT NULL DEFAULT '',
                ""Content"" text NOT NULL DEFAULT '',
                ""CreatedAt"" text NOT NULL DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS ""SiteConfigs"" (
                ""Key"" text PRIMARY KEY,
                ""ConfigJson"" text NOT NULL DEFAULT '',
                ""UpdatedAt"" timestamp with time zone NOT NULL DEFAULT NOW()
            );
            CREATE TABLE IF NOT EXISTS ""TranslationCache"" (
                ""Hash"" text PRIMARY KEY,
                ""TargetLang"" text NOT NULL DEFAULT 'en-US',
                ""SourceText"" text NOT NULL DEFAULT '',
                ""TranslatedText"" text NOT NULL DEFAULT '',
                ""CreatedAt"" timestamp with time zone NOT NULL DEFAULT NOW()
            );
            
        ");

        db.Database.ExecuteSqlRaw(@"
            ALTER TABLE ""Projects"" ADD COLUMN IF NOT EXISTS ""ExactLocation"" text NOT NULL DEFAULT '';
            ALTER TABLE ""Projects"" ADD COLUMN IF NOT EXISTS ""Electricity"" integer NOT NULL DEFAULT 2200;
            ALTER TABLE ""KnowledgeDocuments"" ADD COLUMN IF NOT EXISTS ""Embedding"" vector(1536);

            CREATE TABLE IF NOT EXISTS ""ActivityLogs"" (
                ""Id"" text PRIMARY KEY,
                ""ActorName"" text NOT NULL DEFAULT '',
                ""ActorEmail"" text NOT NULL DEFAULT '',
                ""ActorRole"" text NOT NULL DEFAULT 'ADMIN',
                ""Action"" text NOT NULL DEFAULT 'UPDATE',
                ""Category"" text NOT NULL DEFAULT 'PROJECT',
                ""Target"" text NOT NULL DEFAULT '',
                ""Details"" text NOT NULL DEFAULT '',
                ""TimestampText"" text NOT NULL DEFAULT '',
                ""CreatedAt"" timestamp with time zone NOT NULL DEFAULT NOW()
            );

            CREATE TABLE IF NOT EXISTS ""AnalyticsMetrics"" (
                ""MetricType"" text NOT NULL,
                ""MetricKey"" text NOT NULL,
                ""Count"" bigint NOT NULL DEFAULT 0,
                ""UpdatedAt"" timestamp with time zone NOT NULL DEFAULT NOW(),
                PRIMARY KEY (""MetricType"", ""MetricKey"")
            );
        ");

        // Indeks HNSW untuk pencarian Cosine Distance berkecepatan tinggi di pgvector (NFR-2)
        try
        {
            db.Database.ExecuteSqlRaw(@"
                CREATE INDEX IF NOT EXISTS ""IX_DocumentChunks_Embedding_Hnsw""
                ON ""DocumentChunks"" USING hnsw (""Embedding"" vector_cosine_ops);
                CREATE INDEX IF NOT EXISTS ""IX_KnowledgeDocuments_Embedding_Hnsw""
                ON ""KnowledgeDocuments"" USING hnsw (""Embedding"" vector_cosine_ops);
            ");
        }
        catch (Exception idxEx)
        {
            Console.WriteLine($"[HNSW Index Note]: {idxEx.Message}");
        }

        var conn = db.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) conn.Open();

        // Seed akun awal hanya jika belum ada (langsung dalam bentuk hash PBKDF2)
        var initialSeedPassword = builder.Configuration["Security:InitialSeedPassword"]?.Trim();
        if (string.IsNullOrWhiteSpace(initialSeedPassword)) initialSeedPassword = "123";

        using (var seedCmd = conn.CreateCommand())
        {
            seedCmd.CommandText = @"
                INSERT INTO ""UserAccounts"" (""Id"", ""Name"", ""Email"", ""Password"", ""Phone"", ""Slug"", ""Role"", ""Title"", ""CreatedAt"")
                VALUES
                    ('usr-super-1', 'Super Admin (Owner)', 'super@jakurban.com', @superPass, '6287819112003', 'owner', 'SUPER_ADMIN', 'Principal / Super Admin', '01 Okt 2026, 09:00'),
                    ('usr-admin-1', 'Andi Pratama', 'admin@jakurban.com', @adminPass, '6281298765432', 'andi-pratama', 'ADMIN', 'Senior Property Agent', '05 Okt 2026, 09:30')
                ON CONFLICT (""Email"") DO NOTHING;";
            AddParam(seedCmd, "@superPass", PasswordSecurity.HashPassword(initialSeedPassword));
            AddParam(seedCmd, "@adminPass", PasswordSecurity.HashPassword(initialSeedPassword));
            seedCmd.ExecuteNonQuery();
        }

        // Migrasi otomatis seluruh baris password plaintext lama menjadi hash PBKDF2 (NFR-3)
        var legacyAccounts = new List<(string Id, string PlainPassword)>();
        using (var readCmd = conn.CreateCommand())
        {
            readCmd.CommandText = @"SELECT ""Id"", ""Password"" FROM ""UserAccounts"";";
            using var reader = readCmd.ExecuteReader();
            while (reader.Read())
            {
                var id = reader.GetString(0);
                var storedPass = reader.IsDBNull(1) ? "" : reader.GetString(1);
                if (!string.IsNullOrEmpty(storedPass) && !PasswordSecurity.IsHashed(storedPass))
                {
                    legacyAccounts.Add((id, storedPass));
                }
            }
        }

        foreach (var item in legacyAccounts)
        {
            using var updCmd = conn.CreateCommand();
            updCmd.CommandText = @"UPDATE ""UserAccounts"" SET ""Password"" = @hash WHERE ""Id"" = @id;";
            AddParam(updCmd, "@hash", PasswordSecurity.HashPassword(item.PlainPassword));
            AddParam(updCmd, "@id", item.Id);
            updCmd.ExecuteNonQuery();
        }

        if (legacyAccounts.Count > 0)
        {
            Console.WriteLine($"[Security Migration]: {legacyAccounts.Count} password akun berhasil dimigrasi ke PBKDF2 hash.");
        }
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[Startup DB Check]: {ex.Message}");
    }
}

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseRouting();
app.UseCors("AllowFrontend");
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/", () => Results.Ok(new
{
    status = "online",
    service = "JakUrban Catalog & RAG Chatbot API",
    endpoints = new[]
    {
        "/api/properties",
        "/api/chat",
        "/api/site-config",
        "/api/translate",
        "/api/auth/agents",
        "/api/auth/login",
        "/api/exchange-rates"
    }
}));

// GET: /api/auth/agents (Publik: hanya data kontak referral WhatsApp, TANPA email & password)
app.MapGet("/api/auth/agents", async (ApplicationDbContext db) =>
{
    try
    {
        var list = new List<object>();
        var conn = db.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) await conn.OpenAsync();

        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"SELECT ""Id"", ""Name"", ""Phone"", ""Slug"", ""Title"" FROM ""UserAccounts"" ORDER BY ""CreatedAt"" ASC;";
        using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            list.Add(new
            {
                id = reader.GetString(0),
                name = reader.GetString(1),
                phone = reader.IsDBNull(2) ? "" : reader.GetString(2),
                slug = reader.IsDBNull(3) ? "" : reader.GetString(3),
                title = reader.IsDBNull(4) ? "" : reader.GetString(4)
            });
        }
        return Results.Ok(list);
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[GET /api/auth/agents Warning]: {ex.Message}");
        return Results.Ok(Array.Empty<object>());
    }
});

// GET: /api/auth/accounts (Khusus SUPER_ADMIN — tidak pernah mengembalikan password)
app.MapGet("/api/auth/accounts", async (ApplicationDbContext db) =>
{
    try
    {
        var list = new List<object>();
        var conn = db.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) await conn.OpenAsync();

        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"SELECT ""Id"", ""Name"", ""Email"", ""Phone"", ""Slug"", ""Role"", ""Title"", ""CreatedAt"" FROM ""UserAccounts"" ORDER BY ""CreatedAt"" ASC;";
        using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            list.Add(new
            {
                id = reader.GetString(0),
                name = reader.GetString(1),
                email = reader.GetString(2),
                phone = reader.IsDBNull(3) ? "" : reader.GetString(3),
                slug = reader.IsDBNull(4) ? "" : reader.GetString(4),
                role = reader.GetString(5),
                title = reader.IsDBNull(6) ? "" : reader.GetString(6),
                createdAt = reader.IsDBNull(7) ? "" : reader.GetString(7),
                hasPassword = true
            });
        }
        return Results.Ok(list);
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[GET /api/auth/accounts Error]: {ex.Message}");
        return Results.Json(new { message = "Gagal memuat daftar akun." }, statusCode: 503);
    }
}).RequireAuthorization("SuperAdminOnly");

// POST: /api/auth/login (Verifikasi PBKDF2 Hash + Rate Limit + Last-In Wins)
app.MapPost("/api/auth/login", async (ApplicationDbContext db, SessionTokenStore sessionStore, AuthLoginDto req) =>
{
    var cleanEmail = (req.Email ?? "").Trim().ToLowerInvariant();
    var cleanPass = (req.Password ?? "").Trim();

    if (string.IsNullOrWhiteSpace(cleanEmail) || string.IsNullOrWhiteSpace(cleanPass))
    {
        return Results.Json(new { message = "Email dan kata sandi wajib diisi." }, statusCode: 400);
    }

    try
    {
        var conn = db.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) await conn.OpenAsync();

        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"
            SELECT ""Id"", ""Name"", ""Email"", ""Password"", ""Phone"", ""Slug"", ""Role"", ""Title"", ""CreatedAt""
            FROM ""UserAccounts""
            WHERE LOWER(""Email"") = @email
            LIMIT 1;";
        AddParam(cmd, "@email", cleanEmail);

        using var reader = await cmd.ExecuteReaderAsync();
        if (!await reader.ReadAsync())
        {
            return Results.Json(new { message = "Kredensial tidak valid. Pastikan email dan kata sandi sesuai." }, statusCode: 401);
        }

        var id = reader.GetString(0);
        var name = reader.GetString(1);
        var email = reader.GetString(2);
        var storedPassword = reader.GetString(3);
        var phone = reader.IsDBNull(4) ? "" : reader.GetString(4);
        var slug = reader.IsDBNull(5) ? "" : reader.GetString(5);
        var role = reader.GetString(6);
        var title = reader.IsDBNull(7) ? "" : reader.GetString(7);
        var createdAt = reader.IsDBNull(8) ? "" : reader.GetString(8);
        await reader.CloseAsync();

        if (!PasswordSecurity.VerifyPassword(storedPassword, cleanPass))
        {
            return Results.Json(new { message = "Kredensial tidak valid. Pastikan email dan kata sandi sesuai." }, statusCode: 401);
        }

        // Token kriptografis 256-bit yang aman
        var newSessionToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
        sessionStore.SetSession(new ActiveSessionInfo(id, email, name, role, newSessionToken));

        using var updateCmd = conn.CreateCommand();
        updateCmd.CommandText = @"UPDATE ""UserAccounts"" SET ""ActiveSessionToken"" = @token, ""LastActiveAt"" = @now WHERE ""Id"" = @id;";
        AddParam(updateCmd, "@token", newSessionToken);
        AddParam(updateCmd, "@now", DateTime.UtcNow);
        AddParam(updateCmd, "@id", id);
        await updateCmd.ExecuteNonQueryAsync();

        // Jangan pernah kirim kolom password di response JSON
        return Results.Ok(new
        {
            id,
            name,
            email,
            phone,
            slug,
            role,
            title,
            createdAt,
            sessionToken = newSessionToken
        });
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[POST /api/auth/login DB Error]: {ex.Message}");
        return Results.StatusCode(503);
    }
}).RequireRateLimiting("login-limit");

// POST: /api/auth/heartbeat (Verifikasi sesi Last-In Wins + kembalikan role aktual dari server)
app.MapPost("/api/auth/heartbeat", async (ApplicationDbContext db, SessionTokenStore sessionStore, AuthSessionDto req) =>
{
    if (string.IsNullOrWhiteSpace(req.Email) || string.IsNullOrWhiteSpace(req.SessionToken))
        return Results.Unauthorized();

    var cleanEmail = req.Email.Trim().ToLowerInvariant();

    if (sessionStore.TryGetTokenByEmail(cleanEmail, out var cachedToken))
    {
        if (string.Equals(cachedToken, req.SessionToken, StringComparison.Ordinal) &&
            sessionStore.TryGetByToken(req.SessionToken, out var activeInfo) &&
            activeInfo != null)
        {
            return Results.Ok(new { active = true, role = activeInfo.Role });
        }
        return Results.Unauthorized();
    }

    try
    {
        var conn = db.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) await conn.OpenAsync();

        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"
            SELECT ""Id"", ""Email"", ""Name"", ""Role"", ""ActiveSessionToken""
            FROM ""UserAccounts""
            WHERE LOWER(""Email"") = @email
            LIMIT 1;";
        AddParam(cmd, "@email", cleanEmail);

        using var reader = await cmd.ExecuteReaderAsync();
        if (!await reader.ReadAsync()) return Results.Unauthorized();

        var dbToken = reader.IsDBNull(4) ? null : reader.GetString(4);
        if (string.IsNullOrWhiteSpace(dbToken)) return Results.Unauthorized();

        var sessionInfo = new ActiveSessionInfo(
            UserId: reader.GetString(0),
            Email: reader.GetString(1),
            Name: reader.GetString(2),
            Role: reader.GetString(3),
            Token: dbToken);
        sessionStore.SetSession(sessionInfo);

        return string.Equals(dbToken, req.SessionToken, StringComparison.Ordinal)
            ? Results.Ok(new { active = true, role = sessionInfo.Role })
            : Results.Unauthorized();
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[Heartbeat DB Transient Timeout Ignored]: {ex.Message}");
        return Results.Ok(new { active = true, transientOffline = true });
    }
});

// POST: /api/auth/logout (Wajib menyertakan SessionToken valid — mencegah force-logout oleh pihak luar)
app.MapPost("/api/auth/logout", async (ApplicationDbContext db, SessionTokenStore sessionStore, AuthSessionDto req) =>
{
    if (string.IsNullOrWhiteSpace(req.Email) || string.IsNullOrWhiteSpace(req.SessionToken))
        return Results.Unauthorized();

    var cleanEmail = req.Email.Trim().ToLowerInvariant();
    var token = req.SessionToken.Trim();

    sessionStore.RemoveIfTokenMatches(cleanEmail, token);

    try
    {
        var conn = db.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) await conn.OpenAsync();

        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"
            UPDATE ""UserAccounts""
            SET ""ActiveSessionToken"" = NULL, ""LastActiveAt"" = NULL
            WHERE LOWER(""Email"") = @email AND ""ActiveSessionToken"" = @token;";
        AddParam(cmd, "@email", cleanEmail);
        AddParam(cmd, "@token", token);
        await cmd.ExecuteNonQueryAsync();
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[Logout DB Warning]: {ex.Message}");
    }

    return Results.Ok(new { loggedOut = true });
});

// POST: /api/auth/accounts (Khusus SUPER_ADMIN — hash password baru & cabut sesi lama jika kredensial berubah)
app.MapPost("/api/auth/accounts", async (ApplicationDbContext db, SessionTokenStore sessionStore, UserAccountDto acc) =>
{
    var cleanName = (acc.Name ?? "").Trim();
    var cleanEmail = (acc.Email ?? "").Trim().ToLowerInvariant();
    var cleanPass = (acc.Password ?? "").Trim();
    var cleanRole = (acc.Role ?? "ADMIN").Trim().ToUpperInvariant();

    if (string.IsNullOrWhiteSpace(cleanName) || string.IsNullOrWhiteSpace(cleanEmail))
        return Results.BadRequest(new { message = "Nama dan email akun wajib diisi." });

    if (cleanRole != "ADMIN" && cleanRole != "SUPER_ADMIN")
        return Results.BadRequest(new { message = "Role harus ADMIN atau SUPER_ADMIN." });

    var targetId = string.IsNullOrWhiteSpace(acc.Id)
        ? $"usr-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}"
        : acc.Id.Trim();

    try
    {
        var conn = db.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) await conn.OpenAsync();

        string? existingEmail = null;
        string? existingPasswordHash = null;

        using (var checkCmd = conn.CreateCommand())
        {
            checkCmd.CommandText = @"SELECT ""Email"", ""Password"" FROM ""UserAccounts"" WHERE ""Id"" = @id LIMIT 1;";
            AddParam(checkCmd, "@id", targetId);
            using var reader = await checkCmd.ExecuteReaderAsync();
            if (await reader.ReadAsync())
            {
                existingEmail = reader.GetString(0);
                existingPasswordHash = reader.GetString(1);
            }
        }

        bool isNewAccount = existingPasswordHash == null;
        if (isNewAccount && string.IsNullOrWhiteSpace(cleanPass))
            return Results.BadRequest(new { message = "Kata sandi wajib diisi untuk akun baru." });

        bool passwordChanged = !string.IsNullOrWhiteSpace(cleanPass);
        var finalPasswordHash = passwordChanged
            ? PasswordSecurity.HashPassword(cleanPass)
            : existingPasswordHash!;

        bool emailChanged = !isNewAccount &&
                            !string.Equals(existingEmail, cleanEmail, StringComparison.OrdinalIgnoreCase);

        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"
            INSERT INTO ""UserAccounts"" (""Id"", ""Name"", ""Email"", ""Password"", ""Phone"", ""Slug"", ""Role"", ""Title"", ""CreatedAt"")
            VALUES (@id, @name, @email, @pass, @phone, @slug, @role, @title, @createdAt)
            ON CONFLICT (""Id"") DO UPDATE SET
                ""Name"" = EXCLUDED.""Name"",
                ""Email"" = EXCLUDED.""Email"",
                ""Password"" = EXCLUDED.""Password"",
                ""Phone"" = EXCLUDED.""Phone"",
                ""Slug"" = EXCLUDED.""Slug"",
                ""Role"" = EXCLUDED.""Role"",
                ""Title"" = EXCLUDED.""Title"",
                ""ActiveSessionToken"" = CASE
                    WHEN @invalidateSession THEN NULL
                    ELSE ""UserAccounts"".""ActiveSessionToken""
                END;";

        bool shouldInvalidate = !isNewAccount && (passwordChanged || emailChanged);
        AddParam(cmd, "@id", targetId);
        AddParam(cmd, "@name", cleanName);
        AddParam(cmd, "@email", cleanEmail);
        AddParam(cmd, "@pass", finalPasswordHash);
        AddParam(cmd, "@phone", (acc.Phone ?? "").Trim());
        AddParam(cmd, "@slug", (acc.Slug ?? "").Trim());
        AddParam(cmd, "@role", cleanRole);
        AddParam(cmd, "@title", string.IsNullOrWhiteSpace(acc.Title) ? "Property Agent" : acc.Title.Trim());
        AddParam(cmd, "@createdAt", acc.CreatedAt ?? "");
        AddParam(cmd, "@invalidateSession", shouldInvalidate);
        await cmd.ExecuteNonQueryAsync();

        if (shouldInvalidate)
        {
            if (!string.IsNullOrWhiteSpace(existingEmail)) sessionStore.RemoveByEmail(existingEmail);
            sessionStore.RemoveByEmail(cleanEmail);
        }

        return Results.Ok(new
        {
            id = targetId,
            name = cleanName,
            email = cleanEmail,
            phone = (acc.Phone ?? "").Trim(),
            slug = (acc.Slug ?? "").Trim(),
            role = cleanRole,
            title = string.IsNullOrWhiteSpace(acc.Title) ? "Property Agent" : acc.Title.Trim(),
            createdAt = acc.CreatedAt ?? "",
            hasPassword = true
        });
    }
    catch (PostgresException pgEx) when (pgEx.SqlState == "23505")
    {
        return Results.Conflict(new { message = "Email tersebut sudah terdaftar pada akun lain." });
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[POST /api/auth/accounts Error]: {ex.Message}");
        return Results.Json(new { message = "Gagal menyimpan data akun ke database." }, statusCode: 503);
    }
}).RequireAuthorization("SuperAdminOnly");

// DELETE: /api/auth/accounts/{id} (Khusus SUPER_ADMIN — langsung mencabut sesi di RAM & DB)
app.MapDelete("/api/auth/accounts/{id}", async (ClaimsPrincipal caller, ApplicationDbContext db, SessionTokenStore sessionStore, string id) =>
{
    var callerId = caller.FindFirstValue(ClaimTypes.NameIdentifier);
    if (string.Equals(callerId, id, StringComparison.OrdinalIgnoreCase))
        return Results.BadRequest(new { message = "Anda tidak dapat menghapus akun Anda sendiri yang sedang aktif." });

    try
    {
        var conn = db.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) await conn.OpenAsync();

        string? targetEmail = null;
        using (var selCmd = conn.CreateCommand())
        {
            selCmd.CommandText = @"SELECT ""Email"" FROM ""UserAccounts"" WHERE ""Id"" = @id LIMIT 1;";
            AddParam(selCmd, "@id", id);
            targetEmail = (await selCmd.ExecuteScalarAsync())?.ToString();
        }

        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"DELETE FROM ""UserAccounts"" WHERE ""Id"" = @id;";
        AddParam(cmd, "@id", id);
        await cmd.ExecuteNonQueryAsync();

        if (!string.IsNullOrWhiteSpace(targetEmail))
            sessionStore.RemoveByEmail(targetEmail);

        return Results.NoContent();
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[DELETE /api/auth/accounts Error]: {ex.Message}");
        return Results.Json(new { message = "Gagal menghapus akun dari database." }, statusCode: 503);
    }
}).RequireAuthorization("SuperAdminOnly");

const string SiteConfigCacheKey = "jakurban_site_config_homepage";

// GET: /api/site-config (Publik)
app.MapGet("/api/site-config", async (ApplicationDbContext db, IMemoryCache cache, HttpResponse response) =>
{
    response.Headers.CacheControl = "no-store, no-cache, must-revalidate";

    if (cache.TryGetValue(SiteConfigCacheKey, out string? cachedJson) &&
        !string.IsNullOrWhiteSpace(cachedJson) &&
        cachedJson != "null")
    {
        return Results.Content(cachedJson, "application/json; charset=utf-8");
    }

    try
    {
        var conn = db.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) await conn.OpenAsync();

        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"SELECT ""ConfigJson"" FROM ""SiteConfigs"" WHERE ""Key"" = 'homepage' LIMIT 1;";
        var rawJson = (await cmd.ExecuteScalarAsync())?.ToString();

        if (!string.IsNullOrWhiteSpace(rawJson) && rawJson != "null")
        {
            cache.Set(SiteConfigCacheKey, rawJson, TimeSpan.FromMinutes(30));
            return Results.Content(rawJson, "application/json; charset=utf-8");
        }

        return Results.Content("null", "application/json; charset=utf-8");
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[GET /api/site-config Warning]: {ex.Message}");
        return Results.Content("null", "application/json; charset=utf-8");
    }
});

// PUT: /api/site-config (Khusus SUPER_ADMIN)
app.MapPut("/api/site-config", async (ApplicationDbContext db, IMemoryCache cache, HttpRequest request) =>
{
    string jsonStr;
    try
    {
        using var doc = await JsonDocument.ParseAsync(request.Body);
        if (doc.RootElement.ValueKind != JsonValueKind.Object)
        {
            return Results.BadRequest(new { message = "Payload konfigurasi homepage harus berupa objek JSON." });
        }
        jsonStr = doc.RootElement.GetRawText();
    }
    catch
    {
        return Results.BadRequest(new { message = "Format JSON konfigurasi homepage tidak valid." });
    }

    try
    {
        var conn = db.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) await conn.OpenAsync();

        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"
            INSERT INTO ""SiteConfigs"" (""Key"", ""ConfigJson"", ""UpdatedAt"")
            VALUES ('homepage', @json, @now)
            ON CONFLICT (""Key"") DO UPDATE SET
                ""ConfigJson"" = EXCLUDED.""ConfigJson"",
                ""UpdatedAt"" = EXCLUDED.""UpdatedAt"";";
        AddParam(cmd, "@json", jsonStr);
        AddParam(cmd, "@now", DateTime.UtcNow);
        await cmd.ExecuteNonQueryAsync();

        cache.Set(SiteConfigCacheKey, jsonStr, TimeSpan.FromMinutes(30));
        return Results.Content(jsonStr, "application/json; charset=utf-8");
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[PUT /api/site-config Error]: {ex.Message}");
        return Results.Json(new { message = "Gagal menyimpan konfigurasi homepage." }, statusCode: 503);
    }
}).RequireAuthorization("SuperAdminOnly");

static string ComputeTranslationHash(string targetLang, string text)
{
    var bytes = SHA256.HashData(Encoding.UTF8.GetBytes($"{targetLang}::{text}"));
    return Convert.ToHexString(bytes);
}

// POST: /api/translate (Dilindungi Rate Limiter anti-spam kuota LLM)
app.MapPost("/api/translate", async (
    ApplicationDbContext db,
    IMemoryCache cache,
    IEmbeddingService llmService,
    TranslateBatchDto req) =>
{
    var targetLang = string.IsNullOrWhiteSpace(req.TargetLang) ? "en-US" : req.TargetLang.Trim();
    var uniqueTexts = (req.Texts ?? Array.Empty<string>())
        .Select(t => (t ?? "").Trim())
        .Where(t => !string.IsNullOrWhiteSpace(t) && t.Length <= 2000)
        .Distinct(StringComparer.Ordinal)
        .Take(40)
        .ToList();

    var result = new Dictionary<string, string>(StringComparer.Ordinal);
    if (uniqueTexts.Count == 0)
        return Results.Ok(new { translations = result });

    var missingAfterRam = new List<(string Text, string Hash)>();

    foreach (var txt in uniqueTexts)
    {
        var hash = ComputeTranslationHash(targetLang, txt);
        if (cache.TryGetValue($"tr::{hash}", out string? cachedVal) && !string.IsNullOrWhiteSpace(cachedVal))
        {
            result[txt] = cachedVal!;
        }
        else
        {
            missingAfterRam.Add((txt, hash));
        }
    }

    if (missingAfterRam.Count == 0)
        return Results.Ok(new { translations = result });

    var missingAfterDb = new List<(string Text, string Hash)>();
    try
    {
        var conn = (NpgsqlConnection)db.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) await conn.OpenAsync();

        var hashes = missingAfterRam.Select(x => x.Hash).ToArray();
        var dbHits = new Dictionary<string, string>(StringComparer.Ordinal);

        await using (var selCmd = new NpgsqlCommand(
            @"SELECT ""Hash"", ""TranslatedText"" FROM ""TranslationCache"" WHERE ""Hash"" = ANY(@hashes);", conn))
        {
            selCmd.Parameters.AddWithValue("@hashes", hashes);
            await using var reader = await selCmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                var h = reader.GetString(0);
                var trVal = reader.IsDBNull(1) ? "" : reader.GetString(1);
                if (!string.IsNullOrWhiteSpace(trVal)) dbHits[h] = trVal;
            }
        }

        foreach (var item in missingAfterRam)
        {
            if (dbHits.TryGetValue(item.Hash, out var dbVal))
            {
                result[item.Text] = dbVal;
                cache.Set($"tr::{item.Hash}", dbVal, TimeSpan.FromHours(12));
            }
            else
            {
                missingAfterDb.Add(item);
            }
        }
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[POST /api/translate DB Read Warning]: {ex.Message}");
        missingAfterDb.AddRange(missingAfterRam.Where(x => !result.ContainsKey(x.Text)));
    }

    if (missingAfterDb.Count == 0)
        return Results.Ok(new { translations = result });

    var batches = new List<List<(string Text, string Hash)>>();
    var currentBatch = new List<(string Text, string Hash)>();
    int currentChars = 0;

    foreach (var item in missingAfterDb)
    {
        if (currentBatch.Count >= 6 || (currentBatch.Count > 0 && currentChars + item.Text.Length > 1400))
        {
            batches.Add(currentBatch);
            currentBatch = new List<(string Text, string Hash)>();
            currentChars = 0;
        }
        currentBatch.Add(item);
        currentChars += item.Text.Length;
    }
    if (currentBatch.Count > 0) batches.Add(currentBatch);

    var isMalayTarget = targetLang.StartsWith("ms", StringComparison.OrdinalIgnoreCase);

    var translateSystemPrompt = isMalayTarget
        ? "You are a professional real estate copywriter translating Indonesian website content into natural Malaysian Malay (Bahasa Melayu Malaysia / ms-MY). " +
          "RULES: " +
          "1. Preserve ALL Markdown syntax (**bold**, *italic*, # headings, bullet lists, [label](url)), emojis, numbers, units (m², VA), and \\n line breaks. " +
          "2. NEVER translate brand names (JakHome, JakUrban), cluster/project names, unit type names, or local street/subdistrict names. " +
          "3. Use natural Malaysian property terms: KPR -> Pembiayaan Perumahan (KPR), Kamar Tidur -> Bilik Tidur, Kamar Mandi -> Bilik Air, Uang Muka -> Wang Pendahuluan (DP), Bebas Banjir -> Bebas Banjir, Serah Terima Kunci -> Penyerahan Kunci, Luas Tanah -> Keluasan Tanah, Luas Bangunan -> Keluasan Binaan, SHM -> SHM (Pegangan Bebas). " +
          "4. Output ONLY a valid JSON object mapping each string index (\"0\", \"1\", ...) to its translated string. No markdown code fences, no explanations."
        : "You are a professional real estate copywriter translating Indonesian website content into natural American English (en-US). " +
          "RULES: " +
          "1. Preserve ALL Markdown syntax (**bold**, *italic*, # headings, bullet lists, [label](url)), emojis, numbers, units (m², VA), and \\n line breaks. " +
          "2. NEVER translate brand names (JakHome, JakUrban), cluster/project names, unit type names, or local street/subdistrict names. Translate only Jakarta regions: Jakarta Selatan -> South Jakarta, Jakarta Pusat -> Central Jakarta, Jakarta Barat -> West Jakarta, Jakarta Timur -> East Jakarta, Jakarta Utara -> North Jakarta. " +
          "3. Translate Indonesian property terms naturally: SHM -> SHM (Freehold Title), PBG -> PBG (Building Permit), KPR -> Mortgage (KPR), Bebas Banjir -> Flood-Free, Serah Terima Kunci -> Key Handover, Luas Tanah -> Land Area, Luas Bangunan -> Building Area. " +
          "4. If an input is already in natural English, keep it as-is. " +
          "5. Output ONLY a valid JSON object mapping each string index (\"0\", \"1\", ...) to its translated string. No markdown code fences, no explanations.";

    foreach (var batch in batches)
    {
        var inputMap = new Dictionary<string, string>();
        for (int i = 0; i < batch.Count; i++)
            inputMap[i.ToString()] = batch[i].Text;

        var rawReply = await llmService.GenerateChatCompletionAsync(
            translateSystemPrompt,
            JsonSerializer.Serialize(inputMap));

        if (string.IsNullOrWhiteSpace(rawReply)) continue;

        try
        {
            var cleaned = rawReply.Trim();
            var startIdx = cleaned.IndexOf('{');
            var endIdx = cleaned.LastIndexOf('}');
            if (startIdx >= 0 && endIdx > startIdx)
                cleaned = cleaned.Substring(startIdx, endIdx - startIdx + 1);

            using var parsedDoc = JsonDocument.Parse(cleaned);
            if (parsedDoc.RootElement.ValueKind != JsonValueKind.Object) continue;

            var conn = db.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open) await conn.OpenAsync();

            for (int i = 0; i < batch.Count; i++)
            {
                if (!parsedDoc.RootElement.TryGetProperty(i.ToString(), out var valElem)) continue;
                var translated = valElem.GetString()?.Trim();
                if (string.IsNullOrWhiteSpace(translated)) continue;

                var item = batch[i];
                result[item.Text] = translated;
                cache.Set($"tr::{item.Hash}", translated, TimeSpan.FromHours(12));

                try
                {
                    using var insCmd = conn.CreateCommand();
                    insCmd.CommandText = @"
                        INSERT INTO ""TranslationCache"" (""Hash"", ""TargetLang"", ""SourceText"", ""TranslatedText"", ""CreatedAt"")
                        VALUES (@hash, @lang, @src, @tr, @now)
                        ON CONFLICT (""Hash"") DO UPDATE SET
                            ""TranslatedText"" = EXCLUDED.""TranslatedText"",
                            ""CreatedAt"" = EXCLUDED.""CreatedAt"";";
                    AddParam(insCmd, "@hash", item.Hash);
                    AddParam(insCmd, "@lang", targetLang);
                    AddParam(insCmd, "@src", item.Text);
                    AddParam(insCmd, "@tr", translated);
                    AddParam(insCmd, "@now", DateTime.UtcNow);
                    await insCmd.ExecuteNonQueryAsync();
                }
                catch (Exception dbEx)
                {
                    Console.WriteLine($"[POST /api/translate DB Write Warning]: {dbEx.Message}");
                }
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"[POST /api/translate Parse Warning]: {ex.Message}");
        }
    }

    return Results.Ok(new { translations = result });
}).RequireRateLimiting("translate-limit");

// GET: /api/maps/resolve?url=https://maps.app.goo.gl/... (Khusus Admin — expand short link Google Maps)
app.MapGet("/api/maps/resolve", async (string url) =>
{
    if (!Uri.TryCreate(url?.Trim(), UriKind.Absolute, out var uri) ||
        (uri.Scheme != "https" && uri.Scheme != "http") ||
        (!uri.Host.Equals("maps.app.goo.gl", StringComparison.OrdinalIgnoreCase) &&
         !uri.Host.Equals("goo.gl", StringComparison.OrdinalIgnoreCase)))
    {
        return Results.BadRequest(new { message = "Hanya mendukung link pendek resmi Google Maps." });
    }

    try
    {
        using var handler = new HttpClientHandler { AllowAutoRedirect = false };
        using var client = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(5) };
        using var req = new HttpRequestMessage(HttpMethod.Get, uri);
        req.Headers.UserAgent.ParseAdd("Mozilla/5.0");

        using var res = await client.SendAsync(req);
        var expanded = res.Headers.Location?.ToString();
        if (string.IsNullOrWhiteSpace(expanded))
            return Results.Ok(new { resolvedUrl = url });

        return Results.Ok(new { resolvedUrl = expanded });
    }
    catch
    {
        return Results.Ok(new { resolvedUrl = url });
    }
}).RequireAuthorization("AdminOrSuperAdmin");

app.MapGet("/api/exchange-rates", async (IMemoryCache cache, CancellationToken ct) =>
{
    var snapshot = await LiveExchangeRateHelper.GetRatesAsync(cache, ct);
    return Results.Ok(snapshot);
});

app.MapControllers();

app.Run();

public record AuthLoginDto(string Email = "", string Password = "");
public record AuthSessionDto(string Email = "", string? SessionToken = null);
public record UserAccountDto(
    string Id = "",
    string Name = "",
    string Email = "",
    string Password = "",
    string? Phone = "",
    string? Slug = "",
    string Role = "ADMIN",
    string? Title = "Property Agent",
    string? CreatedAt = ""
);
public record TranslateBatchDto(string[] Texts, string? TargetLang = "en-US");