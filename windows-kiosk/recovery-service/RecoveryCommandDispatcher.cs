namespace ExamGuard.RecoveryService;

public interface IRecoveryCommandDispatcher
{
    Task<RecoveryPipeResponse> DispatchAsync(VerifiedRecoveryCommand command, CancellationToken cancellationToken);
}

/// <summary>
/// Validates signed recovery commands and durably records release intent.
/// It deliberately does not invoke Windows restore adapters or claim a release.
/// </summary>
public sealed class RecoveryCommandDispatcher : IRecoveryCommandDispatcher
{
    private readonly IProtectedRecoveryTransactionStore _store;
    private readonly RecoveryReleaseReadinessCoordinator _readinessCoordinator;
    private readonly RecoveryStatusDiagnosticCoordinator? _diagnostics;
    private readonly RecoveryBaselineTransactionFactory? _baselineFactory;

    public RecoveryCommandDispatcher(IProtectedRecoveryTransactionStore store)
        : this(store, new RecoveryReleaseReadinessCoordinator(new UnverifiedWindowsReleaseAcceptanceProvider()), null)
    {
    }

    public RecoveryCommandDispatcher(
        IProtectedRecoveryTransactionStore store,
        RecoveryReleaseReadinessCoordinator readinessCoordinator)
        : this(store, readinessCoordinator, null)
    {
    }

    public RecoveryCommandDispatcher(
        IProtectedRecoveryTransactionStore store,
        RecoveryReleaseReadinessCoordinator readinessCoordinator,
        RecoveryStatusDiagnosticCoordinator? diagnostics)
        : this(store, readinessCoordinator, diagnostics, null)
    {
    }

    public RecoveryCommandDispatcher(
        IProtectedRecoveryTransactionStore store,
        RecoveryReleaseReadinessCoordinator readinessCoordinator,
        RecoveryStatusDiagnosticCoordinator? diagnostics,
        RecoveryBaselineTransactionFactory? baselineFactory)
    {
        _store = store ?? throw new ArgumentNullException(nameof(store));
        _readinessCoordinator = readinessCoordinator ?? throw new ArgumentNullException(nameof(readinessCoordinator));
        _diagnostics = diagnostics;
        _baselineFactory = baselineFactory;
    }

    public async Task<RecoveryPipeResponse> DispatchAsync(
        VerifiedRecoveryCommand command, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(command);
        var payload = command.Payload;

        // When the diagnostic coordinator is available, it owns the complete
        // read-only status path and converts unreadable metadata into an explicit
        // fail-closed diagnostic. Keep the legacy verified-journal path for callers
        // that construct the dispatcher without diagnostics.
        if (payload.Command == "GetStatus" && _diagnostics is not null)
        {
            var diagnostic = await _diagnostics.GetStatusAsync(cancellationToken);
            return new RecoveryPipeResponse(
                "Executed", payload.CommandId, payload.Command, null,
                diagnostic.CurrentState, diagnostic);
        }

        if (payload.Command == "PrepareSession")
        {
            if (_baselineFactory is null || string.IsNullOrWhiteSpace(payload.AttemptId))
                throw new InvalidOperationException("Protected baseline preparation is not configured.");
            if (await _store.ReadActiveAsync(cancellationToken) is not null)
                return new RecoveryPipeResponse("VerifiedNotExecuted", payload.CommandId, payload.Command,
                    "AnotherRecoveryTransactionIsActive");

            var prepared = await _baselineFactory.CaptureAndCreateAsync(
                new RecoveryBaselineTransactionRequest(
                    payload.TransactionId, payload.DeviceId, payload.SessionId, payload.AttemptId),
                cancellationToken);
            var preparedJournal = await _store.ReadJournalAsync(prepared.TransactionId, cancellationToken);
            if (preparedJournal.Count != 1 || preparedJournal[0].State != "Captured")
                throw new InvalidDataException("Prepared baseline transaction did not start in Captured state.");
            return new RecoveryPipeResponse("BaselineCaptured", payload.CommandId, payload.Command, null,
                "Captured", BaselineSha256: prepared.BaselineSha256,
                TransactionId: prepared.TransactionId, DeviceId: prepared.DeviceId,
                SessionId: prepared.SessionId, AttemptId: payload.AttemptId,
                JournalSequence: preparedJournal[0].Sequence,
                JournalEntrySha256: preparedJournal[0].EntrySha256);
        }

        var manifest = await _store.ReadActiveAsync(cancellationToken);
        if (manifest is null)
        {
            if (payload.Command == "GetStatus")
                return new RecoveryPipeResponse("Executed", payload.CommandId, payload.Command, null);
            throw new InvalidDataException("No active recovery transaction exists.");
        }
        var journal = await _store.ReadJournalAsync(manifest.TransactionId, cancellationToken);
        var currentState = RecoveryCommandTransactionBinding.Validate(payload, manifest, journal);

        if (payload.Command == "GetStatus")
            return new RecoveryPipeResponse("Executed", payload.CommandId, payload.Command, null, currentState);

        if (payload.Command is not ("ReleaseExam" or "EmergencyRelease"))
            throw new InvalidDataException("The recovery command is not supported by the dispatcher.");

        // Normal and emergency requests have distinct durable audit states.
        // Cross-command retries are rejected instead of reusing the other intent.
        var emergency = payload.Command == "EmergencyRelease";
        var intendedState = emergency ? "EmergencyReleaseRequested" : "ReleaseRequested";
        var otherIntent = emergency ? "ReleaseRequested" : "EmergencyReleaseRequested";
        if (currentState == otherIntent)
        {
            // Preserve the first durable intent. A conflicting command is a normal,
            // auditable refusal, not an exceptional path and never an opportunity
            // to replace the original release authority.
            return new RecoveryPipeResponse(
                "VerifiedNotExecuted", payload.CommandId, payload.Command,
                "ConflictingReleaseIntentAlreadyRecorded", currentState);
        }

        if (currentState == "Locked")
        {
            var requested = await _store.TransitionAsync(
                manifest.TransactionId, intendedState, cancellationToken);
            currentState = requested.State;
            journal = await _store.ReadJournalAsync(manifest.TransactionId, cancellationToken);
        }

        if (currentState == intendedState)
        {
            var readiness = await _readinessCoordinator.AssessAsync(manifest, journal, cancellationToken);
            return new RecoveryPipeResponse(
                "ReleaseIntentRecorded", payload.CommandId, payload.Command,
                "RestoreExecutionNotEnabled", currentState,
                Readiness: readiness);
        }

        var reason = currentState switch
        {
            "RecoveryRequired" => "RecoveryRequiresAdministratorReview",
            "Restoring" => "RecoveryAlreadyInProgress",
            _ => "ReleaseNotAllowedInCurrentState"
        };
        return new RecoveryPipeResponse(
            "VerifiedNotExecuted", payload.CommandId, payload.Command, reason, currentState);
    }
}
