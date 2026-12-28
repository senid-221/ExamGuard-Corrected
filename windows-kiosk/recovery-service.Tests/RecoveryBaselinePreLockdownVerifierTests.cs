using System.Text.Json;
using System.Security.Cryptography;
using System.Text;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryBaselinePreLockdownVerifierTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "ExamGuardPreLockdownTests", Guid.NewGuid().ToString("N"));

    [Fact]
    public async Task AcceptsCompleteIdentityBoundCapturedBaseline()
    {
        var store = NewStore();
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        var verifier = new RecoveryBaselinePreLockdownVerifier(store);

        var result = await verifier.VerifyActiveBaselineAsync(manifest.DeviceId, manifest.SessionId, CancellationToken.None);

        Assert.Equal(manifest.TransactionId, result.TransactionId);
        Assert.Equal(manifest.DeviceId, result.DeviceId);
        Assert.Equal(manifest.SessionId, result.SessionId);
        Assert.Equal(manifest.AttemptId, result.AttemptId);
        Assert.Equal(manifest.BaselineSha256, result.BaselineSha256);
        Assert.Equal(JsonValueKind.Object, result.AssignedAccessState.ValueKind);
        Assert.Equal(JsonValueKind.Object, result.KeyboardFilterState.ValueKind);
        Assert.Single(await store.ReadJournalAsync(manifest.TransactionId, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsWrongDeviceOrSession()
    {
        var store = NewStore();
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        var verifier = new RecoveryBaselinePreLockdownVerifier(store);

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            verifier.VerifyActiveBaselineAsync("another-device", manifest.SessionId, CancellationToken.None));
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            verifier.VerifyActiveBaselineAsync(manifest.DeviceId, Guid.NewGuid().ToString(), CancellationToken.None));
    }

    [Fact]
    public async Task RejectsTransactionThatHasAlreadyAdvancedPastCaptured()
    {
        var store = NewStore();
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "LockdownApplying", CancellationToken.None);
        var verifier = new RecoveryBaselinePreLockdownVerifier(store);

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            verifier.VerifyActiveBaselineAsync(manifest.DeviceId, manifest.SessionId, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsSnapshotWithUnknownOrDuplicateAdapter()
    {
        var manifest = CreateManifest(duplicateAdapters: true);
        var store = NewStore();
        await store.CreateAsync(manifest, CancellationToken.None);
        var verifier = new RecoveryBaselinePreLockdownVerifier(store);

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            verifier.VerifyActiveBaselineAsync(manifest.DeviceId, manifest.SessionId, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsSnapshotIdentityMismatchEvenWhenManifestHashIsValid()
    {
        const string snapshot = "{\"schemaVersion\":1,\"transactionId\":\"00000000-0000-0000-0000-000000000099\",\"deviceId\":\"device-1\",\"sessionId\":\"00000000-0000-0000-0000-000000000002\",\"capturedAtUtc\":\"2026-12-21T00:00:00+00:00\",\"adapters\":[{\"adapter\":\"AssignedAccess\",\"originalState\":{\"wasConfigured\":false,\"profileXml\":null}},{\"adapter\":\"KeyboardFilter\",\"originalState\":{\"featureEnabled\":false,\"rules\":[]}}]}";
        var manifest = CreateManifest(snapshot);
        var store = NewStore();
        await store.CreateAsync(manifest, CancellationToken.None);
        var verifier = new RecoveryBaselinePreLockdownVerifier(store);

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            verifier.VerifyActiveBaselineAsync(manifest.DeviceId, manifest.SessionId, CancellationToken.None));
    }

    [Fact]
    public async Task AcceptsV2BaselineOnlyWhenAttemptMatchesProtectedManifest()
    {
        var attemptId = Guid.NewGuid().ToString();
        var manifest = CreateManifest(attemptId: attemptId);
        var store = NewStore();
        await store.CreateAsync(manifest, CancellationToken.None);
        var verifier = new RecoveryBaselinePreLockdownVerifier(store);

        var result = await verifier.VerifyActiveBaselineAsync(
            manifest.DeviceId, manifest.SessionId, CancellationToken.None);

        Assert.Equal(2, manifest.SchemaVersion);
        Assert.Equal(attemptId, result.AttemptId);
    }

    [Fact]
    public async Task RejectsV2SnapshotAttemptMismatchEvenWhenManifestHashIsValid()
    {
        var attemptId = Guid.NewGuid().ToString();
        var otherAttemptId = Guid.NewGuid().ToString();
        var transactionId = Guid.NewGuid().ToString();
        var sessionId = Guid.NewGuid().ToString();
        const string deviceId = "device-1";
        var snapshot = JsonSerializer.Serialize(new
        {
            schemaVersion = 2,
            transactionId,
            deviceId,
            sessionId,
            attemptId = otherAttemptId,
            capturedAtUtc = "2026-12-21T00:00:00+00:00",
            adapters = new object[]
            {
                new { adapter = "AssignedAccess", originalState = new { wasConfigured = false, profileXml = (string?)null } },
                new { adapter = "KeyboardFilter", originalState = new { featureEnabled = false, rules = Array.Empty<object>() } }
            }
        }, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        var manifest = new RecoveryTransactionManifest(
            2, transactionId, deviceId, sessionId, DateTimeOffset.UtcNow.ToString("O"),
            snapshot, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(snapshot))).ToLowerInvariant(),
            attemptId);
        var store = NewStore();
        await store.CreateAsync(manifest, CancellationToken.None);
        var verifier = new RecoveryBaselinePreLockdownVerifier(store);

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            verifier.VerifyActiveBaselineAsync(manifest.DeviceId, manifest.SessionId, CancellationToken.None));
    }

    private ProtectedRecoveryTransactionStore NewStore() =>
        new(_root, "Local\\ExamGuardPreLockdown-" + Guid.NewGuid().ToString("N"));

    private static RecoveryTransactionManifest CreateManifest(
        string? snapshotOverride = null, bool duplicateAdapters = false, string? attemptId = null)
    {
        var transactionId = Guid.NewGuid().ToString();
        var sessionId = Guid.NewGuid().ToString();
        var schemaVersion = attemptId is null ? 1 : 2;
        var adapters = duplicateAdapters
            ? new object[]
            {
                new { adapter = "AssignedAccess", originalState = new { wasConfigured = false, profileXml = (string?)null } },
                new { adapter = "AssignedAccess", originalState = new { wasConfigured = false, profileXml = (string?)null } }
            }
            : new object[]
            {
                new { adapter = "AssignedAccess", originalState = new { wasConfigured = false, profileXml = (string?)null } },
                new { adapter = "KeyboardFilter", originalState = new { featureEnabled = false, rules = Array.Empty<object>() } }
            };
        object snapshotModel = attemptId is null
            ? new
            {
                schemaVersion,
                transactionId,
                deviceId = "device-1",
                sessionId,
                capturedAtUtc = "2026-12-21T00:00:00+00:00",
                adapters
            }
            : new
            {
                schemaVersion,
                transactionId,
                deviceId = "device-1",
                sessionId,
                attemptId,
                capturedAtUtc = "2026-12-21T00:00:00+00:00",
                adapters
            };
        var snapshot = snapshotOverride ?? JsonSerializer.Serialize(
            snapshotModel, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        return new RecoveryTransactionManifest(
            schemaVersion, transactionId, "device-1", sessionId, DateTimeOffset.UtcNow.ToString("O"),
            snapshot, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(snapshot))).ToLowerInvariant(),
            attemptId);
    }

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }
}
