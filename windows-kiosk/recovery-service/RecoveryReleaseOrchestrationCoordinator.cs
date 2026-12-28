using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace ExamGuard.RecoveryService;

public sealed record RecoveryReleaseOrchestrationPlan(
    string TransactionId,
    string ObservedState,
    IReadOnlyDictionary<string, string> AdapterProgress,
    string NextSafeStep,
    IReadOnlyList<string> BlockingReasons,
    bool RestoreExecutionEnabled,
    bool RebootRequested,
    bool TerminalCompletionAllowed);

/// <summary>
/// Produces a crash/restart-aware, read-only recovery plan from the durable transaction
/// journal and adapter progress journal. It never changes Windows, advances a journal,
/// invokes adapters, requests a reboot, or declares a release complete.
/// </summary>
public sealed class RecoveryReleaseOrchestrationCoordinator
{
    private static readonly HashSet<string> ApprovedAdapters = new(StringComparer.Ordinal)
    {
        "AssignedAccess",
        "KeyboardFilter"
    };

    public RecoveryReleaseOrchestrationPlan CreatePlan(
        RecoveryTransactionManifest manifest,
        IReadOnlyList<RecoveryTransactionJournalEntry> journal,
        IReadOnlyList<RecoveryAdapterProgressEntry> progress)
    {
        ArgumentNullException.ThrowIfNull(manifest);
        ArgumentNullException.ThrowIfNull(journal);
        ArgumentNullException.ThrowIfNull(progress);

        ValidateManifestIdentity(manifest);
        if (journal.Count == 0)
            throw new InvalidDataException("Recovery orchestration journal is empty.");

        ValidateJournalChain(manifest.TransactionId, journal);

        var latestJournal = journal[^1];
        if (latestJournal.TransactionId != manifest.TransactionId ||
            latestJournal.Sequence <= 0 ||
            latestJournal.State is not ("ReleaseRequested" or "EmergencyReleaseRequested" or "Restoring" or "RecoveryRequired"))
            throw new InvalidDataException("Recovery orchestration requires a pending release or recovery journal state.");

        var latestByAdapter = new Dictionary<string, string>(StringComparer.Ordinal);
        var expectedSequence = 1L;
        var previousEntryHash = new string('0', 64);
        foreach (var entry in progress)
        {
            if (entry.TransactionId != manifest.TransactionId ||
                entry.Sequence != expectedSequence++ ||
                !ApprovedAdapters.Contains(entry.AdapterId) ||
                entry.Stage is not ("RestoreStarted" or "RestoreCompleted" or "RestoreFailed" or "VerificationPassed" or "VerificationFailed") ||
                !DateTimeOffset.TryParse(entry.RecordedAtUtc, CultureInfo.InvariantCulture,
                    DateTimeStyles.RoundtripKind, out var recordedAt) ||
                recordedAt.Offset != TimeSpan.Zero ||
                !IsSha256(entry.PreviousEntrySha256) ||
                !IsSha256(entry.EntrySha256) ||
                !string.Equals(entry.PreviousEntrySha256, previousEntryHash, StringComparison.Ordinal) ||
                !VerifyProgressEntryHash(entry))
                throw new InvalidDataException("Adapter progress identity, sequence, timestamp, or hash-chain integrity is invalid.");

            latestByAdapter.TryGetValue(entry.AdapterId, out var previousStage);
            var validTransition = previousStage switch
            {
                null => entry.Stage == "RestoreStarted",
                "RestoreStarted" => entry.Stage is "RestoreCompleted" or "RestoreFailed",
                "RestoreCompleted" => entry.Stage is "VerificationPassed" or "VerificationFailed",
                _ => false
            };
            if (!validTransition)
                throw new InvalidDataException("Adapter progress contains an invalid per-adapter stage transition.");

            latestByAdapter[entry.AdapterId] = entry.Stage;
            previousEntryHash = entry.EntrySha256;
        }

        if ((latestJournal.State is "ReleaseRequested" or "EmergencyReleaseRequested") && progress.Count != 0)
            throw new InvalidDataException("Adapter restore progress cannot exist before the transaction enters Restoring.");

        // Make both approved adapters visible in Restoring diagnostics, including
        // adapters with no durable entry yet. Absence is not interpreted as success.
        if (latestJournal.State == "Restoring")
        {
            foreach (var adapter in ApprovedAdapters)
                latestByAdapter.TryAdd(adapter, "NotStarted");
        }

        var blockers = new List<string>
        {
            "Release execution remains disabled until representative Windows 10/11 live-device acceptance is approved.",
            "This coordinator is read-only; it cannot apply policy, invoke restore adapters, or request a reboot."
        };

        string nextStep;
        if (latestJournal.State == "RecoveryRequired")
        {
            nextStep = "PlatformAdminReviewRequired";
            blockers.Add("The transaction is in RecoveryRequired and requires an authorized Platform Admin or technician review.");
        }
        else if (latestJournal.State is "ReleaseRequested" or "EmergencyReleaseRequested")
        {
            nextStep = "AwaitWindowsAcceptanceEvidence";
            blockers.Add(latestJournal.State == "EmergencyReleaseRequested"
                ? "Platform Admin emergency intent is durably recorded; no restore adapter may start until the independent Windows acceptance gate is approved."
                : "No restore adapter may start until the independent Windows acceptance gate is approved.");
        }
        else
        {
            var failed = latestByAdapter.Where(item =>
                item.Value is "RestoreFailed" or "VerificationFailed").Select(item => item.Key).ToArray();
            var pending = ApprovedAdapters.Where(adapter =>
                !latestByAdapter.TryGetValue(adapter, out var stage) || stage != "VerificationPassed").ToArray();

            if (failed.Length > 0)
            {
                nextStep = "PlatformAdminReviewRequired";
                blockers.Add("A terminal failure requires Platform Admin review for adapter(s): " + string.Join(", ", failed) + ".");
            }
            else if (pending.Length > 0)
            {
                nextStep = "ResumeFromDurableAdapterProgressAfterAcceptance";
                blockers.Add("Adapter(s) with incomplete restore verification: " + string.Join(", ", pending) + ".");
            }
            else
            {
                nextStep = "AwaitIndependentPostRebootEffectiveStateVerification";
                blockers.Add("Both adapter journals show provider-level verification only; independent post-reboot Windows behavior evidence is still required.");
            }
        }

        return new RecoveryReleaseOrchestrationPlan(
            manifest.TransactionId,
            latestJournal.State,
            latestByAdapter,
            nextStep,
            blockers,
            RestoreExecutionEnabled: false,
            RebootRequested: false,
            TerminalCompletionAllowed: false);
    }
    internal static void ValidateManifestIdentity(RecoveryTransactionManifest manifest)
    {
        ArgumentNullException.ThrowIfNull(manifest);
        if (manifest.SchemaVersion != 1 ||
            !Guid.TryParse(manifest.TransactionId, out _) ||
            !Guid.TryParse(manifest.SessionId, out _) ||
            string.IsNullOrWhiteSpace(manifest.DeviceId) ||
            manifest.DeviceId.Length > 256 ||
            string.IsNullOrWhiteSpace(manifest.BaselineSnapshotJson) ||
            !DateTimeOffset.TryParse(manifest.CreatedAtUtc, CultureInfo.InvariantCulture,
                DateTimeStyles.RoundtripKind, out var createdAt) ||
            createdAt.Offset != TimeSpan.Zero ||
            !IsSha256(manifest.BaselineSha256))
            throw new InvalidDataException("Recovery transaction manifest identity or baseline metadata is invalid.");

        var expected = SHA256.HashData(Encoding.UTF8.GetBytes(manifest.BaselineSnapshotJson));
        byte[] actual;
        try
        {
            actual = Convert.FromHexString(manifest.BaselineSha256);
        }
        catch (FormatException)
        {
            throw new InvalidDataException("Recovery transaction baseline SHA-256 is invalid.");
        }

        if (!CryptographicOperations.FixedTimeEquals(actual, expected))
            throw new InvalidDataException("Recovery transaction baseline snapshot hash does not match its content.");
    }

    private static readonly IReadOnlyDictionary<string, HashSet<string>> AllowedJournalTransitions =
        new Dictionary<string, HashSet<string>>(StringComparer.Ordinal)
        {
            ["Captured"] = new(StringComparer.Ordinal) { "LockdownApplying", "RecoveryRequired" },
            ["LockdownApplying"] = new(StringComparer.Ordinal) { "Locked", "RecoveryRequired" },
            ["Locked"] = new(StringComparer.Ordinal) { "ReleaseRequested", "EmergencyReleaseRequested", "RecoveryRequired" },
            ["ReleaseRequested"] = new(StringComparer.Ordinal) { "Restoring", "RecoveryRequired" },
            ["EmergencyReleaseRequested"] = new(StringComparer.Ordinal) { "Restoring", "RecoveryRequired" },
            ["Restoring"] = new(StringComparer.Ordinal) { "Restored", "RecoveryRequired" },
            ["RecoveryRequired"] = new(StringComparer.Ordinal) { "Restoring" },
            ["Restored"] = new(StringComparer.Ordinal),
            ["EmergencyReleased"] = new(StringComparer.Ordinal)
        };

    private static void ValidateJournalChain(
        string transactionId, IReadOnlyList<RecoveryTransactionJournalEntry> journal)
    {
        if (journal.Count == 0)
            throw new InvalidDataException("Recovery transaction journal is empty.");

        var expectedSequence = 1L;
        var previousHash = new string('0', 64);
        string? previousState = null;
        foreach (var entry in journal)
        {
            if (entry.Sequence != expectedSequence ||
                entry.TransactionId != transactionId ||
                entry.State is not ("Captured" or "LockdownApplying" or "Locked" or "ReleaseRequested" or
                    "EmergencyReleaseRequested" or "Restoring" or "Restored" or "RecoveryRequired" or "EmergencyReleased") ||
                !DateTimeOffset.TryParse(entry.RecordedAtUtc, CultureInfo.InvariantCulture,
                    DateTimeStyles.RoundtripKind, out var recordedAt) ||
                recordedAt.Offset != TimeSpan.Zero ||
                !IsSha256(entry.PreviousEntrySha256) ||
                !IsSha256(entry.EntrySha256) ||
                !string.Equals(entry.PreviousEntrySha256, previousHash, StringComparison.Ordinal) ||
                !VerifyJournalEntryHash(entry))
                throw new InvalidDataException("Recovery transaction journal identity, sequence, timestamp, or hash-chain integrity is invalid.");

            if (previousState is null)
            {
                if (entry.State != "Captured")
                    throw new InvalidDataException("Recovery transaction journal must begin with Captured.");
            }
            else if (!AllowedJournalTransitions.TryGetValue(previousState, out var allowed) ||
                !allowed.Contains(entry.State))
            {
                throw new InvalidDataException("Recovery transaction journal contains an illegal state transition.");
            }

            previousState = entry.State;
            previousHash = entry.EntrySha256;
            expectedSequence = checked(expectedSequence + 1);
        }
    }

    private static bool VerifyJournalEntryHash(RecoveryTransactionJournalEntry entry)
    {
        var input = $"{entry.Sequence}\n{entry.TransactionId}\n{entry.State}\n{entry.RecordedAtUtc}\n{entry.PreviousEntrySha256}";
        var expected = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        byte[] actual;
        try
        {
            actual = Convert.FromHexString(entry.EntrySha256);
        }
        catch (FormatException)
        {
            return false;
        }

        return actual.Length == expected.Length &&
            CryptographicOperations.FixedTimeEquals(actual, expected);
    }

    private static bool IsSha256(string? value)
    {
        if (value is null || value.Length != 64)
            return false;

        try
        {
            return Convert.FromHexString(value).Length == 32;
        }
        catch (FormatException)
        {
            return false;
        }
    }

    private static bool VerifyProgressEntryHash(RecoveryAdapterProgressEntry entry)
    {
        var input = $"{entry.Sequence}\n{entry.TransactionId}\n{entry.AdapterId}\n{entry.Stage}\n{entry.RecordedAtUtc}\n{entry.PreviousEntrySha256}";
        var expected = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        byte[] actual;
        try
        {
            actual = Convert.FromHexString(entry.EntrySha256);
        }
        catch (FormatException)
        {
            return false;
        }

        return actual.Length == expected.Length &&
            CryptographicOperations.FixedTimeEquals(actual, expected);
    }

}
