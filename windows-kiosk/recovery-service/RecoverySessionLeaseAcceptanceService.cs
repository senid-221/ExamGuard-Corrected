using System.Security.Cryptography;
using System.Text;

namespace ExamGuard.RecoveryService;

public sealed record AcceptedRecoverySessionLease(
    VerifiedRecoverySessionLease Lease,
    RecoverySessionLeaseAcceptanceRecord Acceptance,
    bool AlreadyAccepted);

/// <summary>
/// Verifies a server-signed lease against the active, hash-verified schema-v2
/// baseline, then durably records its claims before returning success to the Agent.
/// </summary>
public sealed class RecoverySessionLeaseAcceptanceService
{
    private readonly IProtectedRecoveryTransactionStore _store;
    private readonly RecoveryBaselinePreLockdownVerifier _baselineVerifier;
    private readonly ITrustedLeasePublicKeyStore _publicKeys;
    private readonly IRecoverySessionLeaseAcceptanceStore _acceptanceStore;
    private readonly string _deviceId;

    public RecoverySessionLeaseAcceptanceService(
        IProtectedRecoveryTransactionStore store,
        RecoveryBaselinePreLockdownVerifier baselineVerifier,
        ITrustedLeasePublicKeyStore publicKeys,
        IRecoverySessionLeaseAcceptanceStore acceptanceStore,
        string deviceId)
    {
        _store = store ?? throw new ArgumentNullException(nameof(store));
        _baselineVerifier = baselineVerifier ?? throw new ArgumentNullException(nameof(baselineVerifier));
        _publicKeys = publicKeys ?? throw new ArgumentNullException(nameof(publicKeys));
        _acceptanceStore = acceptanceStore ?? throw new ArgumentNullException(nameof(acceptanceStore));
        if (!Guid.TryParseExact(deviceId, "D", out _))
            throw new ArgumentException("Configured device ID must be a UUID.", nameof(deviceId));
        _deviceId = deviceId;
    }

    public async Task<AcceptedRecoverySessionLease> AcceptActiveLeaseAsync(
        string lease,
        DateTimeOffset nowUtc,
        CancellationToken cancellationToken)
    {
        var manifest = await _store.ReadActiveAsync(cancellationToken)
            ?? throw new InvalidDataException("No active recovery transaction is available for this lease.");

        if (manifest.SchemaVersion != 2 || string.IsNullOrWhiteSpace(manifest.AttemptId) ||
            !Guid.TryParse(manifest.AttemptId, out _))
            throw new InvalidDataException("An attempt-bound schema-v2 recovery manifest is required.");

        if (!string.Equals(manifest.DeviceId, _deviceId, StringComparison.Ordinal))
            throw new InvalidDataException("Active recovery manifest belongs to a different device.");

        var baseline = await _baselineVerifier.VerifyActiveBaselineAsync(
            _deviceId, manifest.SessionId, cancellationToken);

        if (!string.Equals(baseline.TransactionId, manifest.TransactionId, StringComparison.Ordinal) ||
            !string.Equals(baseline.AttemptId, manifest.AttemptId, StringComparison.Ordinal))
            throw new InvalidDataException("Verified baseline transaction or attempt binding changed during lease validation.");

        var keyId = RecoverySessionLeaseVerifier.GetKeyId(lease);
        var publicKeyPem = _publicKeys.ReadPublicKeyPem(keyId);
        var expected = new RecoverySessionLeaseIdentity(
            _deviceId, baseline.SessionId, baseline.AttemptId!);
        var verified = RecoverySessionLeaseVerifier.Verify(
            lease, keyId, publicKeyPem, expected, nowUtc);

        var leaseHash = Convert.ToHexString(SHA256.HashData(new UTF8Encoding(false, true).GetBytes(lease)))
            .ToLowerInvariant();
        var acceptance = await _acceptanceStore.AcceptAsync(
            new RecoverySessionLeaseAcceptanceRecord(
                1,
                manifest.TransactionId,
                verified.DeviceId,
                verified.SessionId,
                verified.AttemptId,
                verified.InstitutionId,
                verified.ExamId,
                baseline.BaselineSha256,
                leaseHash,
                verified.IssuedAtUtc,
                verified.DeadlineUtc,
                nowUtc.ToUniversalTime()),
            cancellationToken);

        return new AcceptedRecoverySessionLease(verified, acceptance.Record, acceptance.AlreadyAccepted);
    }
}
