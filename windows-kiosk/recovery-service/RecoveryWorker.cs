using Microsoft.Extensions.Hosting;

namespace ExamGuard.RecoveryService;

/// <summary>
/// Protected boot-time observer. It observes durable kiosk lease deadlines and,
/// for Restoring transactions, performs read-only post-reboot effective-state
/// verification. It never closes Edge or mutates Windows policy.
/// </summary>
public sealed class RecoveryWorker : BackgroundService
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(15);
    private readonly ILogger<RecoveryWorker> _logger;
    private readonly IProtectedRecoveryTransactionStore _transactionStore;
    private readonly IWindowsBootTimeProvider _bootTimeProvider;
    private readonly RecoveryEffectiveStateVerifier _effectiveStateVerifier;
    private readonly IRecoverySessionLeaseAcceptanceStore? _leaseAcceptanceStore;

    public RecoveryWorker(
        ILogger<RecoveryWorker> logger,
        IProtectedRecoveryTransactionStore transactionStore,
        IWindowsBootTimeProvider bootTimeProvider,
        RecoveryEffectiveStateVerifier effectiveStateVerifier)
        : this(logger, transactionStore, bootTimeProvider, effectiveStateVerifier, null)
    {
    }

    public RecoveryWorker(
        ILogger<RecoveryWorker> logger,
        IProtectedRecoveryTransactionStore transactionStore,
        IWindowsBootTimeProvider bootTimeProvider,
        RecoveryEffectiveStateVerifier effectiveStateVerifier,
        IRecoverySessionLeaseAcceptanceStore? leaseAcceptanceStore)
    {
        _logger = logger;
        _transactionStore = transactionStore;
        _bootTimeProvider = bootTimeProvider;
        _effectiveStateVerifier = effectiveStateVerifier;
        _leaseAcceptanceStore = leaseAcceptanceStore;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("ExamGuard Protected Recovery runs only on Windows.");

        _logger.LogInformation("ExamGuard Protected Recovery journal and offline lease-deadline observer started.");

        while (!stoppingToken.IsCancellationRequested)
        {
            try { await InspectPendingTransactionAsync(stoppingToken); }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception ex)
            {
                _logger.LogCritical(ex, "Recovery inspection failed closed; no policy mutation was attempted.");
            }

            try { await Task.Delay(PollInterval, stoppingToken); }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
        }
    }

    private async Task InspectPendingTransactionAsync(CancellationToken cancellationToken)
    {
        var manifest = await _transactionStore.ReadActiveAsync(cancellationToken);
        if (manifest is null)
        {
            _logger.LogDebug("No active kiosk recovery transaction exists.");
            return;
        }

        await InspectAcceptedLeaseDeadlineAsync(manifest, cancellationToken);

        var journal = await _transactionStore.ReadJournalAsync(manifest.TransactionId, cancellationToken);
        if (journal.Count == 0)
            throw new InvalidDataException("Active recovery transaction has no verified journal history.");

        var latest = journal[^1];
        if (string.Equals(latest.State, "Restoring", StringComparison.Ordinal))
        {
            var bootTime = await _bootTimeProvider.GetBootTimeUtcAsync(cancellationToken);
            var result = await _effectiveStateVerifier.VerifyAsync(manifest, journal, bootTime, cancellationToken);
            if (result.Status == "Verified")
            {
                var completed = await _transactionStore.CompleteVerifiedRestorationAsync(
                    manifest.TransactionId, latest.Sequence, latest.EntrySha256, cancellationToken);
                _logger.LogInformation(
                    "Post-reboot effective Windows state verified and transaction completed. TransactionId={TransactionId}; Adapters={Adapters}; JournalSequence={Sequence}.",
                    manifest.TransactionId, string.Join(",", result.VerifiedAdapters), completed.Sequence);
            }
            else
            {
                _logger.LogCritical(
                    "Post-reboot recovery remains unresolved. TransactionId={TransactionId}; Status={Status}; Reasons={Reasons}.",
                    manifest.TransactionId, result.Status, string.Join(" | ", result.BlockingReasons));
            }
            return;
        }

        _logger.LogWarning(
            "Unresolved kiosk recovery transaction observed. TransactionId={TransactionId}; DeviceId={DeviceId}; SessionId={SessionId}; State={State}; JournalSequence={Sequence}. No Windows policy changes were made.",
            manifest.TransactionId, manifest.DeviceId, manifest.SessionId, latest.State, latest.Sequence);
    }

    private async Task InspectAcceptedLeaseDeadlineAsync(
        RecoveryTransactionManifest manifest, CancellationToken cancellationToken)
    {
        if (_leaseAcceptanceStore is null) return;
        var accepted = await _leaseAcceptanceStore.ReadAsync(cancellationToken);
        if (accepted is null) return;

        if (!string.Equals(accepted.TransactionId, manifest.TransactionId, StringComparison.Ordinal) ||
            !string.Equals(accepted.DeviceId, manifest.DeviceId, StringComparison.Ordinal) ||
            !string.Equals(accepted.SessionId, manifest.SessionId, StringComparison.Ordinal) ||
            !string.Equals(accepted.AttemptId, manifest.AttemptId, StringComparison.Ordinal) ||
            !string.Equals(accepted.BaselineSha256, manifest.BaselineSha256, StringComparison.Ordinal))
        {
            _logger.LogCritical(
                "A durable lease acceptance record does not match the active recovery transaction and is ignored. TransactionId={TransactionId}; LeaseTransactionId={LeaseTransactionId}.",
                manifest.TransactionId, accepted.TransactionId);
            return;
        }

        var remaining = accepted.DeadlineUtc - DateTimeOffset.UtcNow;
        if (remaining <= TimeSpan.Zero)
        {
            _logger.LogCritical(
                "Accepted kiosk session deadline has elapsed. TransactionId={TransactionId}; SessionId={SessionId}; AttemptId={AttemptId}. This observer does not terminate Edge or restore Windows policy; an independently verified release workflow is still required.",
                manifest.TransactionId, manifest.SessionId, manifest.AttemptId);
        }
        else
        {
            _logger.LogDebug(
                "Durable kiosk lease deadline is being observed offline. TransactionId={TransactionId}; RemainingSeconds={RemainingSeconds}.",
                manifest.TransactionId, Math.Ceiling(remaining.TotalSeconds));
        }
    }
}
