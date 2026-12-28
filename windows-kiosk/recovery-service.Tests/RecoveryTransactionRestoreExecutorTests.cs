using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryTransactionRestoreExecutorTests
{
    private const string Snapshot = """
    {
      "schemaVersion": 1,
      "transactionId": "transaction-123456",
      "deviceId": "device-123",
      "sessionId": "session-123",
      "capturedAtUtc": "2026-12-21T06:00:00.000Z",
      "adapters": [
        { "adapter": "AssignedAccess", "originalState": { "profileXml": null, "wasConfigured": false } },
        { "adapter": "KeyboardFilter", "originalState": { "featureEnabled": false, "rules": [] } }
      ]
    }
    """;

    [Fact]
    public async Task RestoresInReverseOrderAndVerifiesEachAdapter()
    {
        var order = new List<string>();
        var executor = CreateExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new FakeAdapter("AssignedAccess", order),
            new FakeAdapter("KeyboardFilter", order)
        });

        var result = await executor.RestoreAsync(Request(), CancellationToken.None);

        Assert.True(result.RestoredAndVerified);
        Assert.Equal(new[] { "KeyboardFilter", "AssignedAccess" }, order);
        Assert.Equal(new[] { "KeyboardFilter", "AssignedAccess" }, result.RestoredAdapters);
    }

    [Fact]
    public async Task RefusesRestoreBeforeAnyMutationWhenCurrentWindowsStateDiffersFromExamGuardLockdown()
    {
        var calls = new List<string>();
        var executor = CreateExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new FakeAdapter("AssignedAccess", calls),
            new PreflightRejectingAdapter("KeyboardFilter", calls)
        });
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            executor.RestoreAsync(Request(), CancellationToken.None));
        Assert.Empty(calls);
    }

    [Fact]
    public async Task RecordsEachAdapterRestoreAndVerificationProgressBeforeContinuing()
    {
        var progress = new InMemoryProgressStore();
        var executor = new RecoveryTransactionRestoreExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new FakeAdapter("AssignedAccess", new List<string>()),
            new FakeAdapter("KeyboardFilter", new List<string>())
        }, progress);

        await executor.RestoreAsync(Request(), CancellationToken.None);

        Assert.Equal(new[]
        {
            "KeyboardFilter:RestoreStarted",
            "KeyboardFilter:RestoreCompleted",
            "KeyboardFilter:VerificationPassed",
            "AssignedAccess:RestoreStarted",
            "AssignedAccess:RestoreCompleted",
            "AssignedAccess:VerificationPassed"
        }, progress.Stages);
    }

    [Fact]
    public async Task RecordsVerificationFailureAndStopsBeforeNextAdapter()
    {
        var progress = new InMemoryProgressStore();
        var calls = new List<string>();
        var executor = new RecoveryTransactionRestoreExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new RecordingAdapter("KeyboardFilter", calls, verify: false),
            new RecordingAdapter("AssignedAccess", calls)
        }, progress);

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            executor.RestoreAsync(Request(), CancellationToken.None));

        Assert.Equal(new[]
        {
            "KeyboardFilter:RestoreStarted",
            "KeyboardFilter:RestoreCompleted",
            "KeyboardFilter:VerificationFailed"
        }, progress.Stages);
        Assert.Equal(new[] { "restore:KeyboardFilter", "verify:KeyboardFilter" }, calls);
    }

    [Fact]
    public async Task RecordsRestoreFailureAndStopsBeforeVerification()
    {
        var progress = new InMemoryProgressStore();
        var calls = new List<string>();
        var executor = new RecoveryTransactionRestoreExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new ThrowingRestoreAdapter("KeyboardFilter", calls),
            new RecordingAdapter("AssignedAccess", calls)
        }, progress);

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            executor.RestoreAsync(Request(), CancellationToken.None));

        Assert.Equal(new[] { "KeyboardFilter:RestoreStarted", "KeyboardFilter:RestoreFailed" }, progress.Stages);
        Assert.Equal(new[] { "restore:KeyboardFilter" }, calls);
    }

    [Fact]
    public async Task ResumesAfterCrashAtRestoreStartedWithoutDuplicatingStartRecord()
    {
        var progress = new InMemoryProgressStore();
        progress.Seed("KeyboardFilter", "RestoreStarted");
        var calls = new List<string>();
        var executor = new RecoveryTransactionRestoreExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new RecordingAdapter("KeyboardFilter", calls),
            new RecordingAdapter("AssignedAccess", calls)
        }, progress);

        var result = await executor.RestoreAsync(Request(), CancellationToken.None);

        Assert.True(result.RestoredAndVerified);
        Assert.Equal(new[] { "restore:KeyboardFilter", "verify:KeyboardFilter", "restore:AssignedAccess", "verify:AssignedAccess" }, calls);
        Assert.Equal(new[]
        {
            "KeyboardFilter:RestoreCompleted",
            "KeyboardFilter:VerificationPassed",
            "AssignedAccess:RestoreStarted",
            "AssignedAccess:RestoreCompleted",
            "AssignedAccess:VerificationPassed"
        }, progress.Stages);
    }

    [Fact]
    public async Task ResumesAtVerificationAfterCrashFollowingRestoreCompleted()
    {
        var progress = new InMemoryProgressStore();
        progress.Seed("KeyboardFilter", "RestoreStarted");
        progress.Seed("KeyboardFilter", "RestoreCompleted");
        var calls = new List<string>();
        var executor = new RecoveryTransactionRestoreExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new RecordingAdapter("KeyboardFilter", calls),
            new RecordingAdapter("AssignedAccess", calls)
        }, progress);

        await executor.RestoreAsync(Request(), CancellationToken.None);

        Assert.Equal(new[] { "verify:KeyboardFilter", "restore:AssignedAccess", "verify:AssignedAccess" }, calls);
    }

    [Fact]
    public async Task SkipsAdapterAlreadyDurablyVerifiedAfterRestart()
    {
        var progress = new InMemoryProgressStore();
        progress.Seed("KeyboardFilter", "RestoreStarted");
        progress.Seed("KeyboardFilter", "RestoreCompleted");
        progress.Seed("KeyboardFilter", "VerificationPassed");
        var calls = new List<string>();
        var executor = new RecoveryTransactionRestoreExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new RecordingAdapter("KeyboardFilter", calls),
            new RecordingAdapter("AssignedAccess", calls)
        }, progress);

        await executor.RestoreAsync(Request(), CancellationToken.None);

        Assert.Equal(new[] { "restore:AssignedAccess", "verify:AssignedAccess" }, calls);
    }

    [Fact]
    public async Task RefusesToResumeAdapterWithTerminalFailureProgress()
    {
        var progress = new InMemoryProgressStore();
        progress.Seed("KeyboardFilter", "RestoreStarted");
        progress.Seed("KeyboardFilter", "RestoreFailed");
        var calls = new List<string>();
        var executor = new RecoveryTransactionRestoreExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new RecordingAdapter("KeyboardFilter", calls),
            new RecordingAdapter("AssignedAccess", calls)
        }, progress);

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            executor.RestoreAsync(Request(), CancellationToken.None));
        Assert.Empty(calls);
    }

    [Fact]
    public async Task RejectsTamperedProgressHashBeforeCallingAdapter()
    {
        var progress = new InMemoryProgressStore();
        progress.Seed("KeyboardFilter", "RestoreStarted");
        progress.TamperLastHash();
        var calls = new List<string>();
        var executor = new RecoveryTransactionRestoreExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new RecordingAdapter("KeyboardFilter", calls),
            new RecordingAdapter("AssignedAccess", calls)
        }, progress);
        await Assert.ThrowsAsync<InvalidDataException>(() => executor.RestoreAsync(Request(), CancellationToken.None));
        Assert.Empty(calls);
    }

    [Fact]
    public async Task RejectsIllegalProgressTransitionBeforeCallingAdapter()
    {
        var progress = new InMemoryProgressStore();
        progress.Seed("KeyboardFilter", "RestoreStarted");
        progress.Seed("KeyboardFilter", "VerificationPassed");
        var calls = new List<string>();
        var executor = new RecoveryTransactionRestoreExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new RecordingAdapter("KeyboardFilter", calls),
            new RecordingAdapter("AssignedAccess", calls)
        }, progress);
        await Assert.ThrowsAsync<InvalidDataException>(() => executor.RestoreAsync(Request(), CancellationToken.None));
        Assert.Empty(calls);
    }

    [Fact]
    public async Task RejectsSnapshotHashMismatchBeforeCallingAdapter()
    {
        var order = new List<string>();
        var executor = CreateExecutor(new[] { new FakeAdapter("AssignedAccess", order) });
        var request = Request() with { ExpectedBaselineSha256 = new string('0', 64) };

        await Assert.ThrowsAsync<InvalidDataException>(() => executor.RestoreAsync(request, CancellationToken.None));
        Assert.Empty(order);
    }

    [Fact]
    public async Task RejectsIncompleteBaselineBeforeAnyAdapterIsCalled()
    {
        var incompleteDocument = JsonNode.Parse(Snapshot)!;
        incompleteDocument["adapters"]!.AsArray().RemoveAt(1);
        var incomplete = incompleteDocument.ToJsonString();
        var calls = new List<string>();
        var executor = CreateExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new FakeAdapter("AssignedAccess", calls),
            new FakeAdapter("KeyboardFilter", calls)
        });

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            executor.RestoreAsync(Request(incomplete), CancellationToken.None));
        Assert.Empty(calls);
    }

    [Fact]
    public async Task RejectsWrongDeviceOrSessionBinding()
    {
        var executor = CreateExecutor(new[] { new FakeAdapter("AssignedAccess", new List<string>()) });
        var wrongDevice = Request() with { DeviceId = "another-device" };
        await Assert.ThrowsAsync<InvalidDataException>(() => executor.RestoreAsync(wrongDevice, CancellationToken.None));

        var wrongSession = Request() with { SessionId = "another-session" };
        await Assert.ThrowsAsync<InvalidDataException>(() => executor.RestoreAsync(wrongSession, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsUnknownAndDuplicateAdapters()
    {
        var unknown = Snapshot.Replace("KeyboardFilter", "ArbitraryCommand", StringComparison.Ordinal);
        var duplicate = Snapshot.Replace(
            "{ \"adapter\": \"KeyboardFilter\", \"originalState\": { \"featureEnabled\": false, \"rules\": [] } }",
            "{ \"adapter\": \"AssignedAccess\", \"originalState\": { \"featureEnabled\": false, \"rules\": [] } }",
            StringComparison.Ordinal);

        var executor = CreateExecutor(Array.Empty<IRecoveryPolicyRestoreAdapter>());
        await Assert.ThrowsAsync<InvalidDataException>(() => executor.RestoreAsync(Request(unknown), CancellationToken.None));
        await Assert.ThrowsAsync<InvalidDataException>(() => executor.RestoreAsync(Request(duplicate), CancellationToken.None));
    }

    [Fact]
    public async Task ResolvesAllAdaptersBeforeCallingAnyRestoreAdapter()
    {
        var calls = new List<string>();
        // Reverse restore order starts with KeyboardFilter. AssignedAccess is missing.
        var executor = CreateExecutor(new[]
        {
            new FakeAdapter("KeyboardFilter", calls)
        });

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            executor.RestoreAsync(Request(), CancellationToken.None));
        Assert.Empty(calls);
    }

    [Fact]
    public async Task StopsBeforeRestoringNextAdapterWhenFirstAdapterVerificationFails()
    {
        var calls = new List<string>();
        var executor = CreateExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new RecordingAdapter("KeyboardFilter", calls, verify: false),
            new RecordingAdapter("AssignedAccess", calls)
        });

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            executor.RestoreAsync(Request(), CancellationToken.None));

        Assert.Equal(new[] { "restore:KeyboardFilter", "verify:KeyboardFilter" }, calls);
    }

    [Fact]
    public async Task FailsClosedWhenAdapterIsNotInstalled()
    {
        var executor = CreateExecutor(Array.Empty<IRecoveryPolicyRestoreAdapter>());
        await Assert.ThrowsAsync<InvalidOperationException>(() => executor.RestoreAsync(Request(), CancellationToken.None));
    }


    [Theory]
    [InlineData("AssignedAccess", """{"wasConfigured":true,"profileXml":null}""")]
    [InlineData("AssignedAccess", """{"wasConfigured":false,"profileXml":"unexpected"}""")]
    [InlineData("AssignedAccess", """{"wasConfigured":false,"profileXml":null,"runCommand":"bad"}""")]
    [InlineData("KeyboardFilter", """{"featureEnabled":true,"rules":"not-an-array"}""")]
    [InlineData("KeyboardFilter", """{"featureEnabled":true,"rules":[{"key":"Ctrl+Alt+Del"}]}""")]
    public async Task RejectsMalformedAdapterBaselineBeforeAnyRestore(string adapterId, string stateJson)
    {
        var snapshot = Snapshot.Replace(
            adapterId == "AssignedAccess"
                ? """{ "adapter": "AssignedAccess", "originalState": { "profileXml": null, "wasConfigured": false } }"""
                : """{ "adapter": "KeyboardFilter", "originalState": { "featureEnabled": false, "rules": [] } }""",
            "{ \"adapter\": \"" + adapterId + "\", \"originalState\": " + stateJson + " }",
            StringComparison.Ordinal);
        var calls = new List<string>();
        var executor = CreateExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new FakeAdapter("AssignedAccess", calls),
            new FakeAdapter("KeyboardFilter", calls)
        });

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            executor.RestoreAsync(Request(snapshot), CancellationToken.None));
        Assert.Empty(calls);
    }

    [Fact]
    public async Task RejectsNonUtcCaptureTimestampBeforeRestore()
    {
        var snapshot = Snapshot.Replace("2026-12-21T06:00:00.000Z", "2026-12-21T08:00:00.000+02:00", StringComparison.Ordinal);
        var calls = new List<string>();
        var executor = CreateExecutor(new IRecoveryPolicyRestoreAdapter[]
        {
            new FakeAdapter("AssignedAccess", calls),
            new FakeAdapter("KeyboardFilter", calls)
        });

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            executor.RestoreAsync(Request(snapshot), CancellationToken.None));
        Assert.Empty(calls);
    }

    private static RecoveryTransactionRestoreExecutor CreateExecutor(
        IEnumerable<IRecoveryPolicyRestoreAdapter> adapters) =>
        new(adapters, new InMemoryProgressStore());

    private static RecoveryRestoreRequest Request(string? snapshot = null)
    {
        var content = snapshot ?? Snapshot;
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(content))).ToLowerInvariant();
        return new RecoveryRestoreRequest("transaction-123456", "device-123", "session-123", content, hash);
    }

    private sealed class InMemoryProgressStore : IProtectedRecoveryTransactionStore
    {
        public List<string> Stages { get; } = new();
        private readonly List<RecoveryAdapterProgressEntry> _entries = new();

        public void Seed(string adapterId, string stage)
        {
            var sequence = _entries.Count + 1;
            var previous = _entries.Count == 0 ? new string('0', 64) : _entries[^1].EntrySha256;
            var timestamp = DateTimeOffset.UtcNow.ToString("O");
            var input = $"{sequence}\ntransaction-123456\n{adapterId}\n{stage}\n{timestamp}\n{previous}";
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input))).ToLowerInvariant();
            _entries.Add(new RecoveryAdapterProgressEntry(sequence, "transaction-123456", adapterId, stage, timestamp, previous, hash));
        }

        public void TamperLastHash()
        {
            var last = _entries[^1];
            _entries[^1] = last with { EntrySha256 = new string('b', 64) };
        }

        public Task CreateAsync(RecoveryTransactionManifest manifest, CancellationToken cancellationToken) =>
            throw new NotSupportedException();
        public Task<RecoveryTransactionManifest?> ReadActiveAsync(CancellationToken cancellationToken) =>
            throw new NotSupportedException();
        public Task<IReadOnlyList<RecoveryTransactionJournalEntry>> ReadJournalAsync(string transactionId, CancellationToken cancellationToken) =>
            throw new NotSupportedException();
        public Task<RecoveryTransactionJournalEntry> TransitionAsync(string transactionId, string nextState, CancellationToken cancellationToken) =>
            throw new NotSupportedException();
        public Task<RecoveryTransactionJournalEntry> CompleteVerifiedRestorationAsync(
            string transactionId, long expectedJournalSequence, string expectedJournalEntrySha256, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<RecoveryAdapterProgressEntry> RecordAdapterProgressAsync(
            string transactionId, string adapterId, string stage, CancellationToken cancellationToken)
        {
            Stages.Add(adapterId + ":" + stage);
            var sequence = _entries.Count + 1;
            var previous = _entries.Count == 0 ? new string('0', 64) : _entries[^1].EntrySha256;
            var timestamp = DateTimeOffset.UtcNow.ToString("O");
            var input = $"{sequence}\n{transactionId}\n{adapterId}\n{stage}\n{timestamp}\n{previous}";
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input))).ToLowerInvariant();
            var entry = new RecoveryAdapterProgressEntry(sequence, transactionId, adapterId, stage, timestamp, previous, hash);
            _entries.Add(entry);
            return Task.FromResult(entry);
        }

        public Task<IReadOnlyList<RecoveryAdapterProgressEntry>> ReadAdapterProgressAsync(
            string transactionId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<RecoveryAdapterProgressEntry>>(
                _entries.Where(entry => entry.TransactionId == transactionId).ToArray());
    }

    private sealed class ThrowingRestoreAdapter(string adapterId, List<string> calls) : IRecoveryPolicyRestoreAdapter
    {
        public string AdapterId => adapterId;
        public Task<bool> IsSafeToContinueRestoreAsync(JsonElement originalState, bool resumingInterruptedRestore, CancellationToken cancellationToken) =>
            Task.FromResult(true);
        public Task RestoreBaselineAsync(JsonElement originalState, CancellationToken cancellationToken)
        {
            calls.Add("restore:" + adapterId);
            throw new InvalidOperationException("simulated restore failure");
        }
        public Task<bool> VerifyBaselineAsync(JsonElement originalState, CancellationToken cancellationToken) =>
            throw new InvalidOperationException("Verification must not run after restore failure.");
    }

    private sealed class RecordingAdapter(string adapterId, List<string> calls, bool verify = true)
        : IRecoveryPolicyRestoreAdapter
    {
        public string AdapterId => adapterId;
        public Task<bool> IsSafeToContinueRestoreAsync(JsonElement originalState, bool resumingInterruptedRestore, CancellationToken cancellationToken) =>
            Task.FromResult(true);

        public Task RestoreBaselineAsync(JsonElement originalState, CancellationToken cancellationToken)
        {
            calls.Add("restore:" + adapterId);
            return Task.CompletedTask;
        }

        public Task<bool> VerifyBaselineAsync(JsonElement originalState, CancellationToken cancellationToken)
        {
            calls.Add("verify:" + adapterId);
            return Task.FromResult(verify);
        }
    }

    private sealed class PreflightRejectingAdapter(string adapterId, List<string> calls)
        : IRecoveryPolicyRestoreAdapter
    {
        public string AdapterId => adapterId;
        public Task<bool> IsSafeToContinueRestoreAsync(JsonElement originalState, bool resumingInterruptedRestore, CancellationToken cancellationToken) =>
            Task.FromResult(false);
        public Task RestoreBaselineAsync(JsonElement originalState, CancellationToken cancellationToken)
        {
            calls.Add("restore:" + adapterId);
            return Task.CompletedTask;
        }
        public Task<bool> VerifyBaselineAsync(JsonElement originalState, CancellationToken cancellationToken) =>
            Task.FromResult(true);
    }

    private sealed class FakeAdapter(string adapterId, List<string> order, bool verify = true)
        : IRecoveryPolicyRestoreAdapter
    {
        public string AdapterId => adapterId;
        public Task<bool> IsSafeToContinueRestoreAsync(JsonElement originalState, bool resumingInterruptedRestore, CancellationToken cancellationToken) =>
            Task.FromResult(true);

        public Task RestoreBaselineAsync(JsonElement originalState, CancellationToken cancellationToken)
        {
            order.Add(adapterId);
            return Task.CompletedTask;
        }

        public Task<bool> VerifyBaselineAsync(JsonElement originalState, CancellationToken cancellationToken) =>
            Task.FromResult(verify);
    }
}
