namespace ExamGuard.RecoveryService;

/// <summary>
/// Binds a signed command to the active immutable manifest and verified journal tail.
/// The transaction store must validate the entire journal chain before this is called.
/// </summary>
public static class RecoveryCommandTransactionBinding
{
    private static readonly HashSet<string> ActiveStates = new(StringComparer.Ordinal)
    {
        "Captured", "LockdownApplying", "Locked", "ReleaseRequested", "EmergencyReleaseRequested",
        "Restoring", "RecoveryRequired"
    };

    private static readonly HashSet<string> NormalReleaseStates = new(StringComparer.Ordinal)
    {
        "Locked", "ReleaseRequested", "EmergencyReleaseRequested", "Restoring"
    };

    private static readonly HashSet<string> EmergencyReleaseStates = new(StringComparer.Ordinal)
    {
        "Locked", "ReleaseRequested", "EmergencyReleaseRequested", "Restoring", "RecoveryRequired"
    };

    public static string Validate(
        RecoveryCommandPayload payload,
        RecoveryTransactionManifest manifest,
        IReadOnlyList<RecoveryTransactionJournalEntry> verifiedJournal)
    {
        ArgumentNullException.ThrowIfNull(payload);
        ArgumentNullException.ThrowIfNull(manifest);
        ArgumentNullException.ThrowIfNull(verifiedJournal);

        if (!string.Equals(payload.TransactionId, manifest.TransactionId, StringComparison.Ordinal) ||
            !string.Equals(payload.DeviceId, manifest.DeviceId, StringComparison.Ordinal) ||
            !string.Equals(payload.SessionId, manifest.SessionId, StringComparison.Ordinal))
            throw new InvalidDataException("The recovery command does not match the active manifest identity.");

        if (verifiedJournal.Count == 0)
            throw new InvalidDataException("The active recovery transaction has no verified journal history.");

        var latest = verifiedJournal[^1];
        if (!string.Equals(latest.TransactionId, manifest.TransactionId, StringComparison.Ordinal) ||
            !ActiveStates.Contains(latest.State))
            throw new InvalidDataException("The active recovery transaction journal tail is not an active state.");

        if (payload.Command == "ReleaseExam" && !NormalReleaseStates.Contains(latest.State))
            throw new InvalidDataException("ReleaseExam is not allowed in the current recovery state.");

        if (payload.Command == "EmergencyRelease" && !EmergencyReleaseStates.Contains(latest.State))
            throw new InvalidDataException("EmergencyRelease is not allowed in the current recovery state.");

        if (payload.Command is not ("GetStatus" or "ReleaseExam" or "EmergencyRelease"))
            throw new InvalidDataException("The recovery command type is not allowed.");

        return latest.State;
    }
}
