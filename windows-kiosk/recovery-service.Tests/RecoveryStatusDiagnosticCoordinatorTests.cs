using System.Security.Cryptography;
using System.Text;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryStatusDiagnosticCoordinatorTests
{
    [Fact]
    public async Task NoActiveTransactionReturnsSafeEmptyDiagnostic()
    {
        var coordinator = new RecoveryStatusDiagnosticCoordinator(
            new FakeStore(null, "Captured", Array.Empty<RecoveryAdapterProgressEntry>()),
            new RecoveryReleaseOrchestrationCoordinator());

        var status = await coordinator.GetStatusAsync(CancellationToken.None);

        Assert.False(status.HasActiveTransaction);
        Assert.Equal("NoActiveRecoveryTransaction", status.RecommendedNextStep);
        Assert.False(status.RestoreExecutionEnabled);
        Assert.False(status.RebootRequested);
        Assert.False(status.TerminalCompletionAllowed);
    }

    [Fact]
    public async Task ReleaseRequestedReportsAcceptanceBlockersAndWaitStep()
    {
        var store = new FakeStore("11111111-1111-4111-8111-111111111111",
            "ReleaseRequested", Array.Empty<RecoveryAdapterProgressEntry>());
        var coordinator = new RecoveryStatusDiagnosticCoordinator(store, new RecoveryReleaseOrchestrationCoordinator());

        var status = await coordinator.GetStatusAsync(CancellationToken.None);

        Assert.True(status.HasActiveTransaction);
        Assert.Equal("ReleaseRequested", status.CurrentState);
        Assert.Equal("AwaitWindowsAcceptanceEvidence", status.RecommendedNextStep);
        Assert.NotEmpty(status.BlockingReasons);
        Assert.Contains(status.BlockingReasons,
            reason => reason.Contains("Representative Windows 10/11", StringComparison.Ordinal));
        Assert.Contains(status.BlockingReasons,
            reason => reason.Contains("Assigned Access and Keyboard Filter", StringComparison.Ordinal));
        Assert.False(status.PlatformAdminReviewRequired);
        Assert.NotNull(status.ReadinessAssessedAtUtc);
        Assert.Equal(TimeSpan.Zero, status.ReadinessAssessedAtUtc!.Value.Offset);
        AssertAllExecutionDisabled(status);
    }

    [Fact]
    public async Task EmergencyReleaseReadinessTimestampIsUtc()
    {
        var store = new FakeStore("11111111-1111-4111-8111-111111111111",
            "EmergencyReleaseRequested", Array.Empty<RecoveryAdapterProgressEntry>());
        var coordinator = new RecoveryStatusDiagnosticCoordinator(store, new RecoveryReleaseOrchestrationCoordinator());

        var status = await coordinator.GetStatusAsync(CancellationToken.None);

        Assert.True(status.HasActiveTransaction);
        Assert.Equal("EmergencyReleaseRequested", status.CurrentState);
        Assert.NotEmpty(status.BlockingReasons);
        Assert.Contains(status.BlockingReasons,
            reason => reason.Contains("Representative Windows 10/11", StringComparison.Ordinal));
        Assert.Contains(status.BlockingReasons,
            reason => reason.Contains("Platform Admin emergency recovery path", StringComparison.Ordinal));
        Assert.NotNull(status.ReadinessAssessedAtUtc);
        Assert.Equal(TimeSpan.Zero, status.ReadinessAssessedAtUtc!.Value.Offset);
        Assert.False(status.PlatformAdminReviewRequired);
        AssertAllExecutionDisabled(status);
    }

    [Fact]
    public async Task EmergencyReleaseRequestedAlsoReportsAcceptanceBlockers()
    {
        var store = new FakeStore("11111111-1111-4111-8111-111111111111",
            "EmergencyReleaseRequested", Array.Empty<RecoveryAdapterProgressEntry>());
        var coordinator = new RecoveryStatusDiagnosticCoordinator(store, new RecoveryReleaseOrchestrationCoordinator());

        var status = await coordinator.GetStatusAsync(CancellationToken.None);

        Assert.True(status.HasActiveTransaction);
        Assert.Equal("EmergencyReleaseRequested", status.CurrentState);
        Assert.NotEmpty(status.BlockingReasons);
        Assert.Contains(status.BlockingReasons,
            reason => reason.Contains("Representative Windows 10/11", StringComparison.Ordinal));
        Assert.Contains(status.BlockingReasons,
            reason => reason.Contains("Platform Admin emergency recovery path", StringComparison.Ordinal));
        Assert.False(status.PlatformAdminReviewRequired);
        AssertAllExecutionDisabled(status);
    }

    [Fact]
    public async Task RecoveryRequiredFlagsPlatformAdminReview()
    {
        var store = new FakeStore("11111111-1111-4111-8111-111111111111",
            "RecoveryRequired", Array.Empty<RecoveryAdapterProgressEntry>());
        var coordinator = new RecoveryStatusDiagnosticCoordinator(store, new RecoveryReleaseOrchestrationCoordinator());

        var status = await coordinator.GetStatusAsync(CancellationToken.None);

        Assert.Equal("RecoveryRequired", status.CurrentState);
        Assert.True(status.PlatformAdminReviewRequired);
        Assert.Equal("PlatformAdminReviewRequired", status.RecommendedNextStep);
        AssertAllExecutionDisabled(status);
    }

    [Fact]
    public async Task RestoringReportsLatestProgressPerAdapterWithoutExecuting()
    {
        var transactionId = "11111111-1111-4111-8111-111111111111";
        var first = Progress(1, transactionId, "AssignedAccess", "RestoreStarted");
        var second = Progress(2, transactionId, "AssignedAccess", "RestoreCompleted", first.EntrySha256);
        var progress = new[] { first, second };
        var store = new FakeStore(transactionId, "Restoring", progress);
        var coordinator = new RecoveryStatusDiagnosticCoordinator(store, new RecoveryReleaseOrchestrationCoordinator());

        var status = await coordinator.GetStatusAsync(CancellationToken.None);

        Assert.Equal("Restoring", status.CurrentState);
        Assert.Equal("RestoreCompleted", status.AdapterProgress["AssignedAccess"]);
        Assert.Equal("ResumeFromDurableAdapterProgressAfterAcceptance", status.RecommendedNextStep);
        AssertAllExecutionDisabled(status);
    }

    [Theory]
    [InlineData("active", "ActiveTransactionReadFailed")]
    [InlineData("journal", "JournalReadFailed")]
    [InlineData("progress", "AdapterProgressReadFailed")]
    public async Task ReadFailureReturnsUnavailableAndRequiresAdminReview(string failure, string expectedCode)
    {
        var store = new FakeStore(
            "11111111-1111-4111-8111-111111111111",
            "ReleaseRequested",
            Array.Empty<RecoveryAdapterProgressEntry>(),
            failure);
        var coordinator = new RecoveryStatusDiagnosticCoordinator(
            store, new RecoveryReleaseOrchestrationCoordinator());

        var status = await coordinator.GetStatusAsync(CancellationToken.None);

        Assert.False(status.ReadSucceeded);
        Assert.Equal(expectedCode, status.DiagnosticErrorCode);
        Assert.Equal("PlatformAdminReviewRequired", status.RecommendedNextStep);
        Assert.True(status.PlatformAdminReviewRequired);
        Assert.NotEmpty(status.BlockingReasons);
        AssertAllExecutionDisabled(status);
    }

    [Theory]
    [InlineData("schema")]
    [InlineData("device")]
    [InlineData("created")]
    [InlineData("baseline-hash")]
    [InlineData("baseline-content")]
    public async Task InvalidManifestReturnsUnavailableAndRequiresAdminReview(string invalidField)
    {
        const string transactionId = "11111111-1111-4111-8111-111111111111";
        const string snapshot = "{}";
        var validHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(snapshot))).ToLowerInvariant();
        var manifest = new RecoveryTransactionManifest(
            1, transactionId, "device-01", "22222222-2222-4222-8222-222222222222",
            DateTimeOffset.UtcNow.ToString("O"), snapshot, validHash);
        manifest = invalidField switch
        {
            "schema" => manifest with { SchemaVersion = 2 },
            "device" => manifest with { DeviceId = " " },
            "created" => manifest with { CreatedAtUtc = "invalid" },
            "baseline-hash" => manifest with { BaselineSha256 = new string('0', 64) },
            "baseline-content" => manifest with { BaselineSnapshotJson = "{\"changed\":true}" },
            _ => throw new ArgumentOutOfRangeException(nameof(invalidField))
        };
        var store = new FakeStore(transactionId, "ReleaseRequested",
            Array.Empty<RecoveryAdapterProgressEntry>(), manifestOverride: manifest);
        var coordinator = new RecoveryStatusDiagnosticCoordinator(
            store, new RecoveryReleaseOrchestrationCoordinator());

        var status = await coordinator.GetStatusAsync(CancellationToken.None);

        Assert.False(status.ReadSucceeded);
        Assert.Equal("RecoveryManifestValidationFailed", status.DiagnosticErrorCode);
        Assert.True(status.PlatformAdminReviewRequired);
        Assert.Equal("PlatformAdminReviewRequired", status.RecommendedNextStep);
        AssertAllExecutionDisabled(status);
    }

    [Fact]
    public async Task CancellationIsNotConvertedIntoUnavailableDiagnostic()
    {
        var store = new FakeStore(null, "Captured", Array.Empty<RecoveryAdapterProgressEntry>(), "active");
        var coordinator = new RecoveryStatusDiagnosticCoordinator(
            store, new RecoveryReleaseOrchestrationCoordinator());
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            coordinator.GetStatusAsync(cancellation.Token));
    }

    private static void AssertAllExecutionDisabled(RecoveryStatusDiagnostic status)
    {
        Assert.False(status.RestoreExecutionEnabled);
        Assert.False(status.RebootRequested);
        Assert.False(status.TerminalCompletionAllowed);
    }

    private static RecoveryAdapterProgressEntry Progress(
        long sequence, string transactionId, string adapter, string stage, string? previousHash = null)
    {
        var timestamp = DateTimeOffset.UtcNow.ToString("O");
        var previous = previousHash ?? new string('0', 64);
        var input = $"{sequence}\n{transactionId}\n{adapter}\n{stage}\n{timestamp}\n{previous}";
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input))).ToLowerInvariant();
        return new RecoveryAdapterProgressEntry(sequence, transactionId, adapter, stage,
            timestamp, previous, hash);
    }

    private sealed class FakeStore : IProtectedRecoveryTransactionStore
    {
        private readonly string? _transactionId;
        private readonly string _state;
        private readonly IReadOnlyList<RecoveryAdapterProgressEntry> _progress;
        private readonly string? _failure;
        private readonly RecoveryTransactionManifest? _manifestOverride;

        public FakeStore(string? transactionId, string state, IReadOnlyList<RecoveryAdapterProgressEntry> progress,
            string? failure = null, RecoveryTransactionManifest? manifestOverride = null)
        {
            _transactionId = transactionId;
            _state = state;
            _progress = progress;
            _failure = failure;
            _manifestOverride = manifestOverride;
        }

        public Task<RecoveryTransactionManifest?> ReadActiveAsync(CancellationToken token)
        {
            if (_failure == "active") throw new IOException("Simulated active pointer read failure.");
            if (_transactionId is null) return Task.FromResult<RecoveryTransactionManifest?>(null);
            if (_manifestOverride is not null)
                return Task.FromResult<RecoveryTransactionManifest?>(_manifestOverride);
            const string snapshot = "{}";
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(snapshot))).ToLowerInvariant();
            return Task.FromResult<RecoveryTransactionManifest?>(new RecoveryTransactionManifest(
                1, _transactionId, "device-01", "22222222-2222-4222-8222-222222222222",
                DateTimeOffset.UtcNow.ToString("O"), snapshot, hash));
        }

        public Task<IReadOnlyList<RecoveryTransactionJournalEntry>> ReadJournalAsync(string id, CancellationToken token)
        {
            if (_failure == "journal") throw new InvalidDataException("Simulated journal corruption.");
            var states = _state switch
            {
                "ReleaseRequested" => new[] { "Captured", "LockdownApplying", "Locked", "ReleaseRequested" },
                "EmergencyReleaseRequested" => new[] { "Captured", "LockdownApplying", "Locked", "EmergencyReleaseRequested" },
                "Restoring" => new[] { "Captured", "LockdownApplying", "Locked", "ReleaseRequested", "Restoring" },
                "RecoveryRequired" => new[] { "Captured", "RecoveryRequired" },
                _ => throw new ArgumentOutOfRangeException()
            };
            var entries = new List<RecoveryTransactionJournalEntry>(states.Length);
            var previousHash = new string('0', 64);
            for (var index = 0; index < states.Length; index++)
            {
                var sequence = index + 1L;
                var timestamp = DateTimeOffset.UtcNow.ToString("O");
                var state = states[index];
                var input = $"{sequence}\n{id}\n{state}\n{timestamp}\n{previousHash}";
                var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input))).ToLowerInvariant();
                entries.Add(new RecoveryTransactionJournalEntry(sequence, id, state, timestamp, previousHash, hash));
                previousHash = hash;
            }
            return Task.FromResult<IReadOnlyList<RecoveryTransactionJournalEntry>>(entries);
        }

        public Task<IReadOnlyList<RecoveryAdapterProgressEntry>> ReadAdapterProgressAsync(string id, CancellationToken token)
        {
            if (_failure == "progress") throw new IOException("Simulated adapter progress read failure.");
            return Task.FromResult(_progress);
        }

        public Task CreateAsync(RecoveryTransactionManifest manifest, CancellationToken token) => throw new NotSupportedException();
        public Task<RecoveryTransactionJournalEntry> TransitionAsync(string id, string state, CancellationToken token) => throw new NotSupportedException();
        public Task<RecoveryTransactionJournalEntry> CompleteVerifiedRestorationAsync(string id, long sequence, string hash, CancellationToken token) => throw new NotSupportedException();
        public Task<RecoveryAdapterProgressEntry> RecordAdapterProgressAsync(string id, string adapter, string stage, CancellationToken token) => throw new NotSupportedException();
    }
}
