using System.Security.Cryptography;
using System.Text;

namespace ExamGuard.RecoveryService;

public sealed record RecoveryReleaseReadiness(
    bool IsReady,
    IReadOnlyList<string> BlockingReasons);

public interface IRecoveryReleaseAcceptanceProvider
{
    Task<IReadOnlyList<string>> GetBlockingReasonsAsync(
        RecoveryTransactionManifest manifest,
        IReadOnlyList<RecoveryTransactionJournalEntry> journal,
        CancellationToken cancellationToken);
}

/// <summary>
/// Production acceptance provider remains fail-closed until the required Windows 10/11
/// acceptance evidence has been collected and reviewed. It does not infer acceptance
/// from successful compilation, provider read-back, or mocked adapter tests.
/// </summary>
public sealed class UnverifiedWindowsReleaseAcceptanceProvider : IRecoveryReleaseAcceptanceProvider
{
    private static readonly string[] BlockingReasons =
    [
        "Representative Windows 10/11 validation has not approved the complete captured baseline and pre-lockdown readiness path.",
        "Idempotent restoration of Assigned Access and Keyboard Filter has not been proven on supported Windows editions.",
        "The required reboot/sign-in lifecycle has not been validated on representative devices.",
        "Independent effective Windows behavior evidence is not implemented and accepted for both adapters.",
        "Crash/restart recovery and the Platform Admin emergency recovery path have not passed live-device acceptance."
    ];

    public Task<IReadOnlyList<string>> GetBlockingReasonsAsync(
        RecoveryTransactionManifest manifest,
        IReadOnlyList<RecoveryTransactionJournalEntry> journal,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult<IReadOnlyList<string>>(BlockingReasons);
    }
}

/// <summary>
/// Read-only release gate. It verifies the release-intent binding and immutable baseline
/// hash, then asks the acceptance provider for outstanding live-Windows gates. It never
/// advances the journal, invokes restore adapters, changes Windows policy, or reboots.
/// </summary>
public sealed class RecoveryReleaseReadinessCoordinator
{
    private readonly IRecoveryReleaseAcceptanceProvider _acceptanceProvider;

    public RecoveryReleaseReadinessCoordinator(IRecoveryReleaseAcceptanceProvider acceptanceProvider) =>
        _acceptanceProvider = acceptanceProvider ?? throw new ArgumentNullException(nameof(acceptanceProvider));

    public async Task<RecoveryReleaseReadiness> AssessAsync(
        RecoveryTransactionManifest manifest,
        IReadOnlyList<RecoveryTransactionJournalEntry> verifiedJournal,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(manifest);
        ArgumentNullException.ThrowIfNull(verifiedJournal);

        if (!Guid.TryParse(manifest.TransactionId, out _) ||
            string.IsNullOrWhiteSpace(manifest.DeviceId) ||
            !Guid.TryParse(manifest.SessionId, out _) ||
            verifiedJournal.Count == 0)
            throw new InvalidDataException("Release readiness transaction identity or journal is invalid.");

        var latest = verifiedJournal[^1];
        if (latest.TransactionId != manifest.TransactionId ||
            latest.State is not ("ReleaseRequested" or "EmergencyReleaseRequested"))
            throw new InvalidDataException("Release readiness requires the active transaction's ReleaseRequested journal tail.");

        if (string.IsNullOrWhiteSpace(manifest.BaselineSnapshotJson) ||
            string.IsNullOrWhiteSpace(manifest.BaselineSha256) ||
            manifest.BaselineSha256.Length != 64)
            throw new InvalidDataException("The immutable recovery baseline is missing or malformed.");

        byte[] expectedHash;
        try { expectedHash = Convert.FromHexString(manifest.BaselineSha256); }
        catch (FormatException ex) { throw new InvalidDataException("The recovery baseline hash is malformed.", ex); }

        var actualHash = SHA256.HashData(Encoding.UTF8.GetBytes(manifest.BaselineSnapshotJson));
        if (expectedHash.Length != 32 ||
            !CryptographicOperations.FixedTimeEquals(actualHash, expectedHash))
            throw new InvalidDataException("The immutable recovery baseline hash does not match its manifest.");

        var blockers = await _acceptanceProvider.GetBlockingReasonsAsync(
            manifest, verifiedJournal, cancellationToken);
        if (blockers is null)
            throw new InvalidDataException("The release acceptance provider returned no assessment.");

        var normalized = blockers
            .Where(reason => !string.IsNullOrWhiteSpace(reason))
            .Select(reason => reason.Trim().Length > 300 ? reason.Trim()[..300] : reason.Trim())
            .Distinct(StringComparer.Ordinal)
            .ToArray();

        return new RecoveryReleaseReadiness(normalized.Length == 0, normalized);
    }
}
