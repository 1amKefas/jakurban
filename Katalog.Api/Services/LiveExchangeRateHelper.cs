using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;

namespace Katalog.Api.Services;

public record ExchangeRateSnapshot(
    string BaseCurrency,
    Dictionary<string, decimal> Rates,
    string Source,
    DateTime UpdatedAtUtc
);

public static class LiveExchangeRateHelper
{
    private const string CacheKey = "live_exchange_rates_idr_v1";

    // Fallback aman jika koneksi API eksternal sedang timeout
    private static readonly Dictionary<string, decimal> FallbackRates = new()
    {
        ["IDR"] = 1m,
        ["MYR"] = 0.000270m, // ~Rp 3.700 / RM 1
        ["SGD"] = 0.000083m, // ~Rp 12.000 / SGD 1
        ["USD"] = 0.000062m  // ~Rp 16.100 / USD 1
    };

    public static async Task<ExchangeRateSnapshot> GetRatesAsync(IMemoryCache cache, CancellationToken ct = default)
    {
        if (cache.TryGetValue(CacheKey, out ExchangeRateSnapshot? cached) && cached is not null)
            return cached;

        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(4) };
            var json = await http.GetStringAsync("https://open.er-api.com/v6/latest/IDR", ct);
            using var doc = JsonDocument.Parse(json);

            if (doc.RootElement.TryGetProperty("rates", out var ratesEl))
            {
                var rates = new Dictionary<string, decimal>
                {
                    ["IDR"] = 1m,
                    ["MYR"] = ratesEl.TryGetProperty("MYR", out var myr) ? myr.GetDecimal() : FallbackRates["MYR"],
                    ["SGD"] = ratesEl.TryGetProperty("SGD", out var sgd) ? sgd.GetDecimal() : FallbackRates["SGD"],
                    ["USD"] = ratesEl.TryGetProperty("USD", out var usd) ? usd.GetDecimal() : FallbackRates["USD"]
                };

                var live = new ExchangeRateSnapshot("IDR", rates, "live-open-er-api", DateTime.UtcNow);
                cache.Set(CacheKey, live, TimeSpan.FromHours(6));
                return live;
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"[ExchangeRate Fallback]: {ex.Message}");
        }

        var fallback = new ExchangeRateSnapshot("IDR", new Dictionary<string, decimal>(FallbackRates), "fallback-static", DateTime.UtcNow);
        cache.Set(CacheKey, fallback, TimeSpan.FromMinutes(15));
        return fallback;
    }
}