using System.Security.Cryptography;
using System.Text;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryCommandDispatcherTests
{
    [Fact]
    public async Task GetStatus_IsReadOnlyAndReturnsVerifiedJournalState()
    {
        var store = new FakeStore("Locked");
        var response = await new RecoveryCommandDispatcher(store).DispatchAsync(Command("GetStatus"), CancellationToken.None);
        Assert.Equal("Executed", response.Status);
        Assert.Equal("Locked", response.CurrentState);
        Assert.Null(response.ErrorCode);
        Assert.Equal(0, store.Transitions);
    }

    [Theory]
    [InlineData("ReleaseExam")]
    [InlineData("EmergencyRelease")]
    public async Task SignedReleaseCommand_RecordsDurableIntentButDoesNotExecuteRestore(string commandName)
    {
        var store = new FakeStore("Locked");
        var response = await new RecoveryCommandDispatcher(store).DispatchAsync(Command(commandName), CancellationToken.None);
        Assert.Equal("ReleaseIntentRecorded", response.Status);
        Assert.Equal("RestoreExecutionNotEnabled", response.ErrorCode);
        var expectedIntent = commandName == "EmergencyRelease" ? "EmergencyReleaseRequested" : "ReleaseRequested";
        Assert.Equal(expectedIntent, response.CurrentState);
        Assert.Equal(1, store.Transitions);
        Assert.Equal(new[] { "Captured", "Locked", expectedIntent }, store.States);
        Assert.NotNull(response.Readiness);
        Assert.False(response.Readiness!.IsReady);
        Assert.NotEmpty(response.Readiness.BlockingReasons);
        Assert.Contains(response.Readiness.BlockingReasons,
            reason => reason.Contains("Windows 10/11", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("ReleaseExam", "ReleaseRequested")]
    [InlineData("EmergencyRelease", "EmergencyReleaseRequested")]
    public async Task RepeatedReleaseCommand_DoesNotDuplicateReleaseIntent(string commandName, string intentState)
    {
        var store = new FakeStore(intentState);
        var response = await new RecoveryCommandDispatcher(store).DispatchAsync(Command(commandName), CancellationToken.None);
        Assert.Equal("ReleaseIntentRecorded", response.Status);
        Assert.Equal(intentState, response.CurrentState);
        Assert.Equal(0, store.Transitions);
    }

    [Theory]
    [InlineData("ReleaseExam", "EmergencyReleaseRequested")]
    [InlineData("EmergencyRelease", "ReleaseRequested")]
    public async Task ConflictingReleaseCommand_IsRejectedWithoutChangingTheRecordedIntent(
        string commandName, string existingIntent)
    {
        var store = new FakeStore(existingIntent);
        var response = await new RecoveryCommandDispatcher(store).DispatchAsync(
            Command(commandName), CancellationToken.None);

        Assert.Equal("VerifiedNotExecuted", response.Status);
        Assert.Equal("ConflictingReleaseIntentAlreadyRecorded", response.ErrorCode);
        Assert.Equal(existingIntent, response.CurrentState);
        Assert.Equal(0, store.Transitions);
    }

    [Fact]
    public async Task EmergencyRelease_FromRecoveryRequired_RequiresAdministratorReview()
    {
        var store = new FakeStore("RecoveryRequired");
        var response = await new RecoveryCommandDispatcher(store).DispatchAsync(Command("EmergencyRelease"), CancellationToken.None);
        Assert.Equal("VerifiedNotExecuted", response.Status);
        Assert.Equal("RecoveryRequiresAdministratorReview", response.ErrorCode);
        Assert.Equal("RecoveryRequired", response.CurrentState);
        Assert.Equal(0, store.Transitions);
    }

    [Theory]
    [InlineData("RecoveryRequired", "RecoveryRequiresAdministratorReview")]
    [InlineData("Restoring", "RecoveryAlreadyInProgress")]
    public async Task UnresolvedOrInProgressRecovery_IsNotAdvancedByAnotherReleaseCommand(
        string state, string expectedReason)
    {
        var store = new FakeStore(state);
        var response = await new RecoveryCommandDispatcher(store).DispatchAsync(Command("EmergencyRelease"), CancellationToken.None);
        Assert.Equal("VerifiedNotExecuted", response.Status);
        Assert.Equal(expectedReason, response.ErrorCode);
        Assert.Equal(state, response.CurrentState);
        Assert.Equal(0, store.Transitions);
    }

    [Fact]
    public async Task GetStatus_ReturnsReadOnlyEmptyDiagnosticWhenNoTransactionExists()
    {
        var store = new FakeStore(null);
        var diagnostics = new RecoveryStatusDiagnosticCoordinator(
            store, new RecoveryReleaseOrchestrationCoordinator());
        var dispatcher = new RecoveryCommandDispatcher(
            store,
            new RecoveryReleaseReadinessCoordinator(new UnverifiedWindowsReleaseAcceptanceProvider()),
            diagnostics);

        var response = await dispatcher.DispatchAsync(Command("GetStatus"), CancellationToken.None);

        Assert.Equal("Executed", response.Status);
        Assert.Null(response.CurrentState);
        Assert.Null(response.ErrorCode);
        Assert.NotNull(response.Diagnostic);
        Assert.False(response.Diagnostic!.HasActiveTransaction);
        Assert.Equal("NoActiveRecoveryTransaction", response.Diagnostic.RecommendedNextStep);
        Assert.False(response.Diagnostic.RestoreExecutionEnabled);
        Assert.False(response.Diagnostic.RebootRequested);
        Assert.False(response.Diagnostic.TerminalCompletionAllowed);
        Assert.Equal(0, store.Transitions);
    }

    private static VerifiedRecoveryCommand Command(string name)
    {
        var now = DateTimeOffset.UtcNow;
        var payload = new RecoveryCommandPayload(
            1, "33333333-3333-4333-8333-333333333333", "device-01",
            "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222",
            name, now.ToString("O"), now.AddMinutes(1).ToString("O"),
            new string('n', 32), name == "EmergencyRelease" ? "Approved emergency recovery" : null);
        return new VerifiedRecoveryCommand("test-key", payload, now);
    }

    private sealed class FakeStore : IProtectedRecoveryTransactionStore
    {
        private string? _state;
        public int Transitions { get; private set; }
        public List<string> States { get; } = new();

        public FakeStore(string? state)
        {
            _state = state;
            if (state is not null)
            {
                States.Add("Captured");
                if (state != "Captured") States.Add(state);
            }
        }

        public Task CreateAsync(RecoveryTransactionManifest manifest, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<RecoveryTransactionManifest?> ReadActiveAsync(CancellationToken cancellationToken)
        {
            const string snapshot = "{}";
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(snapshot))).ToLowerInvariant();
            return Task.FromResult(_state is null ? null : new RecoveryTransactionManifest(
                1, "11111111-1111-4111-8111-111111111111", "device-01",
                "22222222-2222-4222-8222-222222222222", DateTimeOffset.UtcNow.ToString("O"),
                snapshot, hash));
        }

        public Task<IReadOnlyList<RecoveryTransactionJournalEntry>> ReadJournalAsync(string transactionId, CancellationToken cancellationToken)
        {
            IReadOnlyList<RecoveryTransactionJournalEntry> entries = _state is null
                ? Array.Empty<RecoveryTransactionJournalEntry>()
                : States.Select((state, index) => new RecoveryTransactionJournalEntry(
                    index + 1, transactionId, state, DateTimeOffset.UtcNow.ToString("O"),
                    new string('0', 64), new string('b', 64))).ToArray();
            return Task.FromResult(entries);
        }

        public Task<RecoveryTransactionJournalEntry> TransitionAsync(string transactionId, string nextState, CancellationToken cancellationToken)
        {
            if (!((_state == "Locked" && nextState is "ReleaseRequested" or "EmergencyReleaseRequested") ||
                  (_state == "RecoveryRequired" && nextState == "EmergencyReleaseRequested")))
                throw new InvalidOperationException("Unexpected test transition.");
            _state = nextState;
            States.Add(nextState);
            Transitions++;
            return Task.FromResult(new RecoveryTransactionJournalEntry(
                States.Count, transactionId, nextState, DateTimeOffset.UtcNow.ToString("O"),
                new string('0', 64), new string('b', 64)));
        }

        public Task<RecoveryTransactionJournalEntry> CompleteVerifiedRestorationAsync(
            string transactionId, long expectedJournalSequence, string expectedJournalEntrySha256,
            CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<RecoveryAdapterProgressEntry> RecordAdapterProgressAsync(
            string transactionId, string adapterId, string stage, CancellationToken cancellationToken) => throw new NotSupportedException();
        public Task<IReadOnlyList<RecoveryAdapterProgressEntry>> ReadAdapterProgressAsync(
            string transactionId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<RecoveryAdapterProgressEntry>>(Array.Empty<RecoveryAdapterProgressEntry>());
    }
}
