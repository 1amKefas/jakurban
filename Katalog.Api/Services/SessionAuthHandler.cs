using System.Data;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using Katalog.Api.Data;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Katalog.Api.Services;

public sealed record ActiveSessionInfo(
    string UserId,
    string Email,
    string Name,
    string Role,
    string Token);

public static class PasswordSecurity
{
    private const string HashPrefix = "pbkdf2:";
    private static readonly PasswordHasher<string> Hasher = new();

    public static bool IsHashed(string? storedPassword) =>
        !string.IsNullOrEmpty(storedPassword) &&
        storedPassword.StartsWith(HashPrefix, StringComparison.Ordinal);

    public static string HashPassword(string plainPassword)
    {
        var hashed = Hasher.HashPassword("jakurban-auth", plainPassword);
        return $"{HashPrefix}{hashed}";
    }

    public static bool VerifyPassword(string storedPassword, string providedPassword)
    {
        if (string.IsNullOrEmpty(storedPassword) || string.IsNullOrEmpty(providedPassword))
            return false;

        if (IsHashed(storedPassword))
        {
            var rawHash = storedPassword[HashPrefix.Length..];
            var result = Hasher.VerifyHashedPassword("jakurban-auth", rawHash, providedPassword);
            return result != PasswordVerificationResult.Failed;
        }

        // Fallback perbandingan constant-time jika masih ada data legacy sebelum migrasi
        var storedBytes = Encoding.UTF8.GetBytes(storedPassword);
        var providedBytes = Encoding.UTF8.GetBytes(providedPassword);
        return storedBytes.Length == providedBytes.Length &&
               CryptographicOperations.FixedTimeEquals(storedBytes, providedBytes);
    }
}

public sealed class SessionTokenStore
{
    private readonly object _sync = new();
    private readonly Dictionary<string, ActiveSessionInfo> _byToken = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string> _emailToToken = new(StringComparer.OrdinalIgnoreCase);

    public void SetSession(ActiveSessionInfo session)
    {
        var cleanEmail = session.Email.Trim().ToLowerInvariant();
        lock (_sync)
        {
            if (_emailToToken.TryGetValue(cleanEmail, out var oldToken) &&
                !string.Equals(oldToken, session.Token, StringComparison.Ordinal))
            {
                _byToken.Remove(oldToken);
            }

            _emailToToken[cleanEmail] = session.Token;
            _byToken[session.Token] = session;
        }
    }

    public bool TryGetByToken(string token, out ActiveSessionInfo? session)
    {
        lock (_sync)
        {
            return _byToken.TryGetValue(token, out session);
        }
    }

    public bool TryGetTokenByEmail(string email, out string? token)
    {
        var cleanEmail = email.Trim().ToLowerInvariant();
        lock (_sync)
        {
            return _emailToToken.TryGetValue(cleanEmail, out token);
        }
    }

    public bool RemoveIfTokenMatches(string email, string token)
    {
        var cleanEmail = email.Trim().ToLowerInvariant();
        lock (_sync)
        {
            if (_emailToToken.TryGetValue(cleanEmail, out var existingToken) &&
                string.Equals(existingToken, token, StringComparison.Ordinal))
            {
                _emailToToken.Remove(cleanEmail);
                _byToken.Remove(existingToken);
                return true;
            }
            return false;
        }
    }

    public void RemoveByEmail(string email)
    {
        if (string.IsNullOrWhiteSpace(email)) return;
        var cleanEmail = email.Trim().ToLowerInvariant();
        lock (_sync)
        {
            if (_emailToToken.TryGetValue(cleanEmail, out var existingToken))
            {
                _emailToToken.Remove(cleanEmail);
                _byToken.Remove(existingToken);
            }
        }
    }
}

public sealed class SessionAuthHandler : AuthenticationHandler<AuthenticationSchemeOptions>
{
    public const string SchemeName = "SessionToken";

    private readonly SessionTokenStore _sessionStore;
    private readonly ApplicationDbContext _db;

    public SessionAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        SessionTokenStore sessionStore,
        ApplicationDbContext db)
        : base(options, logger, encoder)
    {
        _sessionStore = sessionStore;
        _db = db;
    }

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        string? token = null;

        var authHeader = Request.Headers.Authorization.FirstOrDefault();
        if (!string.IsNullOrWhiteSpace(authHeader) &&
            authHeader.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
        {
            token = authHeader["Bearer ".Length..].Trim();
        }
        else
        {
            token = Request.Headers["X-Session-Token"].FirstOrDefault()?.Trim();
        }

        if (string.IsNullOrWhiteSpace(token))
            return AuthenticateResult.NoResult();

        if (!_sessionStore.TryGetByToken(token, out var session) || session == null)
        {
            session = await LoadSessionFromDbAsync(token);
            if (session != null)
            {
                _sessionStore.SetSession(session);
            }
        }

        if (session == null)
            return AuthenticateResult.Fail("Token sesi tidak valid atau telah berakhir.");

        var claims = new[]
        {
            new Claim(ClaimTypes.NameIdentifier, session.UserId),
            new Claim(ClaimTypes.Email, session.Email),
            new Claim(ClaimTypes.Name, session.Name),
            new Claim(ClaimTypes.Role, session.Role),
            new Claim("session_token", session.Token)
        };

        var identity = new ClaimsIdentity(claims, SchemeName);
        var principal = new ClaimsPrincipal(identity);
        var ticket = new AuthenticationTicket(principal, SchemeName);

        return AuthenticateResult.Success(ticket);
    }

    private async Task<ActiveSessionInfo?> LoadSessionFromDbAsync(string token)
    {
        try
        {
            var conn = _db.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open) await conn.OpenAsync();

            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                SELECT ""Id"", ""Email"", ""Name"", ""Role""
                FROM ""UserAccounts""
                WHERE ""ActiveSessionToken"" = @token
                LIMIT 1;";
            var p = cmd.CreateParameter();
            p.ParameterName = "@token";
            p.Value = token;
            cmd.Parameters.Add(p);

            using var reader = await cmd.ExecuteReaderAsync();
            if (!await reader.ReadAsync()) return null;

            return new ActiveSessionInfo(
                UserId: reader.GetString(0),
                Email: reader.GetString(1),
                Name: reader.GetString(2),
                Role: reader.GetString(3),
                Token: token);
        }
        catch
        {
            return null;
        }
    }
}