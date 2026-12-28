using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

public sealed record RecoveryEffectiveStateVerificationResult(
    string Status,
    string TransactionId,
    IReadOnlyList<string> VerifiedAdapters,
    IReadOnlyList<string> BlockingReasons);

/// <summary>
/// Read-only post-reboot verifier. It validates the protected baseline snapshot,
/// requires the post-reboot gate, and asks each installed adapter for a dedicated
/// effective-behavior verification. Provider configuration read-back alone is not
/// accepted. It never restores policy or changes the journal.
/// </summary>
public sealed class RecoveryEffectiveStateVerifier
{
    private static readonly string[] RequiredAdapters = ["AssignedAccess", "KeyboardFilter"];
    private readonly IReadOnlyDictionary<string, IRecoveryPolicyRestoreAdapter> _adapters;

    public RecoveryEffectiveStateVerifier(IEnumerable<IRecoveryPolicyRestoreAdapter> adapters)
    {
        ArgumentNullException.ThrowIfNull(adapters);
        var map = new Dictionary<string, IRecoveryPolicyRestoreAdapter>(StringComparer.Ordinal);
        foreach (var adapter in adapters)
        {
            if (!RequiredAdapters.Contains(adapter.AdapterId, StringComparer.Ordinal) ||
                !map.TryAdd(adapter.AdapterId, adapter))
                throw new InvalidOperationException("Recovery verification adapters are unknown or duplicated.");
        }
        _adapters = map;
    }

    public async Task<RecoveryEffectiveStateVerificationResult> VerifyAsync(
        RecoveryTransactionManifest manifest,
        IReadOnlyList<RecoveryTransactionJournalEntry> verifiedJournal,
        DateTimeOffset observedBootAtUtc,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(manifest);
        ArgumentNullException.ThrowIfNull(verifiedJournal);
        if (!Guid.TryParse(manifest.TransactionId, out _) ||
            string.IsNullOrWhiteSpace(manifest.DeviceId) ||
            !Guid.TryParse(manifest.SessionId, out _))
            throw new InvalidDataException("Recovery manifest identity is invalid.");

        var gate = RecoveryPostRebootVerificationGate.Evaluate(manifest, verifiedJournal, observedBootAtUtc);
        if (gate.Status != "ReadyForEffectiveStateVerification")
            return Blocked(manifest.TransactionId, gate.Status + ": " + gate.Detail);

        var states = ReadAndValidateBaseline(manifest);
        var reasons = new List<string>();
        var verified = new List<string>();

        foreach (var adapterId in RequiredAdapters)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (!_adapters.TryGetValue(adapterId, out var adapter))
            {
                reasons.Add(adapterId + " verification adapter is unavailable.");
                continue;
            }

            try
            {
                var evidence = await adapter.VerifyEffectiveStateWithEvidenceAsync(
                    states[adapterId], cancellationToken);
                if (evidence is null)
                    throw new InvalidDataException("Adapter returned no effective-state evidence.");

                if (evidence.IsVerified &&
                    !string.IsNullOrWhiteSpace(evidence.EvidenceSource) &&
                    !string.Equals(evidence.EvidenceSource, "provider-readback", StringComparison.OrdinalIgnoreCase) &&
                    string.IsNullOrWhiteSpace(evidence.BlockingReason))
                {
                    verified.Add(adapterId);
                }
                else
                {
                    var detail = string.IsNullOrWhiteSpace(evidence.BlockingReason)
                        ? "No independently verified runtime evidence was supplied."
                        : evidence.BlockingReason.Trim();
                    if (detail.Length > 300) detail = detail[..300];
                    reasons.Add(adapterId + " effective-state evidence unavailable: " + detail);
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                reasons.Add(adapterId + " effective-state verification failed (" + ex.GetType().Name + ").");
            }
        }

        if (reasons.Count != 0 || verified.Count != RequiredAdapters.Length)
            return new RecoveryEffectiveStateVerificationResult(
                "RecoveryRequired", manifest.TransactionId, verified, reasons);

        return new RecoveryEffectiveStateVerificationResult(
            "Verified", manifest.TransactionId, verified,
            Array.Empty<string>());
    }

    private static Dictionary<string, JsonElement> ReadAndValidateBaseline(RecoveryTransactionManifest manifest)
    {
        if (string.IsNullOrWhiteSpace(manifest.BaselineSnapshotJson) ||
            string.IsNullOrWhiteSpace(manifest.BaselineSha256) ||
            manifest.BaselineSha256.Length != 64)
            throw new InvalidDataException("Protected recovery baseline is missing or malformed.");

        byte[] expected;
        try { expected = Convert.FromHexString(manifest.BaselineSha256); }
        catch (FormatException ex) { throw new InvalidDataException("Protected baseline hash is malformed.", ex); }
        var bytes = Encoding.UTF8.GetBytes(manifest.BaselineSnapshotJson);
        if (expected.Length != 32 ||
            !CryptographicOperations.FixedTimeEquals(SHA256.HashData(bytes), expected))
            throw new InvalidDataException("Protected baseline snapshot hash verification failed.");

        using var document = JsonDocument.Parse(bytes, new JsonDocumentOptions
        {
            AllowTrailingCommas = false,
            CommentHandling = JsonCommentHandling.Disallow,
            MaxDepth = 16
        });
        var root = document.RootElement;
        RequireObject(root);
        RejectDuplicates(root);
        EnsureOnly(root, "schemaVersion", "transactionId", "deviceId", "sessionId", "capturedAtUtc", "adapters");

        if (!root.TryGetProperty("schemaVersion", out var version) ||
            version.ValueKind != JsonValueKind.Number || !version.TryGetInt32(out var schema) || schema != 1 ||
            !Matches(root, "transactionId", manifest.TransactionId) ||
            !Matches(root, "deviceId", manifest.DeviceId) ||
            !Matches(root, "sessionId", manifest.SessionId) ||
            !root.TryGetProperty("capturedAtUtc", out var captured) ||
            captured.ValueKind != JsonValueKind.String ||
            !DateTimeOffset.TryParse(captured.GetString(), out var capturedAt) ||
            capturedAt.Offset != TimeSpan.Zero)
            throw new InvalidDataException("Protected baseline schema, identity, or UTC timestamp is invalid.");

        if (!root.TryGetProperty("adapters", out var array) ||
            array.ValueKind != JsonValueKind.Array || array.GetArrayLength() != RequiredAdapters.Length)
            throw new InvalidDataException("Protected baseline must contain exactly both recovery adapters.");

        var result = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        foreach (var item in array.EnumerateArray())
        {
            RequireObject(item);
            RejectDuplicates(item);
            EnsureOnly(item, "adapter", "originalState");
            if (!item.TryGetProperty("adapter", out var idValue) ||
                idValue.ValueKind != JsonValueKind.String ||
                !item.TryGetProperty("originalState", out var state))
                throw new InvalidDataException("Protected adapter baseline is incomplete.");
            var id = idValue.GetString();
            if (id is null || !RequiredAdapters.Contains(id, StringComparer.Ordinal) ||
                !result.TryAdd(id, state.Clone()))
                throw new InvalidDataException("Protected baseline contains an unknown or duplicate adapter.");
            RecoveryBaselineStateValidator.Validate(id, state);
        }
        if (RequiredAdapters.Any(id => !result.ContainsKey(id)))
            throw new InvalidDataException("Protected baseline is missing a required adapter.");
        return result;
    }

    private static RecoveryEffectiveStateVerificationResult Blocked(string transactionId, string reason) =>
        new("RecoveryRequired", transactionId, Array.Empty<string>(), new[] { reason });

    private static bool Matches(JsonElement root, string name, string expected) =>
        root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String &&
        string.Equals(value.GetString(), expected, StringComparison.Ordinal);

    private static void RequireObject(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Protected baseline value must be an object.");
    }

    private static void EnsureOnly(JsonElement value, params string[] allowed)
    {
        var names = new HashSet<string>(allowed, StringComparer.Ordinal);
        foreach (var property in value.EnumerateObject())
            if (!names.Contains(property.Name))
                throw new InvalidDataException("Unknown protected baseline property '" + property.Name + "'.");
    }

    private static void RejectDuplicates(JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.Object)
        {
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var property in value.EnumerateObject())
            {
                if (!names.Add(property.Name))
                    throw new InvalidDataException("Duplicate protected baseline property '" + property.Name + "'.");
                RejectDuplicates(property.Value);
            }
        }
        else if (value.ValueKind == JsonValueKind.Array)
            foreach (var item in value.EnumerateArray()) RejectDuplicates(item);
    }
}
