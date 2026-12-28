using System.Security.Cryptography;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

public sealed record RecoveryEffectiveStateEvidence(
    bool IsVerified,
    string EvidenceSource,
    string? BlockingReason)
{
    public static RecoveryEffectiveStateEvidence Unsupported(string reason) =>
        new(false, "unavailable", reason);
}


public sealed record RecoveryRestoreRequest(
    string TransactionId,
    string DeviceId,
    string SessionId,
    string BaselineSnapshotJson,
    string ExpectedBaselineSha256);

public sealed record RecoveryRestoreResult(
    bool RestoredAndVerified,
    IReadOnlyList<string> RestoredAdapters);

/// <summary>
/// Safe orchestration core for restoring a captured baseline.
/// Concrete Windows adapters are registered in the host, but this executor is not
/// wired into the signed release dispatcher and therefore does not execute releases.
/// Every pending adapter must pass a read-only live-state preflight before any restore begins.
/// </summary>
public sealed class RecoveryTransactionRestoreExecutor
{
    private static readonly HashSet<string> AllowedAdapters = new(StringComparer.Ordinal)
    {
        "AssignedAccess",
        "KeyboardFilter"
    };

    private readonly IReadOnlyDictionary<string, IRecoveryPolicyRestoreAdapter> _adapters;
    private readonly IProtectedRecoveryTransactionStore _transactionStore;

    public RecoveryTransactionRestoreExecutor(
        IEnumerable<IRecoveryPolicyRestoreAdapter> adapters,
        IProtectedRecoveryTransactionStore transactionStore)
    {
        _transactionStore = transactionStore ?? throw new ArgumentNullException(nameof(transactionStore));
        var map = new Dictionary<string, IRecoveryPolicyRestoreAdapter>(StringComparer.Ordinal);
        foreach (var adapter in adapters)
        {
            if (!AllowedAdapters.Contains(adapter.AdapterId))
                throw new InvalidOperationException($"Unsupported recovery adapter '{adapter.AdapterId}'.");
            if (!map.TryAdd(adapter.AdapterId, adapter))
                throw new InvalidOperationException($"Duplicate recovery adapter '{adapter.AdapterId}'.");
        }
        _adapters = map;
    }

    public async Task<RecoveryRestoreResult> RestoreAsync(
        RecoveryRestoreRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (string.IsNullOrWhiteSpace(request.TransactionId) ||
            string.IsNullOrWhiteSpace(request.DeviceId) ||
            string.IsNullOrWhiteSpace(request.SessionId))
            throw new InvalidDataException("Transaction, device, and session identity are required.");

        byte[] snapshotBytes;
        try { snapshotBytes = System.Text.Encoding.UTF8.GetBytes(request.BaselineSnapshotJson); }
        catch (Exception ex) { throw new InvalidDataException("Baseline snapshot encoding is invalid.", ex); }

        var actualHash = Convert.ToHexString(SHA256.HashData(snapshotBytes)).ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(request.ExpectedBaselineSha256) ||
            request.ExpectedBaselineSha256.Length != 64 ||
            !CryptographicOperations.FixedTimeEquals(
                Convert.FromHexString(actualHash),
                TryDecodeHash(request.ExpectedBaselineSha256)))
            throw new InvalidDataException("Baseline snapshot hash does not match the trusted manifest.");

        using var document = JsonDocument.Parse(snapshotBytes, new JsonDocumentOptions
        {
            AllowTrailingCommas = false,
            CommentHandling = JsonCommentHandling.Disallow,
            MaxDepth = 16
        });
        var root = document.RootElement;
        RequireObject(root, "baseline");
        EnsureOnly(root, "schemaVersion", "transactionId", "deviceId", "sessionId", "capturedAtUtc", "adapters");

        if (root.GetProperty("schemaVersion").GetInt32() != 1 ||
            !Matches(root, "transactionId", request.TransactionId) ||
            !Matches(root, "deviceId", request.DeviceId) ||
            !Matches(root, "sessionId", request.SessionId))
            throw new InvalidDataException("Baseline identity does not match the active recovery transaction.");

        if (!root.TryGetProperty("capturedAtUtc", out var captured) ||
            captured.ValueKind != JsonValueKind.String ||
            !DateTimeOffset.TryParse(captured.GetString(), out var capturedAt) ||
            capturedAt.Offset != TimeSpan.Zero)
            throw new InvalidDataException("Baseline capture timestamp must be a valid UTC timestamp.");

        if (!root.TryGetProperty("adapters", out var adapterArray) ||
            adapterArray.ValueKind != JsonValueKind.Array ||
            adapterArray.GetArrayLength() != 2)
            throw new InvalidDataException("Baseline must contain exactly both approved adapter snapshots.");

        var snapshots = new List<(string Id, JsonElement State)>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in adapterArray.EnumerateArray())
        {
            RequireObject(item, "adapter snapshot");
            EnsureOnly(item, "adapter", "originalState");
            var id = item.GetProperty("adapter").GetString();
            if (id is null || !AllowedAdapters.Contains(id) || !seen.Add(id))
                throw new InvalidDataException("Baseline contains an unknown or duplicate adapter.");
            if (!item.TryGetProperty("originalState", out var state) ||
                state.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null)
                throw new InvalidDataException($"Baseline state for {id} is missing.");
            RecoveryBaselineStateValidator.Validate(id, state);
            snapshots.Add((id, state.Clone()));
        }

        if (!seen.SetEquals(AllowedAdapters))
            throw new InvalidDataException("Baseline must contain exactly AssignedAccess and KeyboardFilter snapshots.");

        // Resolve every required adapter before the first mutation. A missing second
        // adapter must never leave the first adapter partially restored.
        var restorePlan = new List<(IRecoveryPolicyRestoreAdapter Adapter, JsonElement State)>();
        foreach (var snapshot in snapshots.AsEnumerable().Reverse())
        {
            if (!_adapters.TryGetValue(snapshot.Id, out var adapter))
                throw new InvalidOperationException($"No trusted restore adapter is installed for {snapshot.Id}.");
            restorePlan.Add((adapter, snapshot.State));
        }

        // Reconcile durable progress before touching Windows. A crash after RestoreStarted
        // is retried through the adapter's idempotent restore contract; a crash after
        // RestoreCompleted resumes at verification; a verified adapter is never replayed.
        var progress = await _transactionStore.ReadAdapterProgressAsync(
            request.TransactionId, cancellationToken);
        var latestStage = ValidateProgressChain(request.TransactionId, progress);

        // Preflight every adapter that still needs work before the first new mutation.
        // A durably verified adapter is already complete and must not be compared with
        // the lockdown state on restart. For RestoreStarted, the adapter must recognize
        // only the exact lockdown state or the exact captured baseline (crash mid-restore).
        // Any third state is treated as an administrator change and blocks all mutations.
        foreach (var step in restorePlan)
        {
            latestStage.TryGetValue(step.Adapter.AdapterId, out var stage);
            if (stage == "VerificationPassed") continue;
            cancellationToken.ThrowIfCancellationRequested();
            var safeToContinue = await step.Adapter.IsSafeToContinueRestoreAsync(
                step.State, stage == "RestoreStarted", cancellationToken);
            if (!safeToContinue)
                throw new InvalidOperationException(
                    $"Current Windows state for {step.Adapter.AdapterId} is neither the verified ExamGuard lockdown state nor a safe interrupted-restore state. No restore was started; administrator review is required.");
        }

        var restored = new List<string>();
        foreach (var step in restorePlan)
        {
            cancellationToken.ThrowIfCancellationRequested();
            latestStage.TryGetValue(step.Adapter.AdapterId, out var stage);

            if (stage == "VerificationPassed")
            {
                restored.Add(step.Adapter.AdapterId);
                continue;
            }
            if (stage is "RestoreFailed" or "VerificationFailed")
                throw new InvalidOperationException(
                    $"Recovery for {step.Adapter.AdapterId} has terminal failed progress and requires administrator review.");

            if (stage is null)
            {
                // Persist intent before touching Windows. If this write fails, no adapter
                // mutation is allowed to begin.
                await _transactionStore.RecordAdapterProgressAsync(
                    request.TransactionId, step.Adapter.AdapterId, "RestoreStarted", cancellationToken);
                stage = "RestoreStarted";
            }

            if (stage == "RestoreStarted")
            {
                try
                {
                    await step.Adapter.RestoreBaselineAsync(step.State, cancellationToken);
                }
                catch (Exception restoreError)
                {
                    try
                    {
                        await _transactionStore.RecordAdapterProgressAsync(
                            request.TransactionId, step.Adapter.AdapterId, "RestoreFailed", CancellationToken.None);
                    }
                    catch (Exception journalError)
                    {
                        throw new AggregateException(
                            $"Restore failed for {step.Adapter.AdapterId}, and its failure could not be journaled.",
                            restoreError, journalError);
                    }
                    throw;
                }

                // If this write fails, the durable stage remains RestoreStarted. The next
                // service run safely repeats the idempotent adapter operation.
                await _transactionStore.RecordAdapterProgressAsync(
                    request.TransactionId, step.Adapter.AdapterId, "RestoreCompleted", cancellationToken);
                stage = "RestoreCompleted";
            }

            if (stage != "RestoreCompleted")
                throw new InvalidDataException($"Unsupported recovery progress stage '{stage}' for {step.Adapter.AdapterId}.");

            bool verified;
            try
            {
                verified = await step.Adapter.VerifyBaselineAsync(step.State, cancellationToken);
            }
            catch (Exception verificationError)
            {
                try
                {
                    await _transactionStore.RecordAdapterProgressAsync(
                        request.TransactionId, step.Adapter.AdapterId, "VerificationFailed", CancellationToken.None);
                }
                catch (Exception journalError)
                {
                    throw new AggregateException(
                        $"Verification failed for {step.Adapter.AdapterId}, and its failure could not be journaled.",
                        verificationError, journalError);
                }
                throw;
            }

            if (!verified)
            {
                await _transactionStore.RecordAdapterProgressAsync(
                    request.TransactionId, step.Adapter.AdapterId, "VerificationFailed", CancellationToken.None);
                throw new InvalidOperationException($"Baseline verification failed for {step.Adapter.AdapterId}.");
            }

            await _transactionStore.RecordAdapterProgressAsync(
                request.TransactionId, step.Adapter.AdapterId, "VerificationPassed", cancellationToken);
            restored.Add(step.Adapter.AdapterId);
        }

        return new RecoveryRestoreResult(true, restored);
    }

    private static Dictionary<string, string> ValidateProgressChain(
        string transactionId, IReadOnlyList<RecoveryAdapterProgressEntry> progress)
    {
        ArgumentNullException.ThrowIfNull(progress);
        var latestStage = new Dictionary<string, string>(StringComparer.Ordinal);
        var expectedSequence = 1L;
        var previousHash = new string('0', 64);
        foreach (var entry in progress)
        {
            if (entry.TransactionId != transactionId ||
                !AllowedAdapters.Contains(entry.AdapterId) ||
                entry.Sequence != expectedSequence++ ||
                entry.Stage is not ("RestoreStarted" or "RestoreCompleted" or "RestoreFailed" or "VerificationPassed" or "VerificationFailed") ||
                !DateTimeOffset.TryParse(entry.RecordedAtUtc, System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.RoundtripKind, out var recordedAt) ||
                recordedAt.Offset != TimeSpan.Zero ||
                !string.Equals(entry.PreviousEntrySha256, previousHash, StringComparison.Ordinal) ||
                !IsSha256(entry.EntrySha256) ||
                !VerifyProgressEntryHash(entry))
                throw new InvalidDataException("Recovery progress identity, sequence, timestamp, or hash-chain integrity is invalid.");

            latestStage.TryGetValue(entry.AdapterId, out var previousStage);
            var validTransition = previousStage switch
            {
                null => entry.Stage == "RestoreStarted",
                "RestoreStarted" => entry.Stage is "RestoreCompleted" or "RestoreFailed",
                "RestoreCompleted" => entry.Stage is "VerificationPassed" or "VerificationFailed",
                _ => false
            };
            if (!validTransition)
                throw new InvalidDataException("Recovery progress contains an illegal adapter stage transition.");

            latestStage[entry.AdapterId] = entry.Stage;
            previousHash = entry.EntrySha256;
        }
        return latestStage;
    }

    private static bool VerifyProgressEntryHash(RecoveryAdapterProgressEntry entry)
    {
        var input = $"{entry.Sequence}\n{entry.TransactionId}\n{entry.AdapterId}\n{entry.Stage}\n{entry.RecordedAtUtc}\n{entry.PreviousEntrySha256}";
        var expected = SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(input));
        byte[] actual;
        try { actual = Convert.FromHexString(entry.EntrySha256); }
        catch (FormatException) { return false; }
        return actual.Length == expected.Length && CryptographicOperations.FixedTimeEquals(actual, expected);
    }

    private static bool IsSha256(string? value)
    {
        if (value is null || value.Length != 64) return false;
        try { return Convert.FromHexString(value).Length == 32; }
        catch (FormatException) { return false; }
    }

    private static byte[] TryDecodeHash(string value)
    {
        try { return Convert.FromHexString(value); }
        catch (FormatException ex) { throw new InvalidDataException("Expected baseline hash is not hexadecimal.", ex); }
    }

    private static bool Matches(JsonElement root, string property, string expected) =>
        root.TryGetProperty(property, out var value) &&
        value.ValueKind == JsonValueKind.String &&
        string.Equals(value.GetString(), expected, StringComparison.Ordinal);

    private static void RequireObject(JsonElement element, string name)
    {
        if (element.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException($"{name} must be an object.");
    }

    private static void EnsureOnly(JsonElement element, params string[] allowed)
    {
        var set = new HashSet<string>(allowed, StringComparer.Ordinal);
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var property in element.EnumerateObject())
        {
            if (!set.Contains(property.Name) || !seen.Add(property.Name))
                throw new InvalidDataException($"Unknown or duplicate property '{property.Name}'.");
        }
    }
}

public interface IRecoveryPolicyRestoreAdapter
{
    string AdapterId { get; }
    /// <summary>
    /// Must return true only when the live OS configuration still matches the exact
    /// lockdown values applied by ExamGuard for this transaction. A false/default result
    /// blocks the entire restore before any adapter is mutated.
    /// </summary>
    Task<bool> IsSafeToContinueRestoreAsync(
        JsonElement originalState, bool resumingInterruptedRestore, CancellationToken cancellationToken) =>
        Task.FromResult(false);

    /// <summary>Must be idempotent and restore only the supplied captured baseline.</summary>
    Task RestoreBaselineAsync(JsonElement originalState, CancellationToken cancellationToken);

    /// <summary>
    /// Reads back the adapter/provider configuration immediately after applying a restore.
    /// This is not proof that Windows has activated the configuration for the signed-in
    /// user or session; implementations must not describe provider read-back as effective state.
    /// </summary>
    Task<bool> VerifyBaselineAsync(JsonElement originalState, CancellationToken cancellationToken);

    /// <summary>
    /// Returns independently collected evidence about effective Windows behavior after the
    /// required reboot/sign-in boundary. The default is deliberately fail-closed. Provider
    /// read-back must never be represented as effective-state evidence.
    /// </summary>
    Task<RecoveryEffectiveStateEvidence> VerifyEffectiveStateWithEvidenceAsync(
        JsonElement originalState, CancellationToken cancellationToken) =>
        Task.FromResult(RecoveryEffectiveStateEvidence.Unsupported(
            "No adapter-specific effective Windows behavior check is implemented."));
}
