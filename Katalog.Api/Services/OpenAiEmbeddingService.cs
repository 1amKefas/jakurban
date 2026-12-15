using System.Collections.Concurrent;
using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Katalog.Api.Services;

public class OpenAiEmbeddingService : IEmbeddingService
{
    private readonly HttpClient _httpClient;
    private readonly IConfiguration _configuration;
    private readonly ILogger<OpenAiEmbeddingService> _logger;
    private const int TargetVectorDimension = 1536;
    private const int MaxEmbeddingCacheEntries = 500;

    private static readonly ConcurrentDictionary<string, float[]> _embeddingCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, DateTime> _keyModelCooldowns = new(StringComparer.OrdinalIgnoreCase);
    private static int _roundRobinIndex = 0;

    private static string? _cachedModelKey;
    private static string? _cachedModelName;
    private static DateTime _cachedModelExpiry = DateTime.MinValue;

    public OpenAiEmbeddingService(
        HttpClient httpClient,
        IConfiguration configuration,
        ILogger<OpenAiEmbeddingService> logger)
    {
        _httpClient = httpClient;
        _configuration = configuration;
        _logger = logger;
    }

    private string GetOllamaBaseUrl() =>
        (_configuration["Ollama:BaseUrl"]?.Trim() ?? "http://127.0.0.1:11434").TrimEnd('/');

    private int GetOllamaNumCtx() =>
        int.TryParse(_configuration["Ollama:NumCtx"], out var parsedCtx) && parsedCtx >= 2048
            ? parsedCtx
            : 4096;

    private bool PreferGemini() =>
        bool.TryParse(_configuration["Gemini:PreferOverOllama"], out var prefer) && prefer;

    private bool PreferCloudLlm() =>
        bool.TryParse(_configuration["CloudLlm:PreferOverOllama"], out var prefer) && prefer;

    private static bool IsPlaceholderKey(string? key)
    {
        if (string.IsNullOrWhiteSpace(key)) return true;
        var k = key.Trim();
        return k.StartsWith("PASTE_", StringComparison.OrdinalIgnoreCase) ||
               k.StartsWith("YOUR_", StringComparison.OrdinalIgnoreCase) ||
               k.Contains("TEMPEL_KEY", StringComparison.OrdinalIgnoreCase) ||
               k.Contains("CADANGAN", StringComparison.OrdinalIgnoreCase) ||
               k.Contains("API_KEY", StringComparison.OrdinalIgnoreCase);
    }

    private IEnumerable<string> ReadConfigList(string arraySectionKey, params string[] singleValueKeys)
    {
        var items = new List<string>();
        var arrayValues = _configuration.GetSection(arraySectionKey).Get<string[]>();
        if (arrayValues != null) items.AddRange(arrayValues);

        foreach (var key in singleValueKeys)
        {
            var raw = _configuration[key];
            if (!string.IsNullOrWhiteSpace(raw))
                items.AddRange(raw.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries));
        }

        return items.Select(v => v.Trim()).Where(v => !string.IsNullOrWhiteSpace(v));
    }

    private List<string> GetValidGeminiApiKeys() =>
        ReadConfigList("Gemini:ApiKeys", "Gemini:ApiKey")
            .Where(k => !IsPlaceholderKey(k))
            .Distinct(StringComparer.Ordinal)
            .ToList();

    private List<string> GetCandidateGeminiModels()
    {
        var configured = ReadConfigList("Gemini:ChatModels", "Gemini:ChatModel").ToList();
        if (configured.Count == 0)
        {
            configured.AddRange(new[] { "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash-lite" });
        }
        return configured.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
    }

    private static bool IsSlotAvailable(string apiKey, string modelName)
    {
        var slotKey = $"{apiKey}::{modelName}";
        if (_keyModelCooldowns.TryGetValue(slotKey, out var until))
        {
            if (DateTime.UtcNow < until) return false;
            _keyModelCooldowns.TryRemove(slotKey, out _);
        }
        return true;
    }

    private static bool TryGetCooldownRemaining(string apiKey, string modelName, out int remainingSeconds)
    {
        var slotKey = $"{apiKey}::{modelName}";
        if (_keyModelCooldowns.TryGetValue(slotKey, out var until))
        {
            var diff = (int)Math.Ceiling((until - DateTime.UtcNow).TotalSeconds);
            if (diff > 0)
            {
                remainingSeconds = diff;
                return true;
            }
            _keyModelCooldowns.TryRemove(slotKey, out _);
        }
        remainingSeconds = 0;
        return false;
    }

    private static void MarkSlotCooldown(string apiKey, string modelName, int seconds) =>
        _keyModelCooldowns[$"{apiKey}::{modelName}"] = DateTime.UtcNow.AddSeconds(seconds);

    private static string MaskKey(string key) =>
        key.Length <= 8 ? "***" : $"{key[..4]}...{key[^4..]}";

    private static float[] NormalizeAndFitDimension(float[] rawVector)
    {
        if (rawVector.Length == 0) return Array.Empty<float>();

        var fitted = new float[TargetVectorDimension];
        var copyLength = Math.Min(rawVector.Length, TargetVectorDimension);
        Array.Copy(rawVector, fitted, copyLength);

        double sumSquares = 0;
        for (int i = 0; i < TargetVectorDimension; i++)
            sumSquares += (double)fitted[i] * fitted[i];

        double norm = Math.Sqrt(sumSquares);
        if (norm > 1e-12)
        {
            for (int i = 0; i < TargetVectorDimension; i++)
                fitted[i] = (float)(fitted[i] / norm);
        }

        return fitted;
    }

    private static string CleanLlmOutput(string raw) =>
        Regex.Replace(raw, @"<think>[\s\S]*?</think>", "", RegexOptions.IgnoreCase).Trim();

    /// <summary>
    /// Filter stateful untuk menghapus blok <think>...</think> dengan aman meski tag terpotong
    /// di batas chunk SSE atau muncul bersamaan dengan teks jawaban dalam satu chunk.
    /// </summary>
    private sealed class ThinkTagStreamFilter
    {
        private const string OpenTag = "<think>";
        private const string CloseTag = "</think>";
        private string _pending = string.Empty;
        private bool _insideThink = false;

        public string Process(string incoming)
        {
            if (string.IsNullOrEmpty(incoming)) return string.Empty;
            _pending += incoming;
            var output = new StringBuilder();

            while (_pending.Length > 0)
            {
                if (_insideThink)
                {
                    var closeIdx = _pending.IndexOf(CloseTag, StringComparison.OrdinalIgnoreCase);
                    if (closeIdx >= 0)
                    {
                        _pending = _pending[(closeIdx + CloseTag.Length)..];
                        _insideThink = false;
                        continue;
                    }

                    // Sisakan maksimal 7 karakter terakhir jika tag </think> terpotong di ujung chunk
                    if (_pending.Length > CloseTag.Length - 1)
                        _pending = _pending[^(CloseTag.Length - 1)..];
                    break;
                }

                var openIdx = _pending.IndexOf(OpenTag, StringComparison.OrdinalIgnoreCase);
                if (openIdx >= 0)
                {
                    if (openIdx > 0) output.Append(_pending[..openIdx]);
                    _pending = _pending[(openIdx + OpenTag.Length)..];
                    _insideThink = true;
                    continue;
                }

                // Tahan potensi awalan tag "<think>" yang terpotong di ujung chunk (misal "<th")
                int partialPrefixLen = FindTrailingPartialTagLength(_pending, OpenTag);
                int emitLen = _pending.Length - partialPrefixLen;
                if (emitLen > 0)
                {
                    output.Append(_pending[..emitLen]);
                    _pending = _pending[emitLen..];
                }
                break;
            }

            return output.ToString();
        }

        public string Flush()
        {
            if (_insideThink || string.IsNullOrEmpty(_pending))
            {
                _pending = string.Empty;
                return string.Empty;
            }
            var rest = _pending;
            _pending = string.Empty;
            return rest;
        }

        private static int FindTrailingPartialTagLength(string text, string tag)
        {
            int maxCheck = Math.Min(text.Length, tag.Length - 1);
            for (int len = maxCheck; len >= 1; len--)
            {
                if (text.EndsWith(tag[..len], StringComparison.OrdinalIgnoreCase))
                    return len;
            }
            return 0;
        }
    }

    private async Task<string?> ResolveAvailableOllamaModelAsync(string baseUrl, string preferredModel, CancellationToken ct = default)
    {
        var cacheKey = $"{baseUrl}::{preferredModel}";
        if (_cachedModelKey == cacheKey && DateTime.UtcNow < _cachedModelExpiry)
            return _cachedModelName;

        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(TimeSpan.FromSeconds(2));
            using var response = await _httpClient.GetAsync($"{baseUrl}/api/tags", cts.Token);
            if (!response.IsSuccessStatusCode)
            {
                _cachedModelKey = cacheKey;
                _cachedModelName = null;
                _cachedModelExpiry = DateTime.UtcNow.AddMinutes(2);
                return null;
            }

            var json = await response.Content.ReadAsStringAsync(cts.Token);
            using var doc = JsonDocument.Parse(json);

            if (!doc.RootElement.TryGetProperty("models", out var modelsArr) || modelsArr.GetArrayLength() == 0)
                return null;

            var installedModels = new List<string>();
            foreach (var item in modelsArr.EnumerateArray())
            {
                if (item.TryGetProperty("name", out var nameElem))
                {
                    var name = nameElem.GetString();
                    if (!string.IsNullOrWhiteSpace(name) && !name.Contains("embed", StringComparison.OrdinalIgnoreCase))
                        installedModels.Add(name);
                }
            }

            if (installedModels.Count == 0) return null;

            var exactOrPrefixMatch = installedModels.FirstOrDefault(m =>
                m.Equals(preferredModel, StringComparison.OrdinalIgnoreCase) ||
                m.StartsWith(preferredModel + ":", StringComparison.OrdinalIgnoreCase));

            var resolved = exactOrPrefixMatch
                ?? installedModels.FirstOrDefault(m => m.Contains(":4b", StringComparison.OrdinalIgnoreCase))
                ?? installedModels.FirstOrDefault(m => m.Contains(":3b", StringComparison.OrdinalIgnoreCase))
                ?? installedModels[0];

            _cachedModelKey = cacheKey;
            _cachedModelName = resolved;
            _cachedModelExpiry = DateTime.UtcNow.AddMinutes(2);
            _logger.LogInformation("Ollama aktif! Model terpilih: {Model}", resolved);
            return resolved;
        }
        catch
        {
            _cachedModelKey = cacheKey;
            _cachedModelName = null;
            _cachedModelExpiry = DateTime.UtcNow.AddMinutes(2);
            return null;
        }
    }

    private List<object> BuildStandardMessages(string systemPrompt, string userMessage, IEnumerable<ChatTurnDto>? history)
    {
        var messages = new List<object>
        {
            new { role = "system", content = systemPrompt }
        };

        if (history != null)
        {
            foreach (var turn in history.TakeLast(10))
            {
                if (string.IsNullOrWhiteSpace(turn.Content)) continue;
                messages.Add(new
                {
                    role = turn.Role == "user" ? "user" : "assistant",
                    content = turn.Content
                });
            }
        }

        messages.Add(new { role = "user", content = userMessage });
        return messages;
    }

    private List<object> BuildGeminiContents(string userMessage, IEnumerable<ChatTurnDto>? history)
    {
        var contents = new List<object>();
        if (history != null)
        {
            string? lastRole = null;
            foreach (var turn in history.TakeLast(10))
            {
                if (string.IsNullOrWhiteSpace(turn.Content)) continue;
                var mappedRole = turn.Role == "user" ? "user" : "model";
                if (contents.Count == 0 && mappedRole != "user") continue;
                if (mappedRole == lastRole) continue;

                contents.Add(new { role = mappedRole, parts = new[] { new { text = turn.Content } } });
                lastRole = mappedRole;
            }
            if (lastRole == "user" && contents.Count > 0)
                contents.RemoveAt(contents.Count - 1);
        }

        contents.Add(new { role = "user", parts = new[] { new { text = userMessage } } });
        return contents;
    }

    public async Task<float[]> GenerateEmbeddingAsync(string text)
    {
        var apiKeys = GetValidGeminiApiKeys();
        if (apiKeys.Count == 0 || string.IsNullOrWhiteSpace(text))
            return Array.Empty<float>();

        var cleanText = text.Trim();
        if (_embeddingCache.TryGetValue(cleanText, out var cachedVector))
            return cachedVector;

        var embeddingModel = _configuration["Gemini:EmbeddingModel"]?.Trim() ?? "gemini-embedding-001";

        foreach (var apiKey in apiKeys)
        {
            if (!IsSlotAvailable(apiKey, embeddingModel)) continue;

            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(8));
                var url = $"https://generativelanguage.googleapis.com/v1beta/models/{embeddingModel}:embedContent?key={apiKey}";

                var requestBody = new
                {
                    model = $"models/{embeddingModel}",
                    content = new { parts = new[] { new { text = cleanText } } },
                    outputDimensionality = TargetVectorDimension
                };

                using var request = new HttpRequestMessage(HttpMethod.Post, url)
                {
                    Content = new StringContent(JsonSerializer.Serialize(requestBody), Encoding.UTF8, "application/json")
                };

                using var response = await _httpClient.SendAsync(request, cts.Token);
                if (!response.IsSuccessStatusCode)
                {
                    var code = (int)response.StatusCode;
                    if (code == 429 || code == 401 || code == 403)
                        MarkSlotCooldown(apiKey, embeddingModel, code == 429 ? 300 : 600);
                    continue;
                }

                var jsonString = await response.Content.ReadAsStringAsync(cts.Token);
                using var doc = JsonDocument.Parse(jsonString);

                if (doc.RootElement.TryGetProperty("embedding", out var embeddingElem) &&
                    embeddingElem.TryGetProperty("values", out var valuesElem))
                {
                    var rawValues = valuesElem.EnumerateArray().Select(e => e.GetSingle()).ToArray();
                    var normalized = NormalizeAndFitDimension(rawValues);
                    if (normalized.Length == TargetVectorDimension)
                    {
                        if (_embeddingCache.Count >= MaxEmbeddingCacheEntries)
                            _embeddingCache.Clear();
                        _embeddingCache[cleanText] = normalized;
                    }
                    return normalized;
                }
            }
            catch { }
        }

        return Array.Empty<float>();
    }

    private async IAsyncEnumerable<string> StreamGeminiAsync(
        string systemPrompt,
        string userMessage,
        IEnumerable<ChatTurnDto>? history,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var apiKeys = GetValidGeminiApiKeys();
        if (apiKeys.Count == 0) yield break;

        var candidateModels = GetCandidateGeminiModels();
        var contents = BuildGeminiContents(userMessage, history);
        int startKeyIdx = Math.Abs(Interlocked.Increment(ref _roundRobinIndex));

        foreach (var modelName in candidateModels)
        {
            var genConfig = new Dictionary<string, object>
            {
                ["temperature"] = 0.45,
                ["topP"] = 0.9,
                ["maxOutputTokens"] = 8192
            };

            if ((modelName.Contains("2.5", StringComparison.OrdinalIgnoreCase) ||
                modelName.Contains("3.", StringComparison.OrdinalIgnoreCase)) &&
                !modelName.Contains("lite", StringComparison.OrdinalIgnoreCase))
            {
                genConfig["thinkingConfig"] = new { thinkingBudget = 0 };
            }

            var payload = JsonSerializer.Serialize(new
            {
                system_instruction = new { parts = new[] { new { text = systemPrompt } } },
                contents,
                generationConfig = genConfig
            });

            for (int k = 0; k < apiKeys.Count; k++)
            {
                var apiKey = apiKeys[(startKeyIdx + k) % apiKeys.Count];
                if (!IsSlotAvailable(apiKey, modelName)) continue;

                var url = $"https://generativelanguage.googleapis.com/v1beta/models/{modelName}:streamGenerateContent?alt=sse&key={apiKey}";
                HttpResponseMessage? response = null;

                try
                {
                    using var headerCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                    headerCts.CancelAfter(TimeSpan.FromSeconds(20));

                    using var req = new HttpRequestMessage(HttpMethod.Post, url)
                    {
                        Content = new StringContent(payload, Encoding.UTF8, "application/json")
                    };

                    response = await _httpClient.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, headerCts.Token);
                    if (!response.IsSuccessStatusCode)
                    {
                        var statusCode = (int)response.StatusCode;
                        var errBody = await response.Content.ReadAsStringAsync(cancellationToken);
                        _logger.LogWarning(
                            "Gemini stream ({Model}, Key {Key}) merespons {Status}: {Err}. Beralih ke fallback...",
                            modelName, MaskKey(apiKey), response.StatusCode, errBody);

                        MarkSlotCooldown(apiKey, modelName, statusCode switch
                        {
                            429 => 300,
                            400 or 401 or 403 or 404 => 1800,
                            _ => 45
                        });

                        response.Dispose();
                        response = null;
                        continue;
                    }
                }
                catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
                {
                    _logger.LogWarning(
                        "Gemini stream ({Model}, Key {Key}) gagal/timeout ({Msg}). Mencoba fallback...",
                        modelName, MaskKey(apiKey), ex.Message);
                    MarkSlotCooldown(apiKey, modelName, 45);
                    response?.Dispose();
                    response = null;
                    continue;
                }

                bool yieldedAny = false;
                try
                {
                    await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
                    using var reader = new StreamReader(stream);

                    while (!reader.EndOfStream && !cancellationToken.IsCancellationRequested)
                    {
                        var line = await reader.ReadLineAsync(cancellationToken);
                        if (string.IsNullOrWhiteSpace(line) || !line.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
                            continue;

                        var data = line[5..].Trim();
                        if (string.IsNullOrEmpty(data) || data == "[DONE]") continue;

                        List<string>? chunks = null;
                        try
                        {
                            using var doc = JsonDocument.Parse(data);
                            if (doc.RootElement.TryGetProperty("candidates", out var cands) &&
                                cands.GetArrayLength() > 0 &&
                                cands[0].TryGetProperty("content", out var contentObj) &&
                                contentObj.TryGetProperty("parts", out var partsArr))
                            {
                                foreach (var part in partsArr.EnumerateArray())
                                {
                                    if (part.TryGetProperty("thought", out var thoughtElem) &&
                                        thoughtElem.ValueKind == JsonValueKind.True)
                                    {
                                        continue;
                                    }

                                    if (part.TryGetProperty("text", out var textElem))
                                    {
                                        var txt = textElem.GetString();
                                        if (!string.IsNullOrEmpty(txt))
                                        {
                                            chunks ??= new List<string>();
                                            chunks.Add(txt);
                                        }
                                    }
                                }
                            }
                        }
                        catch
                        {
                            continue;
                        }

                        if (chunks != null)
                        {
                            foreach (var c in chunks)
                            {
                                yieldedAny = true;
                                yield return c;
                            }
                        }
                    }
                }
                finally
                {
                    response.Dispose();
                }

                if (yieldedAny)
                {
                    _logger.LogInformation("Streaming selesai via Gemini ({Model}, Key {Key}).", modelName, MaskKey(apiKey));
                    yield break;
                }
            }
        }
    }

    private sealed class CloudProviderEntry
    {
        public string Name { get; set; } = "";
        public string BaseUrl { get; set; } = "";
        public string ApiKey { get; set; } = "";
        public string ChatModel { get; set; } = "";
    }

    private List<CloudProviderEntry> GetConfiguredCloudProviders()
    {
        var list = _configuration.GetSection("CloudProviders").Get<List<CloudProviderEntry>>() ?? new();

        var legacyKey = _configuration["CloudLlm:ApiKey"]?.Trim();
        if (!IsPlaceholderKey(legacyKey))
        {
            list.Add(new CloudProviderEntry
            {
                Name = "CloudLlm-Legacy",
                BaseUrl = _configuration["CloudLlm:BaseUrl"]?.Trim() ?? "https://openrouter.ai/api/v1",
                ApiKey = legacyKey!,
                ChatModel = _configuration["CloudLlm:ChatModel"]?.Trim() ?? "openrouter/free"
            });
        }

        // Otomatis lewati provider dengan API key placeholder ("sk-TEMPEL_KEY_...") agar tidak membuang latensi 401
        return list
            .Where(p => !string.IsNullOrWhiteSpace(p.BaseUrl) &&
                        !IsPlaceholderKey(p.ApiKey) &&
                        !string.IsNullOrWhiteSpace(p.ChatModel))
            .ToList();
    }

    private async IAsyncEnumerable<string> StreamCloudLlmAsync(
        string systemPrompt,
        string userMessage,
        IEnumerable<ChatTurnDto>? history,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var providers = GetConfiguredCloudProviders();
        if (providers.Count == 0) yield break;

        foreach (var provider in providers)
        {
            var providerName = string.IsNullOrWhiteSpace(provider.Name) ? provider.ChatModel : provider.Name;
            var baseUrl = provider.BaseUrl.Trim().TrimEnd('/');
            var model = provider.ChatModel.Trim();
            var apiKey = provider.ApiKey.Trim();

            if (TryGetCooldownRemaining(apiKey, $"{baseUrl}::{model}", out var remainSec))
            {
                _logger.LogWarning("Melewati provider {Name} ({Model}) karena masih cooldown {Sec} detik lagi.", providerName, model, remainSec);
                continue;
            }

            var payloadDict = new Dictionary<string, object>
            {
                ["model"] = model,
                ["messages"] = BuildStandardMessages(systemPrompt, userMessage, history),
                ["stream"] = true,
                ["temperature"] = 0.45,
                ["top_p"] = 0.9,
                ["max_tokens"] = 4096
            };

            if (baseUrl.Contains("openrouter.ai", StringComparison.OrdinalIgnoreCase))
                payloadDict["reasoning"] = new { effort = "low", exclude = true };
            else if (baseUrl.Contains("deepseek.com", StringComparison.OrdinalIgnoreCase))
                payloadDict["thinking"] = new { type = "disabled" };
            else if (baseUrl.Contains("aliyuncs.com", StringComparison.OrdinalIgnoreCase))
                payloadDict["enable_thinking"] = false;

            var payload = JsonSerializer.Serialize(payloadDict);
            HttpResponseMessage? response = null;

            try
            {
                using var headerCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                headerCts.CancelAfter(TimeSpan.FromSeconds(20));

                using var req = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/chat/completions")
                {
                    Content = new StringContent(payload, Encoding.UTF8, "application/json")
                };
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);

                if (baseUrl.Contains("openrouter.ai", StringComparison.OrdinalIgnoreCase))
                {
                    req.Headers.TryAddWithoutValidation("HTTP-Referer", "https://jakhome.id");
                    req.Headers.TryAddWithoutValidation("X-Title", "JakUrban AI");
                }

                response = await _httpClient.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, headerCts.Token);
                if (!response.IsSuccessStatusCode)
                {
                    var code = (int)response.StatusCode;
                    var errBody = await response.Content.ReadAsStringAsync(cancellationToken);
                    _logger.LogWarning("Provider {Name} ({Model}) merespons {Status}: {Err}", providerName, model, response.StatusCode, errBody);

                    MarkSlotCooldown(apiKey, $"{baseUrl}::{model}", code switch
                    {
                        429 => 20,
                        401 or 402 or 403 or 404 => 1800,
                        _ => 10
                    });

                    response.Dispose();
                    response = null;
                    continue;
                }
            }
            catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
            {
                _logger.LogWarning("Provider {Name} ({Model}) gagal/timeout ({Msg}). Lanjut vendor berikutnya...", providerName, model, ex.Message);
                MarkSlotCooldown(apiKey, $"{baseUrl}::{model}", 45);
                response?.Dispose();
                response = null;
                continue;
            }

            var thinkFilter = new ThinkTagStreamFilter();
            bool yieldedAny = false;
            int reasoningChunks = 0;
            string? finishReason = null;
            string? streamError = null;
            try
            {
                await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
                using var reader = new StreamReader(stream);

                while (!reader.EndOfStream && !cancellationToken.IsCancellationRequested)
                {
                    var line = await reader.ReadLineAsync(cancellationToken);
                    if (string.IsNullOrWhiteSpace(line) || !line.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
                        continue;

                    var data = line[5..].Trim();
                    if (data == "[DONE]") break;

                    string? chunk = null;
                    try
                    {
                        using var doc = JsonDocument.Parse(data);
                        if (doc.RootElement.TryGetProperty("error", out var errElem))
                        {
                            streamError = errElem.ToString();
                            break;
                        }

                        if (doc.RootElement.TryGetProperty("choices", out var choices) &&
                            choices.GetArrayLength() > 0)
                        {
                            var choice0 = choices[0];
                            if (choice0.TryGetProperty("finish_reason", out var frElem) &&
                                frElem.ValueKind == JsonValueKind.String)
                            {
                                finishReason = frElem.GetString();
                            }

                            if (choice0.TryGetProperty("delta", out var delta))
                            {
                                if (delta.TryGetProperty("content", out var contentElem) &&
                                    contentElem.ValueKind == JsonValueKind.String)
                                {
                                    chunk = contentElem.GetString();
                                }
                                else if (delta.TryGetProperty("reasoning", out _) ||
                                         delta.TryGetProperty("reasoning_content", out _))
                                {
                                    reasoningChunks++;
                                }
                            }
                        }
                    }
                    catch { continue; }

                    if (!string.IsNullOrEmpty(chunk))
                    {
                        var cleanChunk = thinkFilter.Process(chunk);
                        if (!string.IsNullOrEmpty(cleanChunk))
                        {
                            yieldedAny = true;
                            yield return cleanChunk;
                        }
                    }
                }

                var tail = thinkFilter.Flush();
                if (!string.IsNullOrEmpty(tail))
                {
                    yieldedAny = true;
                    yield return tail;
                }
            }
            finally
            {
                response.Dispose();
            }

            if (yieldedAny)
            {
                _logger.LogInformation("Streaming selesai via {Name} ({Model}).", providerName, model);
                yield break;
            }

            _logger.LogWarning(
                "Provider {Name} ({Model}) merespons 200 OK tetapi 0 token konten (finish_reason={Reason}, reasoningChunks={RChunks}, error={Err}). Beralih ke fallback...",
                providerName, model, finishReason ?? "none", reasoningChunks, streamError ?? "none");
        }
    }

    private async IAsyncEnumerable<string> StreamOllamaAsync(
        string systemPrompt,
        string userMessage,
        IEnumerable<ChatTurnDto>? history,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var ollamaBaseUrl = GetOllamaBaseUrl();
        var configuredOllamaModel = _configuration["Ollama:ChatModel"]?.Trim() ?? "qwen3.5:4b";
        var keepAlive = _configuration["Ollama:KeepAlive"]?.Trim() ?? "30m";
        var numCtx = GetOllamaNumCtx();

        var activeOllamaModel = await ResolveAvailableOllamaModelAsync(ollamaBaseUrl, configuredOllamaModel, cancellationToken);
        if (string.IsNullOrWhiteSpace(activeOllamaModel)) yield break;

        var payloadDict = new Dictionary<string, object>
        {
            ["model"] = activeOllamaModel,
            ["messages"] = BuildStandardMessages(systemPrompt, userMessage, history),
            ["stream"] = true,
            ["keep_alive"] = keepAlive,
            ["options"] = new
            {
                temperature = 0.45,
                top_p = 0.9,
                repeat_penalty = 1.15,
                repeat_last_n = 64,
                num_ctx = numCtx,
                num_predict = 1024
            }
        };

        if (activeOllamaModel.Contains("qwen3", StringComparison.OrdinalIgnoreCase) ||
            activeOllamaModel.Contains("gemma4", StringComparison.OrdinalIgnoreCase))
        {
            payloadDict["think"] = false;
        }

        HttpResponseMessage? response = null;
        try
        {
            using var headerCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            headerCts.CancelAfter(TimeSpan.FromSeconds(30));

            using var request = new HttpRequestMessage(HttpMethod.Post, $"{ollamaBaseUrl}/api/chat")
            {
                Content = new StringContent(JsonSerializer.Serialize(payloadDict), Encoding.UTF8, "application/json")
            };

            response = await _httpClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, headerCts.Token);
            if (!response.IsSuccessStatusCode)
            {
                response.Dispose();
                yield break;
            }
        }
        catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning("Koneksi stream Ollama gagal: {Msg}", ex.Message);
            response?.Dispose();
            yield break;
        }

        var thinkFilter = new ThinkTagStreamFilter();
        try
        {
            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var reader = new StreamReader(stream);

            while (!reader.EndOfStream && !cancellationToken.IsCancellationRequested)
            {
                var line = await reader.ReadLineAsync(cancellationToken);
                if (string.IsNullOrWhiteSpace(line)) continue;

                string? chunk = null;
                bool isDone = false;

                try
                {
                    using var doc = JsonDocument.Parse(line);
                    if (doc.RootElement.TryGetProperty("done", out var doneElem) && doneElem.ValueKind == JsonValueKind.True)
                        isDone = true;

                    if (doc.RootElement.TryGetProperty("message", out var msgElem) &&
                        msgElem.TryGetProperty("content", out var contentElem))
                    {
                        chunk = contentElem.GetString();
                    }
                }
                catch { continue; }

                if (!string.IsNullOrEmpty(chunk))
                {
                    var cleanChunk = thinkFilter.Process(chunk);
                    if (!string.IsNullOrEmpty(cleanChunk))
                        yield return cleanChunk;
                }

                if (isDone) break;
            }

            var tail = thinkFilter.Flush();
            if (!string.IsNullOrEmpty(tail))
                yield return tail;
        }
        finally
        {
            response.Dispose();
        }
    }

    public async IAsyncEnumerable<string> StreamChatCompletionAsync(
        string systemPrompt,
        string userMessage,
        IEnumerable<ChatTurnDto>? history = null,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        bool yieldedAny = false;
        bool triedGemini = false;
        bool triedCloud = false;

        if (PreferGemini())
        {
            triedGemini = true;
            await foreach (var token in StreamGeminiAsync(systemPrompt, userMessage, history, cancellationToken))
            {
                yieldedAny = true;
                yield return token;
            }
            if (yieldedAny) yield break;
        }

        if (PreferCloudLlm())
        {
            triedCloud = true;
            await foreach (var token in StreamCloudLlmAsync(systemPrompt, userMessage, history, cancellationToken))
            {
                yieldedAny = true;
                yield return token;
            }
            if (yieldedAny) yield break;

            // Jika CloudLlm gagal, langsung coba Gemini Cloud sebelum Ollama lokal yang lebih lambat
            if (!triedGemini)
            {
                triedGemini = true;
                await foreach (var token in StreamGeminiAsync(systemPrompt, userMessage, history, cancellationToken))
                {
                    yieldedAny = true;
                    yield return token;
                }
                if (yieldedAny) yield break;
            }
        }

        await foreach (var token in StreamOllamaAsync(systemPrompt, userMessage, history, cancellationToken))
        {
            yieldedAny = true;
            yield return token;
        }
        if (yieldedAny) yield break;

        if (!triedGemini)
        {
            await foreach (var token in StreamGeminiAsync(systemPrompt, userMessage, history, cancellationToken))
            {
                yieldedAny = true;
                yield return token;
            }
            if (yieldedAny) yield break;
        }

        if (!triedCloud)
        {
            await foreach (var token in StreamCloudLlmAsync(systemPrompt, userMessage, history, cancellationToken))
            {
                yieldedAny = true;
                yield return token;
            }
        }
    }

    public async Task<string?> GenerateChatCompletionAsync(
        string systemPrompt,
        string userMessage,
        IEnumerable<ChatTurnDto>? history = null)
    {
        var sb = new StringBuilder();
        await foreach (var token in StreamChatCompletionAsync(systemPrompt, userMessage, history))
        {
            sb.Append(token);
        }

        var result = sb.ToString().Trim();
        return string.IsNullOrWhiteSpace(result) ? null : CleanLlmOutput(result);
    }
}