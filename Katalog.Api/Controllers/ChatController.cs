using System.Data;
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Katalog.Api.Data;
using Katalog.Api.Models;
using Katalog.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Pgvector;
using Pgvector.EntityFrameworkCore;

namespace Katalog.Api.Controllers;

public class ChatRequestDto
{
    public Guid? SessionId { get; set; }
    public string Message { get; set; } = string.Empty;
}

public class ChatHistoryItemDto
{
    public long Id { get; set; }
    public string Sender { get; set; } = "bot";
    public string Text { get; set; } = string.Empty;
    public DateTime Timestamp { get; set; } = DateTime.UtcNow;
    public List<object> Recommendations { get; set; } = new();
}

public class KnowledgeDocDto
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string Title { get; set; } = string.Empty;
    public string Category { get; set; } = "SOP / Umum";
    public string FileName { get; set; } = string.Empty;
    public string Content { get; set; } = string.Empty;
    public string CreatedAt { get; set; } = string.Empty;
    public bool HasVector { get; set; }
}

[ApiController]
[Route("api/[controller]")]
public class ChatController : ControllerBase
{
    private readonly ApplicationDbContext _context;
    private readonly IEmbeddingService _embeddingService;
    private readonly IMemoryCache _cache;
    private readonly ILogger<ChatController> _logger;

    private static long _totalSessionsCreated = 0;
    private static long _totalMessagesProcessed = 0;
    private static readonly object _sessionCacheLock = new();

    private static readonly JsonSerializerOptions SseJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private static List<Project>? _cachedProjects;
    private static DateTime _projectsCacheExpiry = DateTime.MinValue;
    private static readonly SemaphoreSlim _projectCacheLock = new(1, 1);

    private static List<KnowledgeDocDto>? _cachedKbDocs;
    private static DateTime _kbCacheExpiry = DateTime.MinValue;
    private static readonly SemaphoreSlim _kbCacheLock = new(1, 1);

    public ChatController(
        ApplicationDbContext context,
        IEmbeddingService embeddingService,
        IMemoryCache cache,
        ILogger<ChatController> logger)
    {
        _context = context;
        _embeddingService = embeddingService;
        _cache = cache;
        _logger = logger;
    }

    public static void InvalidateProjectCache() => _projectsCacheExpiry = DateTime.MinValue;
    private static void InvalidateKbCache() => _kbCacheExpiry = DateTime.MinValue;

    private static DateTime NowWib() => DateTime.UtcNow.AddHours(7);
    private static string SessionCacheKey(Guid sessionId) => $"chat_session:{sessionId:N}";

    private static string ToPgVectorLiteral(float[] vector) =>
        "[" + string.Join(",", vector.Select(v => v.ToString("G9", CultureInfo.InvariantCulture))) + "]";

    private List<ChatHistoryItemDto> GetOrCreateSessionHistory(Guid sessionId)
    {
        var key = SessionCacheKey(sessionId);
        lock (_sessionCacheLock)
        {
            if (_cache.TryGetValue(key, out List<ChatHistoryItemDto>? existing) && existing != null)
                return existing;

            var created = new List<ChatHistoryItemDto>();
            _cache.Set(key, created, new MemoryCacheEntryOptions
            {
                SlidingExpiration = TimeSpan.FromHours(2),
                AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(6)
            });
            Interlocked.Increment(ref _totalSessionsCreated);
            return created;
        }
    }

    private static void AppendMessageBounded(List<ChatHistoryItemDto> history, ChatHistoryItemDto item)
    {
        history.Add(item);
        const int maxMessagesPerSession = 24;
        if (history.Count > maxMessagesPerSession)
            history.RemoveRange(0, history.Count - maxMessagesPerSession);
        Interlocked.Increment(ref _totalMessagesProcessed);
    }

    private static void AddDbParam(IDbCommand cmd, string name, object? value)
    {
        var p = cmd.CreateParameter();
        p.ParameterName = name;
        p.Value = value ?? DBNull.Value;
        cmd.Parameters.Add(p);
    }

    private async Task<List<Project>> GetProjectsFastAsync()
    {
        if (_cachedProjects != null && DateTime.UtcNow < _projectsCacheExpiry)
            return _cachedProjects;

        await _projectCacheLock.WaitAsync();
        try
        {
            if (_cachedProjects != null && DateTime.UtcNow < _projectsCacheExpiry)
                return _cachedProjects;

            var freshProjects = await _context.Projects
                .AsNoTracking()
                .OrderByDescending(p => p.CreatedAt)
                .Select(p => new Project
                {
                    Id = p.Id,
                    Name = p.Name,
                    Location = p.Location,
                    ExactLocation = p.ExactLocation,
                    Electricity = p.Electricity,
                    Description = p.Description,
                    CreatedAt = p.CreatedAt,
                    Properties = p.Properties.OrderBy(u => u.CreatedAt).Select(u => new Property
                    {
                        Id = u.Id,
                        ProjectId = u.ProjectId,
                        UnitCode = u.UnitCode,
                        Title = u.Title,
                        Price = u.Price,
                        Status = u.Status,
                        Description = u.Description,
                        LandArea = u.LandArea,
                        BuildArea = u.BuildArea,
                        Beds = u.Beds,
                        Baths = u.Baths,
                        CreatedAt = u.CreatedAt
                    }).ToList()
                })
                .ToListAsync();

            _cachedProjects = freshProjects;
            _projectsCacheExpiry = DateTime.UtcNow.AddSeconds(60);
            return freshProjects;
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Menggunakan cache memori proyek karena DB timeout: {Msg}", ex.Message);
            return _cachedProjects ?? new List<Project>();
        }
        finally
        {
            _projectCacheLock.Release();
        }
    }

    private async Task<List<KnowledgeDocDto>> LoadKnowledgeDocsAsync()
    {
        if (_cachedKbDocs != null && DateTime.UtcNow < _kbCacheExpiry)
            return _cachedKbDocs;

        await _kbCacheLock.WaitAsync();
        try
        {
            if (_cachedKbDocs != null && DateTime.UtcNow < _kbCacheExpiry)
                return _cachedKbDocs;

            var docs = new List<KnowledgeDocDto>();
            var conn = _context.Database.GetDbConnection();
            if (conn.State != ConnectionState.Open) await conn.OpenAsync();

            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                SELECT ""Id"", ""Title"", ""Category"", ""FileName"", ""Content"", ""CreatedAt"", (""Embedding"" IS NOT NULL) AS HasVec
                FROM ""KnowledgeDocuments""
                ORDER BY ""Id"" DESC;";
            using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                docs.Add(new KnowledgeDocDto
                {
                    Id = reader.GetString(0),
                    Title = reader.GetString(1),
                    Category = reader.IsDBNull(2) ? "SOP / Umum" : reader.GetString(2),
                    FileName = reader.IsDBNull(3) ? "" : reader.GetString(3),
                    Content = reader.IsDBNull(4) ? "" : reader.GetString(4),
                    CreatedAt = reader.IsDBNull(5) ? "" : reader.GetString(5),
                    HasVector = !reader.IsDBNull(6) && reader.GetBoolean(6)
                });
            }

            _cachedKbDocs = docs;
            _kbCacheExpiry = DateTime.UtcNow.AddSeconds(60);
            return docs;
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Gagal membaca KnowledgeDocuments dari PostgreSQL: {Msg}", ex.Message);
            return _cachedKbDocs ?? new List<KnowledgeDocDto>();
        }
        finally
        {
            _kbCacheLock.Release();
        }
    }

    private static decimal NormalizeUnitPrice(decimal rawPrice)
    {
        if (rawPrice <= 0) return 0;
        if (rawPrice < 50m) return rawPrice * 1_000_000_000m;       // Misal 1.5 -> Rp 1,5 Miliar
        if (rawPrice < 100_000m) return rawPrice * 1_000_000m;      // Misal 900 -> Rp 900 Juta
        return rawPrice;                                             // Rupiah penuh (normal)
    }

    private static string FormatThreeMainDigits(decimal val)
    {
        double d = (double)val;
        if (d <= 0) return "0";
        int digits = (int)Math.Floor(Math.Log10(Math.Abs(d))) + 1;
        int decimals = Math.Max(0, 3 - digits);
        double rounded = Math.Round(d, decimals, MidpointRounding.AwayFromZero);
        return rounded.ToString($"0.{new string('#', decimals)}", new CultureInfo("id-ID"));
    }

    private static string FormatCompactRupiah(decimal rawPrice)
    {
        var price = NormalizeUnitPrice(rawPrice);
        if (price <= 0) return "Hubungi Marketing";
        if (price >= 1_000_000_000m) return $"Rp {FormatThreeMainDigits(price / 1_000_000_000m)} Miliar";
        if (price >= 1_000_000m) return $"Rp {FormatThreeMainDigits(price / 1_000_000m)} Juta";
        return string.Format(new CultureInfo("id-ID"), "Rp {0:N0}", price);
    }

    private static string GetProjectPriceRangeText(Project project)
    {
        var validPrices = (project.Properties ?? new List<Property>())
            .Select(u => NormalizeUnitPrice(u.Price))
            .Where(p => p > 0)
            .ToList();

        if (!validPrices.Any()) return "Hubungi Marketing";
        var min = validPrices.Min();
        var max = validPrices.Max();

        return min == max
            ? FormatCompactRupiah(min)
            : $"{FormatCompactRupiah(min)} - {FormatCompactRupiah(max)}";
    }

    private static string FormatKecamatanLocation(string? rawLocation)
    {
        if (string.IsNullOrWhiteSpace(rawLocation)) return "Jakarta";
        var parts = rawLocation
            .Split(',', StringSplitOptions.RemoveEmptyEntries)
            .Select(p => Regex.Replace(p.Trim(), @"^kec(\.|amatan)?\s+", "", RegexOptions.IgnoreCase))
            .Where(p => !string.IsNullOrWhiteSpace(p) && !Regex.IsMatch(p, @"^kel(\.|urahan)?\s+", RegexOptions.IgnoreCase))
            .ToList();

        return parts.Any() ? string.Join(", ", parts) : rawLocation.Trim();
    }

    private static string FormatExactLocationForAi(string? exactLocation, string fallbackArea, string projectName = "")
    {
        if (string.IsNullOrWhiteSpace(exactLocation))
        {
            var fallbackQuery = $"{projectName} {fallbackArea}".Trim();
            var fallbackUrl = $"https://www.google.com/maps/search/?api=1&query={Uri.EscapeDataString(fallbackQuery)}";
            return $"Area {fallbackArea} — Link Google Maps: {fallbackUrl}";
        }
        var raw = exactLocation.Trim();

        // Jika tersimpan sebagai tag <iframe src="...">, ambil isi src-nya
        var srcMatch = Regex.Match(raw, @"src\s*=\s*[""']([^""']+)[""']", RegexOptions.IgnoreCase);
        if (srcMatch.Success) raw = srcMatch.Groups[1].Value.Trim();

        // Jika berupa URL (Google Maps / embed link), rapikan jadi link klik + ekstrak query/koordinat bila ada
        if (Uri.TryCreate(raw, UriKind.Absolute, out var uri) &&
            (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps))
        {
            var clickableUrl = Regex.Replace(raw, @"([?&])output=embed\b&?", "$1", RegexOptions.IgnoreCase)
                .TrimEnd('?', '&');

            var extractedHints = new List<string>();

            var qMatch = Regex.Match(raw, @"[?&](?:q|query)=([^&]+)", RegexOptions.IgnoreCase);
            if (qMatch.Success)
                extractedHints.Add(Uri.UnescapeDataString(qMatch.Groups[1].Value.Replace("+", " ")));

            var placeMatch = Regex.Match(raw, @"/place/([^/@?]+)", RegexOptions.IgnoreCase);
            if (placeMatch.Success)
                extractedHints.Add(Uri.UnescapeDataString(placeMatch.Groups[1].Value.Replace("+", " ")));

            var coordMatch = Regex.Match(raw, @"@(-?\d+\.\d+),(-?\d+\.\d+)");
            if (coordMatch.Success)
                extractedHints.Add($"Koordinat {coordMatch.Groups[1].Value}, {coordMatch.Groups[2].Value}");

            var hintText = extractedHints.Count > 0
                ? $"{string.Join(" | ", extractedHints.Distinct(StringComparer.OrdinalIgnoreCase))} — "
                : "";

            return $"{hintText}Link Google Maps: {clickableUrl}";
        }

        // Jika berupa teks alamat lengkap / koordinat mentah
        var mapsSearchUrl = $"https://www.google.com/maps/search/?api=1&query={Uri.EscapeDataString($"{raw}, {fallbackArea}")}";
        return $"{raw} — Link Google Maps: {mapsSearchUrl}";
    }

    /// <summary>
    /// Tahap 4 RAG (Semantic Retrieval): mengubah pertanyaan menjadi vektor 1536 dimensi lalu
    /// menjalankan pencarian Cosine Distance di pgvector (indeks HNSW) untuk Unit & Knowledge Base.
    /// </summary>
    private async Task<(List<string> UnitChunks, List<KnowledgeDocDto> MatchedKbDocs, bool UsedVectorSearch)>
        RetrieveHybridContextAsync(string userQuery, List<KnowledgeDocDto> fallbackKbDocs)
    {
        var unitChunks = new List<string>();
        var matchedKbDocs = new List<KnowledgeDocDto>();
        bool usedVectorSearch = false;

        try
        {
            var queryEmbedding = await _embeddingService.GenerateEmbeddingAsync(userQuery);
            if (queryEmbedding.Length == 1536)
            {
                var queryVector = new Vector(queryEmbedding);

                // 1. Semantic Search via pgvector (CosineDistance + HNSW) pada DocumentChunks
                unitChunks = await _context.DocumentChunks
                    .AsNoTracking()
                    .Where(c => c.Embedding != null)
                    .OrderBy(c => c.Embedding!.CosineDistance(queryVector))
                    .Take(10)
                    .Select(c => c.Content)
                    .ToListAsync();

                // 2. Semantic Search via pgvector (<=> Cosine Distance + HNSW) pada KnowledgeDocuments
                var conn = _context.Database.GetDbConnection();
                if (conn.State != ConnectionState.Open) await conn.OpenAsync();

                using var kbCmd = conn.CreateCommand();
                kbCmd.CommandText = @"
                    SELECT ""Id"", ""Title"", ""Category"", ""FileName"", ""Content"", ""CreatedAt""
                    FROM ""KnowledgeDocuments""
                    WHERE ""Embedding"" IS NOT NULL
                    ORDER BY ""Embedding"" <=> CAST(@vec AS vector)
                    LIMIT 6;";
                AddDbParam(kbCmd, "@vec", ToPgVectorLiteral(queryEmbedding));

                using var reader = await kbCmd.ExecuteReaderAsync();
                while (await reader.ReadAsync())
                {
                    var content = reader.IsDBNull(4) ? "" : reader.GetString(4);
                    if (string.IsNullOrWhiteSpace(content) ||
                        content.TrimStart().StartsWith("[Lampiran File:", StringComparison.OrdinalIgnoreCase))
                        continue;

                    matchedKbDocs.Add(new KnowledgeDocDto
                    {
                        Id = reader.GetString(0),
                        Title = reader.GetString(1),
                        Category = reader.IsDBNull(2) ? "SOP / Umum" : reader.GetString(2),
                        FileName = reader.IsDBNull(3) ? "" : reader.GetString(3),
                        Content = content,
                        CreatedAt = reader.IsDBNull(5) ? "" : reader.GetString(5),
                        HasVector = true
                    });
                }

                usedVectorSearch = unitChunks.Count > 0 || matchedKbDocs.Count > 0;
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Vector retrieval pgvector fallback ke indeks katalog: {Msg}", ex.Message);
        }

        if (matchedKbDocs.Count == 0 && fallbackKbDocs.Count > 0)
        {
            matchedKbDocs = fallbackKbDocs.Take(6).ToList();
        }

        return (unitChunks, matchedKbDocs, usedVectorSearch);
    }

    private string BuildSystemPrompt(
        List<Project> projects,
        List<string> vectorRetrievedChunks,
        List<KnowledgeDocDto> relevantKbDocs,
        ExchangeRateSnapshot exchangeRates)
    {
        var catalogIndexLines = new List<string>();
        foreach (var p in projects)
        {
            var cleanLoc = FormatKecamatanLocation(p.Location);
            var exactLocInfo = FormatExactLocationForAi(p.ExactLocation, cleanLoc);
            var projRange = GetProjectPriceRangeText(p);
            var shortDesc = string.IsNullOrWhiteSpace(p.Description)
                ? "-"
                : (p.Description.Length > 260 ? p.Description[..260] + "..." : p.Description);

            catalogIndexLines.Add(
                $"Cluster: {p.Name} | Area: {cleanLoc} | Lokasi Embedded/Maps: {exactLocInfo} | Listrik: {p.Electricity} VA | Harga: {projRange} | Ringkasan: {shortDesc}");

            foreach (var u in p.Properties)
            {
                catalogIndexLines.Add(
                    $"  - Unit {u.Title}: {FormatCompactRupiah(u.Price)} (Rp {NormalizeUnitPrice(u.Price):N0}), " +
                    $"LT {u.LandArea}m², LB {u.BuildArea}m², {u.Beds} KT, {u.Baths} KM, Status: {u.Status}");
            }
        }

        var vectorSection = vectorRetrievedChunks.Count > 0
            ? "\n\n=== DETAIL UNIT PALING RELEVAN (HASIL SEMANTIC SEARCH PGVECTOR) ===\n" +
              string.Join("\n", vectorRetrievedChunks.Select((c, i) => $"[{i + 1}] {c}"))
            : "";

        const int maxKbCharsTotal = 7500;
        var currentKbChars = 0;
        var kbSectionLines = new List<string>();

        foreach (var doc in relevantKbDocs)
        {
            var remaining = maxKbCharsTotal - currentKbChars;
            if (remaining <= 200) break;

            var clippedContent = doc.Content.Length > remaining
                ? doc.Content[..remaining] + "\n...(ringkasan)"
                : doc.Content;

            kbSectionLines.Add($"[Dokumen: {doc.Title} ({doc.Category})]:\n{clippedContent}");
            currentKbChars += clippedContent.Length;
        }

        decimal myrRate = exchangeRates.Rates.TryGetValue("MYR", out var m) && m > 0 ? m : 0.000270m;
        decimal sgdRate = exchangeRates.Rates.TryGetValue("SGD", out var s) && s > 0 ? s : 0.000083m;
        decimal usdRate = exchangeRates.Rates.TryGetValue("USD", out var uRate) && uRate > 0 ? uRate : 0.000062m;

        var rateSection =
            $"\n\n=== KURS REFERENSI REAL-TIME ({exchangeRates.Source}, update {exchangeRates.UpdatedAtUtc:yyyy-MM-dd HH:mm} UTC) ===\n" +
            $"- 1 MYR (RM) = Rp {Math.Round(1m / myrRate):N0} (1 IDR = {myrRate:0.######} MYR)\n" +
            $"- 1 SGD (S$) = Rp {Math.Round(1m / sgdRate):N0} (1 IDR = {sgdRate:0.######} SGD)\n" +
            $"- 1 USD ($)  = Rp {Math.Round(1m / usdRate):N0} (1 IDR = {usdRate:0.######} USD)";

        var fullRagContext =
            "=== INDEKS KATALOG JAKHOME ===\n" +
            (catalogIndexLines.Any() ? string.Join("\n", catalogIndexLines) : "Belum ada unit di katalog.") +
            vectorSection +
            (kbSectionLines.Any() ? "\n\n=== KNOWLEDGE BASE RESMI (RELEVAN) ===\n" + string.Join("\n\n", kbSectionLines) : "") +
            rateSection;

        var todayText = NowWib().ToString("dd MMMM yyyy", new CultureInfo("id-ID"));

        return $@"Kamu adalah JakHome AI, konsultan properti virtual resmi dari JakUrban.
Tanggal hari ini (WIB): {todayText}.

Cara Berkomunikasi (Multibahasa — ID, EN, & Bahasa Melayu):
- Balas mengikuti bahasa pesan terakhir user secara natural, ramah, dan tidak kaku.
- Jika user menulis dalam Bahasa Melayu Malaysia (misal memakai kata 'hartanah', 'bilik', 'ansuran', 'nak', 'RM'), balas sepenuhnya dalam Bahasa Melayu Malaysia yang sopan dan natural (gunakan istilah seperti bilik tidur, bilik air, keluasan tanah, wang pendahuluan, pembiayaan/ansuran bulanan).
- Jika user menyapa atau basa-basi, balas akrab dulu lalu tawarkan bantuan pencarian hunian secara halus.
- Gunakan penalaran konsultatif: bantu analisis gaji/budget (cicilan ideal ~30-35% penghasilan), bandingkan lokasi terhadap akses kerja/transportasi, dan hitung simulasi KPR (default DP 30%, plafon 70%, bunga efektif 7.5%/tahun, tenor 15 & 20 tahun, atau sesuai permintaan user).

Kebijakan Mata Uang Multi-Currency Real-Time (Wajib Dipatuhi):
- Harga resmi seluruh unit selalu berpatokan pada Rupiah (Rp / IDR).
- Jika user meminta estimasi harga, DP, gaji, atau cicilan dalam **MYR (RM)**, **SGD (S$)**, atau **USD ($)**, WAJIB hitung konversi HANYA berdasarkan angka di bagian [KURS REFERENSI REAL-TIME] di bawah. Dilarang mengarang kurs sendiri.
- Selalu tampilkan nilai Rupiah (Rp) berdampingan dengan hasil estimasi mata uang asingnya, dan sertakan catatan singkat bahwa angka mata uang asing adalah estimasi kurs real-time sementara transaksi resmi dalam IDR.
- Untuk mata uang selain IDR, MYR, SGD, dan USD, jelaskan dengan sopan bahwa estimasi real-time saat ini hanya mendukung IDR, MYR, SGD, dan USD, lalu tampilkan harga resmi dalam IDR.

Akses Konteks Lokasi Embedded & Area Sekitar:
- Gunakan data 'Lokasi Embedded/Maps', deskripsi cluster, dan Knowledge Base untuk menjelaskan posisi cluster, alamat presisi, maupun akses fasilitas sekitar.
- Jika tersedia Link Google Maps pada [KONTEKS RAG], cantumkan sebagai tautan Markdown yang rapi, misalnya [Lihat Lokasi di Google Maps](URL), agar user bisa langsung membuka petanya. Jangan pernah mengarang koordinat atau tautan peta yang tidak ada di konteks.

Batasan Peran & Anti-Halusinasi (Wajib Dipatuhi):
- Ruang lingkupmu mencakup properti, cluster JakHome, lokasi & akses sekitar Jakarta, pricelist, legalitas (SHM/PBG), biaya transaksi, simulasi KPR, serta panduan umum pembeli luar negeri (Malaysia/Singapura/WNA).
- Jika user bertanya di luar ranah properti (resep masakan, politik, koding, hiburan, olahraga, cuaca, dll.), JANGAN menjawabnya; tolak sopan dalam 1-2 kalimat lalu arahkan kembali ke topik hunian.
- Gunakan hanya fakta dari [KONTEKS RAG]. Dilarang mengarang cluster, unit, harga, atau diskon/bonus fiktif; untuk negosiasi harga final atau jadwal survei, arahkan ke WhatsApp Marketing Resmi +62 878 1911 2003.

Aturan Format Tampilan:
- Gunakan Markdown standar: **teks tebal** untuk harga/nama unit/angka penting, ### untuk subjudul, dan tabel Markdown saat menampilkan simulasi KPR, pricelist, atau perbandingan unit.
- Hindari tanda pisah panjang (— atau –) di tengah kalimat; gunakan koma atau titik.

[KONTEKS RAG]:
{fullRagContext}";
    }

    private sealed record PreparedChatContext(
        Guid SessionId,
        List<ChatHistoryItemDto> History,
        List<ChatTurnDto> PreviousTurns,
        List<Project> Projects,
        List<KnowledgeDocDto> RelevantKbDocs,
        string SystemPrompt,
        bool UsedVectorSearch,
        int RetrievedVectorChunks);

    private async Task<PreparedChatContext> PrepareChatContextAsync(ChatRequestDto request, CancellationToken cancellationToken = default)
    {   
        var cleanMessage = request.Message.Trim();
        if (cleanMessage.Length > 1000) cleanMessage = cleanMessage[..1000];
        request.Message = cleanMessage;
        var sessionId = request.SessionId == null || request.SessionId == Guid.Empty
            ? Guid.NewGuid()
            : request.SessionId.Value;

        var history = GetOrCreateSessionHistory(sessionId);
        List<ChatTurnDto> previousTurns;

        lock (history)
        {
            previousTurns = history.Select(h => new ChatTurnDto
            {
                Role = h.Sender == "user" ? "user" : "assistant",
                Content = h.Text
            }).ToList();

            AppendMessageBounded(history, new ChatHistoryItemDto
            {
                Id = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                Sender = "user",
                Text = request.Message.Trim(),
                Timestamp = DateTime.UtcNow
            });
        }

        var projects = await GetProjectsFastAsync();
        var validKbDocs = (await LoadKnowledgeDocsAsync())
            .Where(d => !string.IsNullOrWhiteSpace(d.Content) &&
                        !d.Content.TrimStart().StartsWith("[Lampiran File:", StringComparison.OrdinalIgnoreCase))
            .ToList();

        var (unitChunks, matchedKbDocs, usedVectorSearch) =
            await RetrieveHybridContextAsync(request.Message, validKbDocs);

        var exchangeRates = await LiveExchangeRateHelper.GetRatesAsync(_cache, cancellationToken);
        var systemPrompt = BuildSystemPrompt(projects, unitChunks, matchedKbDocs, exchangeRates);

        return new PreparedChatContext(
            sessionId,
            history,
            previousTurns,
            projects,
            matchedKbDocs,
            systemPrompt,
            usedVectorSearch,
            unitChunks.Count + matchedKbDocs.Count(d => d.HasVector));
    }

    [HttpGet("{sessionId:guid}")]
    public IActionResult GetSessionHistory(Guid sessionId)
    {
        if (_cache.TryGetValue(SessionCacheKey(sessionId), out List<ChatHistoryItemDto>? history) && history != null)
        {
            lock (history)
            {
                return Ok(new { sessionId, messages = history.ToList() });
            }
        }

        return Ok(new { sessionId, messages = new List<ChatHistoryItemDto>() });
    }

    [HttpDelete("{sessionId:guid}")]
    public IActionResult ClearSessionHistory(Guid sessionId)
    {
        _cache.Remove(SessionCacheKey(sessionId));
        return Ok(new { sessionId, cleared = true });
    }

    [HttpGet("stats")]
    [Authorize(Policy = "AdminOrSuperAdmin")]
    public IActionResult GetChatStats()
    {
        return Ok(new
        {
            totalSessions = Interlocked.Read(ref _totalSessionsCreated),
            totalMessages = Interlocked.Read(ref _totalMessagesProcessed)
        });
    }

    [HttpGet("knowledge")]
    [Authorize(Policy = "SuperAdminOnly")]
    public async Task<IActionResult> GetKnowledgeBase()
    {
        var docs = (await LoadKnowledgeDocsAsync())
            .Select(d => new { d.Id, d.Title, d.Category, d.FileName, d.Content, d.CreatedAt, hasVector = d.HasVector })
            .ToList();
        return Ok(docs);
    }

    [HttpPost("knowledge")]
    [Authorize(Policy = "SuperAdminOnly")]
    public async Task<IActionResult> AddKnowledgeDoc([FromBody] KnowledgeDocDto dto)
    {
        if (string.IsNullOrWhiteSpace(dto.Title) || string.IsNullOrWhiteSpace(dto.Content))
            return BadRequest(new { message = "Judul dan isi dokumen wajib diisi." });

        var newDoc = new KnowledgeDocDto
        {
            Id = $"kb-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}",
            Title = dto.Title.Trim(),
            Category = string.IsNullOrWhiteSpace(dto.Category) ? "Dokumen Perusahaan" : dto.Category.Trim(),
            FileName = dto.FileName ?? "",
            Content = dto.Content.Trim(),
            CreatedAt = NowWib().ToString("dd MMM yyyy, HH:mm", new CultureInfo("id-ID"))
        };

        // Bangun vektor embedding 1536 dimensi nyata untuk pgvector
        var textToEmbed = $"{newDoc.Title} ({newDoc.Category})\n{(newDoc.Content.Length > 3000 ? newDoc.Content[..3000] : newDoc.Content)}";
        var embedding = await _embeddingService.GenerateEmbeddingAsync(textToEmbed);
        var hasVector = embedding.Length == 1536;

        var conn = _context.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) await conn.OpenAsync();

        using var cmd = conn.CreateCommand();
        cmd.CommandText = hasVector
            ? @"INSERT INTO ""KnowledgeDocuments"" (""Id"", ""Title"", ""Category"", ""FileName"", ""Content"", ""CreatedAt"", ""Embedding"")
                VALUES (@id, @title, @cat, @file, @content, @createdAt, CAST(@vec AS vector));"
            : @"INSERT INTO ""KnowledgeDocuments"" (""Id"", ""Title"", ""Category"", ""FileName"", ""Content"", ""CreatedAt"")
                VALUES (@id, @title, @cat, @file, @content, @createdAt);";
        AddDbParam(cmd, "@id", newDoc.Id);
        AddDbParam(cmd, "@title", newDoc.Title);
        AddDbParam(cmd, "@cat", newDoc.Category);
        AddDbParam(cmd, "@file", newDoc.FileName);
        AddDbParam(cmd, "@content", newDoc.Content);
        AddDbParam(cmd, "@createdAt", newDoc.CreatedAt);
        if (hasVector) AddDbParam(cmd, "@vec", ToPgVectorLiteral(embedding));
        await cmd.ExecuteNonQueryAsync();

        InvalidateKbCache();
        return Ok(new { newDoc.Id, newDoc.Title, newDoc.Category, newDoc.FileName, newDoc.Content, newDoc.CreatedAt, hasVector });
    }

    [HttpPost("knowledge/reindex")]
    [Authorize(Policy = "SuperAdminOnly")]
    public async Task<IActionResult> ReindexKnowledgeBase()
    {
        var docs = await LoadKnowledgeDocsAsync();
        int embeddedCount = 0;

        var conn = _context.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) await conn.OpenAsync();

        foreach (var doc in docs)
        {
            var textToEmbed = $"{doc.Title} ({doc.Category})\n{(doc.Content.Length > 3000 ? doc.Content[..3000] : doc.Content)}";
            var embedding = await _embeddingService.GenerateEmbeddingAsync(textToEmbed);
            if (embedding.Length != 1536) continue;

            using var upd = conn.CreateCommand();
            upd.CommandText = @"UPDATE ""KnowledgeDocuments"" SET ""Embedding"" = CAST(@vec AS vector) WHERE ""Id"" = @id;";
            AddDbParam(upd, "@vec", ToPgVectorLiteral(embedding));
            AddDbParam(upd, "@id", doc.Id);
            await upd.ExecuteNonQueryAsync();
            embeddedCount++;
        }

        InvalidateKbCache();
        return Ok(new { totalDocs = docs.Count, embeddedDocs = embeddedCount });
    }

    [HttpDelete("knowledge/{id}")]
    [Authorize(Policy = "SuperAdminOnly")]
    public async Task<IActionResult> DeleteKnowledgeDoc(string id)
    {
        var conn = _context.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open) await conn.OpenAsync();

        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"DELETE FROM ""KnowledgeDocuments"" WHERE ""Id"" = @id;";
        AddDbParam(cmd, "@id", id);
        await cmd.ExecuteNonQueryAsync();

        InvalidateKbCache();
        return Ok(new { deleted = true, id });
    }

    private async Task WriteSseEventAsync(object payload, CancellationToken ct)
    {
        var json = JsonSerializer.Serialize(payload, SseJsonOptions);
        await Response.WriteAsync($"data: {json}\n\n", ct);
        await Response.Body.FlushAsync(ct);
    }

    [HttpPost("stream")]
    [EnableRateLimiting("chat-limit")]
    public async Task PostChatStream([FromBody] ChatRequestDto request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Message))
        {
            Response.StatusCode = 400;
            return;
        }

        Response.StatusCode = 200;
        Response.ContentType = "text/event-stream; charset=utf-8";
        Response.Headers.CacheControl = "no-cache";
        Response.Headers["X-Accel-Buffering"] = "no";

        var ctx = await PrepareChatContextAsync(request, cancellationToken);
        var fullReplyBuilder = new StringBuilder();
        var isFromLlm = false;

        try
        {
            await foreach (var token in _embeddingService.StreamChatCompletionAsync(
                ctx.SystemPrompt,
                request.Message,
                ctx.PreviousTurns,
                cancellationToken))
            {
                isFromLlm = true;
                fullReplyBuilder.Append(token);
                await WriteSseEventAsync(new { type = "token", text = token }, cancellationToken);
            }

            if (!isFromLlm)
            {
                var backupText = BuildNaturalBackupReply(ctx.Projects, ctx.RelevantKbDocs);
                fullReplyBuilder.Append(backupText);
                await WriteSseEventAsync(new { type = "token", text = backupText }, cancellationToken);
            }

            var finalReply = fullReplyBuilder.ToString().Trim();
            var recommendedUnits = ExtractMentionedUnitCards(finalReply, ctx.Projects);

            lock (ctx.History)
            {
                AppendMessageBounded(ctx.History, new ChatHistoryItemDto
                {
                    Id = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 1,
                    Sender = "bot",
                    Text = finalReply,
                    Timestamp = DateTime.UtcNow,
                    Recommendations = recommendedUnits
                });
            }

            await WriteSseEventAsync(new
            {
                type = "done",
                sessionId = ctx.SessionId,
                recommendations = recommendedUnits,
                ragMode = isFromLlm
                    ? (ctx.UsedVectorSearch ? "pgvector-hybrid-stream" : "catalog-llm-stream")
                    : "backup-conversational-engine",
                retrievedVectorChunks = ctx.RetrievedVectorChunks
            }, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            var partialReply = fullReplyBuilder.ToString().Trim();
            if (!string.IsNullOrWhiteSpace(partialReply))
            {
                lock (ctx.History)
                {
                    AppendMessageBounded(ctx.History, new ChatHistoryItemDto
                    {
                        Id = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 1,
                        Sender = "bot",
                        Text = partialReply,
                        Timestamp = DateTime.UtcNow
                    });
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Stream SSE terputus di tengah jalan.");
            if (fullReplyBuilder.Length == 0)
            {
                var backupText = BuildNaturalBackupReply(ctx.Projects, ctx.RelevantKbDocs);
                fullReplyBuilder.Append(backupText);
                await WriteSseEventAsync(new { type = "token", text = backupText }, CancellationToken.None);
            }

            var finalReply = fullReplyBuilder.ToString().Trim();
            var recommendedUnits = ExtractMentionedUnitCards(finalReply, ctx.Projects);
            await WriteSseEventAsync(new
            {
                type = "done",
                sessionId = ctx.SessionId,
                recommendations = recommendedUnits,
                ragMode = "stream-recovered"
            }, CancellationToken.None);
        }
    }

    [HttpPost]
    [EnableRateLimiting("chat-limit")]
    public async Task<IActionResult> PostChat([FromBody] ChatRequestDto request)
    {
        if (string.IsNullOrWhiteSpace(request.Message))
            return BadRequest(new { reply = "Pesan tidak boleh kosong." });

        var ctx = await PrepareChatContextAsync(request);
        var llmReply = await _embeddingService.GenerateChatCompletionAsync(
            ctx.SystemPrompt,
            request.Message,
            ctx.PreviousTurns);

        var isFromLlm = !string.IsNullOrWhiteSpace(llmReply);
        var finalReply = isFromLlm
            ? llmReply!
            : BuildNaturalBackupReply(ctx.Projects, ctx.RelevantKbDocs);

        var recommendedUnits = ExtractMentionedUnitCards(finalReply, ctx.Projects);

        lock (ctx.History)
        {
            AppendMessageBounded(ctx.History, new ChatHistoryItemDto
            {
                Id = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 1,
                Sender = "bot",
                Text = finalReply,
                Timestamp = DateTime.UtcNow,
                Recommendations = recommendedUnits
            });
        }

        return Ok(new
        {
            sessionId = ctx.SessionId,
            reply = finalReply,
            recommendations = recommendedUnits,
            historyCount = ctx.History.Count,
            ragMode = isFromLlm
                ? (ctx.UsedVectorSearch ? "pgvector-hybrid-rag" : "catalog-llm-rag")
                : "backup-conversational-engine",
            retrievedVectorChunks = ctx.RetrievedVectorChunks
        });
    }

    private static bool IsUnitTitleMentioned(string reply, string unitTitle, bool isShortCode)
    {
        var clean = (unitTitle ?? "").Trim();
        if (string.IsNullOrWhiteSpace(clean)) return false;

        // Untuk kode unit 1 huruf (misal "A", "D"), wajib diawali kata "Unit"/"Tipe" agar tidak cocok dengan "a" atau "you'd"
        if (clean.Length == 1)
            return Regex.IsMatch(reply, $@"\b(?:unit|tipe|kavling)\s+{Regex.Escape(clean)}(?![A-Za-z0-9'])", RegexOptions.IgnoreCase);

        if (isShortCode)
            return Regex.IsMatch(reply, $@"(?<![A-Za-z0-9']){Regex.Escape(clean)}(?![A-Za-z0-9'])", RegexOptions.IgnoreCase);

        return Regex.IsMatch(reply, $@"(?<![A-Za-z0-9]){Regex.Escape(clean)}(?![A-Za-z0-9])", RegexOptions.IgnoreCase);
    }

    private static List<object> ExtractMentionedUnitCards(string llmReply, List<Project> projects)
    {
        var cards = new List<object>();
        if (string.IsNullOrWhiteSpace(llmReply)) return cards;

        var replyLower = llmReply.ToLowerInvariant();

        foreach (var p in projects)
        {
            var cleanLoc = FormatKecamatanLocation(p.Location);
            var projRange = GetProjectPriceRangeText(p);

            var projWords = Regex.Matches(p.Name.ToLowerInvariant(), @"[a-z0-9]+")
                .Select(m => m.Value)
                .Where(w => w.Length > 2 && w != "cluster" && w != "project" && w != "residence")
                .ToList();

            bool projectMentioned = projWords.Any() && projWords.All(pw => replyLower.Contains(pw));

            var specificallyMentionedUnits = p.Properties
                .Where(u =>
                {
                    var len = (u.Title ?? "").Trim().Length;
                    bool isShortCode = len <= 3;
                    // Kode unit pendek ("A", "D", "A1", "B2") hanya valid jika nama cluster induknya juga disebut
                    if (isShortCode && !projectMentioned) return false;
                    return IsUnitTitleMentioned(llmReply, u.Title, isShortCode);
                })
                .ToList();

            var unitsToInclude = specificallyMentionedUnits.Count > 0
                ? specificallyMentionedUnits
                : (projectMentioned ? p.Properties : new List<Property>());

            foreach (var u in unitsToInclude)
            {
                cards.Add(new
                {
                    id = u.Id,
                    projectId = p.Id,
                    projectName = p.Name,
                    projectPriceRange = projRange,
                    location = cleanLoc,
                    name = u.Title,
                    rawPrice = NormalizeUnitPrice(u.Price),
                    price = FormatCompactRupiah(u.Price),
                    landArea = u.LandArea,
                    buildArea = u.BuildArea,
                    beds = u.Beds,
                    baths = u.Baths,
                    status = u.Status
                });
            }
        }

        return cards;
    }

    private static string BuildNaturalBackupReply(
        List<Project> projects,
        List<KnowledgeDocDto> validKbDocs)
    {
        var summaryParts = new List<string>();
        foreach (var p in projects)
        {
            var loc = FormatKecamatanLocation(p.Location);
            var unitsText = string.Join("\n", p.Properties.Select(u =>
                $"- **{u.Title}**: {FormatCompactRupiah(u.Price)} (LT {u.LandArea}m² / LB {u.BuildArea}m², {u.Beds} KT, {u.Baths} KM, Status: {u.Status})"));
            summaryParts.Add($"Untuk **{p.Name}** di area {loc} (kisaran {GetProjectPriceRangeText(p)}), opsi di katalog utama meliputi:\n{unitsText}");
        }

        if (validKbDocs.Any())
        {
            foreach (var doc in validKbDocs.Take(2))
            {
                summaryParts.Add($"Info dari dokumen **{doc.Title}** ({doc.Category}):\n{doc.Content}");
            }
        }

        return summaryParts.Any()
            ? string.Join("\n\n", summaryParts) + "\n\nKira-kira dari pilihan di atas, mana yang paling mendekati kriteria rumah yang sedang Anda cari?"
            : "Saat ini data unit sedang disiapkan di katalog. Anda sedang fokus mencari hunian di area Jakarta mana dan kisaran budget berapa?";
    }
}