namespace ExamGuard.RecoveryService;

public sealed record RecoveryPostRebootVerificationDecision(
    string Status,
    string TransactionId,
    DateTimeOffset RestoreRequestedAtUtc,
    DateTimeOffset ObservedBootAtUtc,
    string Detail);

/// <summary>
/// Read-only gate for the post-reboot phase of recovery. It does not restore
/// policy, verify effective Windows settings, or advance the transaction journal.
/// The caller must supply a trusted OS boot timestamp and a journal already
/// integrity-verified by IProtectedRecoveryTransactionStore.
/// </summary>
public static class RecoveryPostRebootVerificationGate
{
    public static RecoveryPostRebootVerificationDecision Evaluate(
        RecoveryTransactionManifest manifest,
        IReadOnlyList<RecoveryTransactionJournalEntry> verifiedJournal,
        DateTimeOffset observedBootAtUtc)
    {
        ArgumentNullException.ThrowIfNull(manifest);
        ArgumentNullException.ThrowIfNull(verifiedJournal);

        if (!Guid.TryParse(manifest.TransactionId, out _) ||
            string.IsNullOrWhiteSpace(manifest.DeviceId) ||
            !Guid.TryParse(manifest.SessionId, out _))
            throw new InvalidDataException("Recovery manifest identity is invalid.");

        if (observedBootAtUtc.Offset != TimeSpan.Zero)
            throw new InvalidDataException("Observed Windows boot time must be UTC.");

        if (verifiedJournal.Count == 0)
            throw new InvalidDataException("A verified recovery journal is required.");

        var latest = verifiedJournal[^1];
        if (!string.Equals(latest.TransactionId, manifest.TransactionId, StringComparison.Ordinal))
            throw new InvalidDataException("Journal transaction does not match the recovery manifest.");

        if (!DateTimeOffset.TryParse(latest.RecordedAtUtc, out var restoreRequestedAtUtc) ||
            restoreRequestedAtUtc.Offset != TimeSpan.Zero)
            throw new InvalidDataException("Latest recovery journal timestamp must be valid UTC.");

        if (!string.Equals(latest.State, "Restoring", StringComparison.Ordinal))
            return new RecoveryPostRebootVerificationDecision(
                "NotAwaitingPostRebootVerification",
                manifest.TransactionId,
                restoreRequestedAtUtc,
                observedBootAtUtc,
                "The latest verified transaction state is not Restoring.");

        if (observedBootAtUtc <= restoreRequestedAtUtc)
            return new RecoveryPostRebootVerificationDecision(
                "RebootNotObserved",
                manifest.TransactionId,
                restoreRequestedAtUtc,
                observedBootAtUtc,
                "A Windows boot occurring after the Restoring journal entry has not been established.");

        return new RecoveryPostRebootVerificationDecision(
            "ReadyForEffectiveStateVerification",
            manifest.TransactionId,
            restoreRequestedAtUtc,
            observedBootAtUtc,
            "A later Windows boot is established. Effective Assigned Access and Keyboard Filter state must still be independently read back and verified before marking the transaction Restored.");
    }
}
