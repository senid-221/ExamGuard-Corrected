using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

public sealed record RecoveryBaselineTransactionRequest(
    string TransactionId,
    string DeviceId,
    string SessionId,
    string AttemptId);

/// <summary>
/// Explicitly persists a validated read-only baseline as a Captured transaction.
/// This factory never applies kiosk policy or executes recovery commands.
/// </summary>
public sealed class RecoveryBaselineTransactionFactory
{
    private readonly IWindowsReadOnlyRecoveryBaselineCapture _capture;
    private readonly IProtectedRecoveryTransactionStore _store;

    public RecoveryBaselineTransactionFactory(
        IWindowsReadOnlyRecoveryBaselineCapture capture,
        IProtectedRecoveryTransactionStore store)
    {
        _capture = capture ?? throw new ArgumentNullException(nameof(capture));
        _store = store ?? throw new ArgumentNullException(nameof(store));
    }

    public async Task<RecoveryTransactionManifest> CaptureAndCreateAsync(
        RecoveryBaselineTransactionRequest request,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (!Guid.TryParse(request.TransactionId, out _) ||
            !Guid.TryParse(request.SessionId, out _) ||
            !Guid.TryParse(request.AttemptId, out _) ||
            string.IsNullOrWhiteSpace(request.DeviceId) ||
            request.DeviceId.Length > 256)
            throw new InvalidDataException("Transaction, session, and device identity must be valid.");

        cancellationToken.ThrowIfCancellationRequested();
        var captured = await _capture.CaptureAsync(cancellationToken);
        cancellationToken.ThrowIfCancellationRequested();

        if (captured.CapturedAtUtc.Offset != TimeSpan.Zero)
            throw new InvalidDataException("Captured baseline timestamp must be UTC.");

        RecoveryBaselineStateValidator.Validate("AssignedAccess", captured.AssignedAccessState);
        RecoveryBaselineStateValidator.Validate("KeyboardFilter", captured.KeyboardFilterState);

        var snapshot = new
        {
            schemaVersion = 2,
            transactionId = request.TransactionId,
            deviceId = request.DeviceId,
            sessionId = request.SessionId,
            attemptId = request.AttemptId,
            capturedAtUtc = captured.CapturedAtUtc.ToString("O"),
            adapters = new[]
            {
                new { adapter = "AssignedAccess", originalState = captured.AssignedAccessState },
                new { adapter = "KeyboardFilter", originalState = captured.KeyboardFilterState }
            }
        };

        var json = JsonSerializer.Serialize(snapshot, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(json))).ToLowerInvariant();
        var manifest = new RecoveryTransactionManifest(
            2, request.TransactionId, request.DeviceId, request.SessionId,
            DateTimeOffset.UtcNow.ToString("O"), json, hash, request.AttemptId);

        await _store.CreateAsync(manifest, cancellationToken);
        return manifest;
    }
}
