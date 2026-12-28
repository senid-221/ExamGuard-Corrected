namespace ExamGuard.RecoveryService;

public sealed record RecoveryStatusDiagnostic(
    bool HasActiveTransaction,
    string? TransactionId,
    string? CurrentState,
    IReadOnlyDictionary<string, string> AdapterProgress,
    IReadOnlyList<string> BlockingReasons,
    string RecommendedNextStep,
    bool PlatformAdminReviewRequired,
    bool RestoreExecutionEnabled,
    bool RebootRequested,
    bool TerminalCompletionAllowed,
    bool ReadSucceeded = true,
    string? DiagnosticErrorCode = null,
    DateTimeOffset? ReadinessAssessedAtUtc = null);

/// <summary>
/// Builds a read-only Platform Admin diagnostic from the protected transaction journal.
/// Read failures are reported as unavailable, never as an empty or healthy transaction.
/// It never mutates the journal, invokes adapters, changes Windows policy, or reboots.
/// </summary>
public sealed class RecoveryStatusDiagnosticCoordinator
{
    private readonly IProtectedRecoveryTransactionStore _store;
    private readonly RecoveryReleaseOrchestrationCoordinator _orchestration;

    private readonly RecoveryReleaseReadinessCoordinator _readiness;

    public RecoveryStatusDiagnosticCoordinator(
        IProtectedRecoveryTransactionStore store,
        RecoveryReleaseOrchestrationCoordinator orchestration)
        : this(store, orchestration,
            new RecoveryReleaseReadinessCoordinator(new UnverifiedWindowsReleaseAcceptanceProvider()))
    {
    }

    public RecoveryStatusDiagnosticCoordinator(
        IProtectedRecoveryTransactionStore store,
        RecoveryReleaseOrchestrationCoordinator orchestration,
        RecoveryReleaseReadinessCoordinator readiness)
    {
        _store = store ?? throw new ArgumentNullException(nameof(store));
        _orchestration = orchestration ?? throw new ArgumentNullException(nameof(orchestration));
        _readiness = readiness ?? throw new ArgumentNullException(nameof(readiness));
    }

    public async Task<RecoveryStatusDiagnostic> GetStatusAsync(CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        RecoveryTransactionManifest? manifest;
        try
        {
            manifest = await _store.ReadActiveAsync(cancellationToken);
        }
        catch (Exception ex) when (IsDiagnosticReadFailure(ex))
        {
            return Unavailable("ActiveTransactionReadFailed");
        }

        cancellationToken.ThrowIfCancellationRequested();
        if (manifest is null)
        {
            return new RecoveryStatusDiagnostic(
                false, null, null,
                new Dictionary<string, string>(StringComparer.Ordinal),
                Array.Empty<string>(),
                "NoActiveRecoveryTransaction",
                false,
                RestoreExecutionEnabled: false,
                RebootRequested: false,
                TerminalCompletionAllowed: false);
        }

        cancellationToken.ThrowIfCancellationRequested();
        try
        {
            RecoveryReleaseOrchestrationCoordinator.ValidateManifestIdentity(manifest);
        }
        catch (Exception ex) when (IsDiagnosticReadFailure(ex))
        {
            return Unavailable("RecoveryManifestValidationFailed", manifest.TransactionId);
        }

        cancellationToken.ThrowIfCancellationRequested();
        IReadOnlyList<RecoveryTransactionJournalEntry> journal;
        try
        {
            journal = await _store.ReadJournalAsync(manifest.TransactionId, cancellationToken);
        }
        catch (Exception ex) when (IsDiagnosticReadFailure(ex))
        {
            return Unavailable("JournalReadFailed", manifest.TransactionId);
        }

        cancellationToken.ThrowIfCancellationRequested();
        IReadOnlyList<RecoveryAdapterProgressEntry> progress;
        try
        {
            progress = await _store.ReadAdapterProgressAsync(manifest.TransactionId, cancellationToken);
        }
        catch (Exception ex) when (IsDiagnosticReadFailure(ex))
        {
            return Unavailable("AdapterProgressReadFailed", manifest.TransactionId);
        }

        cancellationToken.ThrowIfCancellationRequested();
        try
        {
            var plan = _orchestration.CreatePlan(manifest, journal, progress);
            var blockingReasons = plan.BlockingReasons.ToList();
            DateTimeOffset? readinessAssessedAtUtc = null;
            if (plan.ObservedState is "ReleaseRequested" or "EmergencyReleaseRequested")
            {
                var readiness = await _readiness.AssessAsync(manifest, journal, cancellationToken);
                blockingReasons.AddRange(readiness.BlockingReasons);
                readinessAssessedAtUtc = DateTimeOffset.UtcNow;
            }

            var requiresReview = plan.NextSafeStep == "PlatformAdminReviewRequired";
            return new RecoveryStatusDiagnostic(
                true,
                plan.TransactionId,
                plan.ObservedState,
                plan.AdapterProgress,
                blockingReasons.Distinct(StringComparer.Ordinal).ToArray(),
                plan.NextSafeStep,
                requiresReview,
                RestoreExecutionEnabled: false,
                RebootRequested: false,
                TerminalCompletionAllowed: false,
                ReadinessAssessedAtUtc: readinessAssessedAtUtc);
        }
        catch (Exception ex) when (IsDiagnosticReadFailure(ex))
        {
            return Unavailable("RecoveryStateValidationFailed", manifest.TransactionId);
        }
    }

    private static RecoveryStatusDiagnostic Unavailable(string errorCode, string? transactionId = null) =>
        new(
            transactionId is not null,
            transactionId,
            null,
            new Dictionary<string, string>(StringComparer.Ordinal),
            new[] { "Recovery status could not be fully verified. Do not assume the device is restored or safe to release." },
            "PlatformAdminReviewRequired",
            true,
            RestoreExecutionEnabled: false,
            RebootRequested: false,
            TerminalCompletionAllowed: false,
            ReadSucceeded: false,
            DiagnosticErrorCode: errorCode);

    private static bool IsDiagnosticReadFailure(Exception exception) =>
        exception is not OperationCanceledException &&
        exception is not OutOfMemoryException &&
        exception is not StackOverflowException &&
        exception is not AccessViolationException;
}
