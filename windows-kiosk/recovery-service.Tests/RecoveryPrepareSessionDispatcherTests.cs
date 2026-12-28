using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryPrepareSessionDispatcherTests
{
    [Fact]
    public async Task PrepareSession_CapturesAndPersistsBaselineBoundToAttempt()
    {
        var store = new InMemoryStore();
        var capture = new FakeCapture();
        var factory = new RecoveryBaselineTransactionFactory(capture, store);
        var dispatcher = new RecoveryCommandDispatcher(
            store,
            new RecoveryReleaseReadinessCoordinator(new UnverifiedWindowsReleaseAcceptanceProvider()),
            null,
            factory);
        var payload = Payload();
        var response = await dispatcher.DispatchAsync(
            new VerifiedRecoveryCommand("test-key", payload, DateTimeOffset.UtcNow),
            CancellationToken.None);

        Assert.Equal("BaselineCaptured", response.Status);
        Assert.Equal("Captured", response.CurrentState);
        Assert.Equal(payload.TransactionId, response.TransactionId);
        Assert.Equal(payload.DeviceId, response.DeviceId);
        Assert.Equal(payload.SessionId, response.SessionId);
        Assert.Equal(payload.AttemptId, response.AttemptId);
        Assert.Equal(1, response.JournalSequence);
        Assert.NotNull(response.BaselineSha256);
        Assert.NotNull(response.JournalEntrySha256);
        Assert.Equal(1, capture.Calls);

        var active = await store.ReadActiveAsync(CancellationToken.None);
        Assert.NotNull(active);
        Assert.Equal(payload.AttemptId, active!.AttemptId);
        using var snapshot = JsonDocument.Parse(active.BaselineSnapshotJson);
        Assert.Equal(2, snapshot.RootElement.GetProperty("schemaVersion").GetInt32());
        Assert.Equal(payload.AttemptId, snapshot.RootElement.GetProperty("attemptId").GetString());
        Assert.Equal(payload.TransactionId, snapshot.RootElement.GetProperty("transactionId").GetString());
        Assert.Equal(payload.DeviceId, snapshot.RootElement.GetProperty("deviceId").GetString());
        Assert.Equal(payload.SessionId, snapshot.RootElement.GetProperty("sessionId").GetString());
    }

    [Fact]
    public async Task PrepareSession_RefusesSecondActiveTransactionBeforeCapturing()
    {
        var store = new InMemoryStore();
        await store.CreateAsync(Manifest("old-session"), CancellationToken.None);
        var capture = new FakeCapture();
        var factory = new RecoveryBaselineTransactionFactory(capture, store);
        var dispatcher = new RecoveryCommandDispatcher(
            store,
            new RecoveryReleaseReadinessCoordinator(new UnverifiedWindowsReleaseAcceptanceProvider()),
            null,
            factory);

        var response = await dispatcher.DispatchAsync(
            new VerifiedRecoveryCommand("test-key", Payload(), DateTimeOffset.UtcNow),
            CancellationToken.None);

        Assert.Equal("VerifiedNotExecuted", response.Status);
        Assert.Equal("AnotherRecoveryTransactionIsActive", response.ErrorCode);
        Assert.Equal(0, capture.Calls);
    }

    private static RecoveryCommandPayload Payload() => new(
        1,
        "33333333-3333-4333-8333-333333333333",
        "device-01",
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
        "PrepareSession",
        DateTimeOffset.UtcNow.ToString("O"),
        DateTimeOffset.UtcNow.AddMinutes(1).ToString("O"),
        new string('n', 32),
        null,
        "44444444-4444-4444-8444-444444444444");

    private static RecoveryTransactionManifest Manifest(string sessionId)
    {
        const string snapshot = "{\"schemaVersion\":1,\"adapters\":[]}";
        return new RecoveryTransactionManifest(
            1, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "device-01", sessionId,
            DateTimeOffset.UtcNow.ToString("O"), snapshot,
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(snapshot))).ToLowerInvariant());
    }

    private sealed class FakeCapture : IWindowsReadOnlyRecoveryBaselineCapture
    {
        public int Calls { get; private set; }

        public Task<WindowsRecoveryBaselineCapture> CaptureAsync(CancellationToken cancellationToken)
        {
            Calls++;
            using var assigned = JsonDocument.Parse("{\"wasConfigured\":false,\"profileXml\":null}");
            using var keyboard = JsonDocument.Parse("{\"featureEnabled\":false,\"rules\":[{\"key\":\"Predefined:Ctrl+Alt+Del\",\"action\":\"Enabled\",\"originalValue\":false}]}");
            return Task.FromResult(new WindowsRecoveryBaselineCapture(
                assigned.RootElement.Clone(), keyboard.RootElement.Clone(), DateTimeOffset.UtcNow));
        }
    }

    private sealed class InMemoryStore : IProtectedRecoveryTransactionStore
    {
        private RecoveryTransactionManifest? _active;
        private readonly List<RecoveryTransactionJournalEntry> _journal = new();

        public Task CreateAsync(RecoveryTransactionManifest manifest, CancellationToken cancellationToken)
        {
            if (_active is not null) throw new InvalidOperationException("An active recovery transaction already exists.");
            _active = manifest;
            _journal.Add(new RecoveryTransactionJournalEntry(
                1, manifest.TransactionId, "Captured", DateTimeOffset.UtcNow.ToString("O"),
                new string('0', 64), new string('a', 64)));
            return Task.CompletedTask;
        }

        public Task<RecoveryTransactionManifest?> ReadActiveAsync(CancellationToken cancellationToken) =>
            Task.FromResult(_active);

        public Task<IReadOnlyList<RecoveryTransactionJournalEntry>> ReadJournalAsync(
            string transactionId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<RecoveryTransactionJournalEntry>>(
                _journal.Where(entry => entry.TransactionId == transactionId).ToArray());

        public Task<RecoveryAdapterProgressEntry> RecordAdapterProgressAsync(
            string transactionId, string adapterId, string stage, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<IReadOnlyList<RecoveryAdapterProgressEntry>> ReadAdapterProgressAsync(
            string transactionId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<RecoveryAdapterProgressEntry>>(Array.Empty<RecoveryAdapterProgressEntry>());

        public Task<RecoveryTransactionJournalEntry> TransitionAsync(
            string transactionId, string nextState, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<RecoveryTransactionJournalEntry> CompleteVerifiedRestorationAsync(
            string transactionId, long expectedJournalSequence, string expectedJournalEntrySha256,
            CancellationToken cancellationToken) => throw new NotSupportedException();
    }
}
