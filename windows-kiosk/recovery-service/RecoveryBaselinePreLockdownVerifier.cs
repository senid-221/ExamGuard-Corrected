using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

public sealed record VerifiedRecoveryBaseline(
    string TransactionId,
    string DeviceId,
    string SessionId,
    DateTimeOffset CapturedAtUtc,
    JsonElement AssignedAccessState,
    JsonElement KeyboardFilterState,
    string BaselineSha256,
    string? AttemptId = null);

/// <summary>
/// Read-only gate for checking that the active transaction contains a complete,
/// identity-bound and hash-verified baseline before any future lockdown workflow.
/// It does not change the transaction journal or Windows policy.
/// </summary>
public sealed class RecoveryBaselinePreLockdownVerifier
{
    private readonly IProtectedRecoveryTransactionStore _store;

    public RecoveryBaselinePreLockdownVerifier(IProtectedRecoveryTransactionStore store) =>
        _store = store ?? throw new ArgumentNullException(nameof(store));

    public async Task<VerifiedRecoveryBaseline> VerifyActiveBaselineAsync(
        string expectedDeviceId,
        string expectedSessionId,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(expectedDeviceId) || expectedDeviceId.Length > 256 ||
            !Guid.TryParse(expectedSessionId, out _))
            throw new InvalidDataException("Expected device and session identity are invalid.");

        var manifest = await _store.ReadActiveAsync(cancellationToken)
            ?? throw new InvalidDataException("No active recovery transaction is available.");
        if (!string.Equals(manifest.DeviceId, expectedDeviceId, StringComparison.Ordinal) ||
            !string.Equals(manifest.SessionId, expectedSessionId, StringComparison.Ordinal))
            throw new InvalidDataException("Active baseline belongs to a different device or exam session.");

        var journal = await _store.ReadJournalAsync(manifest.TransactionId, cancellationToken);
        if (journal.Count != 1 || journal[0].State != "Captured" ||
            journal[0].Sequence != 1 || journal[0].TransactionId != manifest.TransactionId)
            throw new InvalidDataException("Baseline must have a verified, untouched Captured journal state before lockdown.");

        var snapshotBytes = Encoding.UTF8.GetBytes(manifest.BaselineSnapshotJson);
        var actualHash = SHA256.HashData(snapshotBytes);
        byte[] expectedHash;
        try { expectedHash = Convert.FromHexString(manifest.BaselineSha256); }
        catch (FormatException ex) { throw new InvalidDataException("Baseline manifest hash is malformed.", ex); }
        if (expectedHash.Length != 32 ||
            !CryptographicOperations.FixedTimeEquals(actualHash, expectedHash))
            throw new InvalidDataException("Baseline snapshot hash verification failed.");

        using var document = JsonDocument.Parse(snapshotBytes, new JsonDocumentOptions
        {
            AllowTrailingCommas = false,
            CommentHandling = JsonCommentHandling.Disallow,
            MaxDepth = 16
        });
        var root = document.RootElement;
        RequireObject(root, "baseline snapshot");
        RejectDuplicateProperties(root);
        if (manifest.SchemaVersion == 1)
            EnsureOnly(root, "schemaVersion", "transactionId", "deviceId", "sessionId", "capturedAtUtc", "adapters");
        else if (manifest.SchemaVersion == 2)
            EnsureOnly(root, "schemaVersion", "transactionId", "deviceId", "sessionId", "attemptId", "capturedAtUtc", "adapters");
        else
            throw new InvalidDataException("Baseline manifest schema version is not supported.");

        if (!root.TryGetProperty("schemaVersion", out var version) ||
            version.ValueKind != JsonValueKind.Number || !version.TryGetInt32(out var schemaVersion) ||
            schemaVersion != manifest.SchemaVersion ||
            !Matches(root, "transactionId", manifest.TransactionId) ||
            !Matches(root, "deviceId", manifest.DeviceId) ||
            !Matches(root, "sessionId", manifest.SessionId))
            throw new InvalidDataException("Baseline snapshot schema or identity does not match its protected manifest.");

        if (manifest.SchemaVersion == 1 && manifest.AttemptId is not null)
            throw new InvalidDataException("Legacy v1 manifests cannot contain an attempt binding.");
        if (manifest.SchemaVersion == 2 &&
            (string.IsNullOrWhiteSpace(manifest.AttemptId) ||
             !Guid.TryParse(manifest.AttemptId, out _) ||
             !Matches(root, "attemptId", manifest.AttemptId)))
            throw new InvalidDataException("Baseline attempt identity does not match its protected v2 manifest.");

        if (!root.TryGetProperty("capturedAtUtc", out var capturedElement) ||
            capturedElement.ValueKind != JsonValueKind.String ||
            !DateTimeOffset.TryParse(capturedElement.GetString(), out var capturedAtUtc) ||
            capturedAtUtc.Offset != TimeSpan.Zero)
            throw new InvalidDataException("Baseline snapshot capture time must be a valid UTC timestamp.");

        if (!root.TryGetProperty("adapters", out var adapters) ||
            adapters.ValueKind != JsonValueKind.Array || adapters.GetArrayLength() != 2)
            throw new InvalidDataException("Baseline must contain exactly the two required adapter snapshots.");

        JsonElement? assigned = null;
        JsonElement? keyboard = null;
        foreach (var item in adapters.EnumerateArray())
        {
            RequireObject(item, "adapter snapshot");
            RejectDuplicateProperties(item);
            EnsureOnly(item, "adapter", "originalState");
            if (!item.TryGetProperty("adapter", out var idElement) ||
                idElement.ValueKind != JsonValueKind.String ||
                !item.TryGetProperty("originalState", out var state))
                throw new InvalidDataException("Adapter snapshot is incomplete.");

            var id = idElement.GetString();
            if (id == "AssignedAccess" && assigned is null)
            {
                RecoveryBaselineStateValidator.Validate(id, state);
                assigned = state.Clone();
            }
            else if (id == "KeyboardFilter" && keyboard is null)
            {
                RecoveryBaselineStateValidator.Validate(id, state);
                keyboard = state.Clone();
            }
            else
            {
                throw new InvalidDataException("Baseline contains an unknown or duplicate adapter.");
            }
        }

        if (assigned is null || keyboard is null)
            throw new InvalidDataException("Baseline is missing a required adapter snapshot.");

        return new VerifiedRecoveryBaseline(
            manifest.TransactionId, manifest.DeviceId, manifest.SessionId, capturedAtUtc,
            assigned.Value, keyboard.Value, manifest.BaselineSha256, manifest.AttemptId);
    }

    private static bool Matches(JsonElement root, string property, string expected) =>
        root.TryGetProperty(property, out var value) &&
        value.ValueKind == JsonValueKind.String &&
        string.Equals(value.GetString(), expected, StringComparison.Ordinal);

    private static void RequireObject(JsonElement value, string label)
    {
        if (value.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException(label + " must be an object.");
    }

    private static void EnsureOnly(JsonElement value, params string[] allowed)
    {
        var allow = new HashSet<string>(allowed, StringComparer.Ordinal);
        foreach (var property in value.EnumerateObject())
            if (!allow.Contains(property.Name))
                throw new InvalidDataException("Unknown baseline property '" + property.Name + "'.");
    }

    private static void RejectDuplicateProperties(JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.Object)
        {
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var property in value.EnumerateObject())
            {
                if (!seen.Add(property.Name))
                    throw new InvalidDataException("Duplicate baseline property '" + property.Name + "'.");
                RejectDuplicateProperties(property.Value);
            }
        }
        else if (value.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in value.EnumerateArray())
                RejectDuplicateProperties(item);
        }
    }
}
