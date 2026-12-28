using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryBaselineTransactionFactoryTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "ExamGuardFactoryTests", Guid.NewGuid().ToString("N"));

    [Fact]
    public async Task CreatesCapturedManifestFromValidatedBaselineWithoutApplyingPolicy()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardFactory-" + Guid.NewGuid().ToString("N"));
        var capture = new FakeCapture(CreateValidCapture());
        var factory = new RecoveryBaselineTransactionFactory(capture, store);
        var request = new RecoveryBaselineTransactionRequest(
            Guid.NewGuid().ToString(), "school-device-01", Guid.NewGuid().ToString(), Guid.NewGuid().ToString());

        var manifest = await factory.CaptureAndCreateAsync(request, CancellationToken.None);

        Assert.Equal(request.TransactionId, manifest.TransactionId);
        Assert.Equal(manifest.BaselineSha256,
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(manifest.BaselineSnapshotJson))).ToLowerInvariant());
        var active = await store.ReadActiveAsync(CancellationToken.None);
        Assert.NotNull(active);
        using var document = JsonDocument.Parse(active!.BaselineSnapshotJson);
        Assert.Equal(2, manifest.SchemaVersion);
        Assert.Equal(request.AttemptId, manifest.AttemptId);
        Assert.Equal(2, document.RootElement.GetProperty("schemaVersion").GetInt32());
        Assert.Equal(request.AttemptId, document.RootElement.GetProperty("attemptId").GetString());
        Assert.Equal(request.DeviceId, document.RootElement.GetProperty("deviceId").GetString());
        Assert.Equal(request.SessionId, document.RootElement.GetProperty("sessionId").GetString());
        Assert.Equal(2, document.RootElement.GetProperty("adapters").GetArrayLength());

        // The factory output must be accepted by the same strict pre-lockdown verifier
        // that gates future policy application; this catches schema drift early.
        var verifier = new RecoveryBaselinePreLockdownVerifier(store);
        var verified = await verifier.VerifyActiveBaselineAsync(
            request.DeviceId, request.SessionId, CancellationToken.None);
        Assert.Equal(request.TransactionId, verified.TransactionId);
        Assert.Equal(request.AttemptId, verified.AttemptId);
        var history = await store.ReadJournalAsync(request.TransactionId, CancellationToken.None);
        Assert.Single(history);
        Assert.Equal("Captured", history[0].State);
        Assert.Equal(1, capture.Calls);
    }

    [Fact]
    public async Task RejectsInvalidCapturedStateBeforeCreatingAnyTransaction()
    {
        using var assignedDoc = JsonDocument.Parse("{\"wasConfigured\":true,\"profileXml\":null}");
        using var keyboardDoc = JsonDocument.Parse("{\"featureEnabled\":false,\"rules\":[]}");
        var capture = new FakeCapture(new WindowsRecoveryBaselineCapture(
            assignedDoc.RootElement.Clone(), keyboardDoc.RootElement.Clone(), DateTimeOffset.UtcNow));
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardFactory-" + Guid.NewGuid().ToString("N"));
        var factory = new RecoveryBaselineTransactionFactory(capture, store);

        await Assert.ThrowsAsync<InvalidDataException>(() => factory.CaptureAndCreateAsync(
            new RecoveryBaselineTransactionRequest(Guid.NewGuid().ToString(), "device", Guid.NewGuid().ToString(), Guid.NewGuid().ToString()),
            CancellationToken.None));
        Assert.Null(await store.ReadActiveAsync(CancellationToken.None));
    }

    [Fact]
    public async Task RejectsInvalidIdentityBeforeCallingCapture()
    {
        var capture = new FakeCapture(CreateValidCapture());
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardFactory-" + Guid.NewGuid().ToString("N"));
        var factory = new RecoveryBaselineTransactionFactory(capture, store);

        await Assert.ThrowsAsync<InvalidDataException>(() => factory.CaptureAndCreateAsync(
            new RecoveryBaselineTransactionRequest("not-a-guid", "device", Guid.NewGuid().ToString(), Guid.NewGuid().ToString()),
            CancellationToken.None));
        Assert.Equal(0, capture.Calls);
    }

    private static WindowsRecoveryBaselineCapture CreateValidCapture()
    {
        using var assigned = JsonDocument.Parse("{\"wasConfigured\":false,\"profileXml\":null}");
        using var keyboard = JsonDocument.Parse("{\"featureEnabled\":false,\"rules\":[{\"key\":\"Predefined:Ctrl+Alt+Del\",\"action\":\"Enabled\",\"originalValue\":false}]}");
        return new WindowsRecoveryBaselineCapture(
            assigned.RootElement.Clone(), keyboard.RootElement.Clone(), DateTimeOffset.UtcNow);
    }

    private sealed class FakeCapture(WindowsRecoveryBaselineCapture result) : IWindowsReadOnlyRecoveryBaselineCapture
    {
        public int Calls { get; private set; }

        public Task<WindowsRecoveryBaselineCapture> CaptureAsync(CancellationToken cancellationToken)
        {
            Calls++;
            return Task.FromResult(result);
        }
    }

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }
}
