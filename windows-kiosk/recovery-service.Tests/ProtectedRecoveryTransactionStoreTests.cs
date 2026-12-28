using System.Security.Cryptography;
using System.Text;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class ProtectedRecoveryTransactionStoreTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "ExamGuardStoreTests", Guid.NewGuid().ToString("N"));

    [Fact]
    public async Task CreatesImmutableManifestAndReadsActiveTransaction()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardTest-" + Guid.NewGuid().ToString("N"));
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        var read = await store.ReadActiveAsync(CancellationToken.None);
        Assert.NotNull(read);
        Assert.Equal(manifest.TransactionId, read!.TransactionId);
        Assert.Equal(manifest.BaselineSha256, read.BaselineSha256);
        await Assert.ThrowsAsync<InvalidOperationException>(() => store.CreateAsync(manifest, CancellationToken.None));
    }

    [Fact]
    public async Task JournalsTransitionsAndClearsActivePointerOnlyOnVerifiedTerminalState()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardTest-" + Guid.NewGuid().ToString("N"));
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        var applying = await store.TransitionAsync(manifest.TransactionId, "LockdownApplying", CancellationToken.None);
        Assert.Equal(2, applying.Sequence);
        var locked = await store.TransitionAsync(manifest.TransactionId, "Locked", CancellationToken.None);
        Assert.Equal(3, locked.Sequence);
        Assert.NotNull(await store.ReadActiveAsync(CancellationToken.None));
        await store.TransitionAsync(manifest.TransactionId, "ReleaseRequested", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Restoring", CancellationToken.None);
        await RecordBothAdaptersVerifiedAsync(store, manifest.TransactionId);
        var restoring = (await store.ReadJournalAsync(manifest.TransactionId, CancellationToken.None)).Last();
        var restored = await store.CompleteVerifiedRestorationAsync(
            manifest.TransactionId, restoring.Sequence, restoring.EntrySha256, CancellationToken.None);
        Assert.Equal(6, restored.Sequence);
        Assert.Null(await store.ReadActiveAsync(CancellationToken.None));
        var history = await store.ReadJournalAsync(manifest.TransactionId, CancellationToken.None);
        Assert.Equal(new[] { "Captured", "LockdownApplying", "Locked", "ReleaseRequested", "Restoring", "Restored" },
            history.Select(entry => entry.State));
    }

    [Fact]
    public async Task EmergencyReleaseIntentCanEnterRestoringOnlyAsAnExplicitTransition()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardTest-" + Guid.NewGuid().ToString("N"));
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "LockdownApplying", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Locked", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "EmergencyReleaseRequested", CancellationToken.None);

        var restoring = await store.TransitionAsync(manifest.TransactionId, "Restoring", CancellationToken.None);

        Assert.Equal("Restoring", restoring.State);
        Assert.NotNull(await store.ReadActiveAsync(CancellationToken.None));
        Assert.Empty(await store.ReadAdapterProgressAsync(manifest.TransactionId, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsIllegalStateTransition()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardTest-" + Guid.NewGuid().ToString("N"));
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            store.TransitionAsync(manifest.TransactionId, "Restored", CancellationToken.None));
        Assert.Single(await store.ReadJournalAsync(manifest.TransactionId, CancellationToken.None));
        await Assert.ThrowsAsync<InvalidOperationException>(() => store.TransitionAsync(manifest.TransactionId, "EmergencyReleased", CancellationToken.None));
        Assert.Single(await store.ReadJournalAsync(manifest.TransactionId, CancellationToken.None));
    }

    [Fact]
    public async Task DetectsTamperingInAnEarlierJournalEntry()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardTest-" + Guid.NewGuid().ToString("N"));
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "LockdownApplying", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Locked", CancellationToken.None);
        var journalPath = Path.Combine(_root, manifest.TransactionId + ".journal.jsonl");
        var lines = await File.ReadAllLinesAsync(journalPath);
        lines[0] = lines[0].Replace("Captured", "Restored", StringComparison.Ordinal);
        await File.WriteAllLinesAsync(journalPath, lines);
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            store.ReadJournalAsync(manifest.TransactionId, CancellationToken.None));
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            store.ReadActiveAsync(CancellationToken.None));
    }

    [Fact]
    public async Task ReconcilesTerminalJournalWhenPointerCleanupWasInterrupted()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardTest-" + Guid.NewGuid().ToString("N"));
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "LockdownApplying", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Locked", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "ReleaseRequested", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Restoring", CancellationToken.None);
        await RecordBothAdaptersVerifiedAsync(store, manifest.TransactionId);
        var restoring = (await store.ReadJournalAsync(manifest.TransactionId, CancellationToken.None)).Last();
        await store.CompleteVerifiedRestorationAsync(manifest.TransactionId, restoring.Sequence, restoring.EntrySha256, CancellationToken.None);
        var pointerPath = Path.Combine(_root, "active-transaction.json");
        await File.WriteAllTextAsync(pointerPath, System.Text.Json.JsonSerializer.Serialize(new { TransactionId = manifest.TransactionId }));
        Assert.Null(await store.ReadActiveAsync(CancellationToken.None));
        Assert.False(File.Exists(pointerPath));
    }

    [Fact]
    public async Task RejectsBaselineHashMismatch()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardTest-" + Guid.NewGuid().ToString("N"));
        var manifest = CreateManifest() with { BaselineSha256 = new string('a', 64) };
        await Assert.ThrowsAsync<InvalidDataException>(() => store.CreateAsync(manifest, CancellationToken.None));
        Assert.Null(await store.ReadActiveAsync(CancellationToken.None));
    }

    [Fact]
    public async Task RejectsInvalidStateAndNonActiveTransaction()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardTest-" + Guid.NewGuid().ToString("N"));
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            store.TransitionAsync(manifest.TransactionId, "RunPowerShell", CancellationToken.None));
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            store.TransitionAsync(Guid.NewGuid().ToString(), "Restoring", CancellationToken.None));
    }

    [Fact]
    public async Task GenericTransitionCannotMarkTransactionRestored()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardTest-" + Guid.NewGuid().ToString("N"));
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "LockdownApplying", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Locked", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "ReleaseRequested", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Restoring", CancellationToken.None);
        await Assert.ThrowsAsync<InvalidOperationException>(() => store.TransitionAsync(manifest.TransactionId, "Restored", CancellationToken.None));
        Assert.Equal("Restoring", (await store.ReadJournalAsync(manifest.TransactionId, CancellationToken.None)).Last().State);
    }

    [Fact]
    public async Task VerifiedCompletionRequiresBothAdaptersToHavePassedProgressVerification()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardTest-" + Guid.NewGuid().ToString("N"));
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "LockdownApplying", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Locked", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "ReleaseRequested", CancellationToken.None);
        var restoring = await store.TransitionAsync(manifest.TransactionId, "Restoring", CancellationToken.None);

        await store.RecordAdapterProgressAsync(manifest.TransactionId, "AssignedAccess", "RestoreStarted", CancellationToken.None);
        await store.RecordAdapterProgressAsync(manifest.TransactionId, "AssignedAccess", "RestoreCompleted", CancellationToken.None);
        await store.RecordAdapterProgressAsync(manifest.TransactionId, "AssignedAccess", "VerificationPassed", CancellationToken.None);
        await store.RecordAdapterProgressAsync(manifest.TransactionId, "KeyboardFilter", "RestoreStarted", CancellationToken.None);
        await store.RecordAdapterProgressAsync(manifest.TransactionId, "KeyboardFilter", "RestoreCompleted", CancellationToken.None);
        await store.RecordAdapterProgressAsync(manifest.TransactionId, "KeyboardFilter", "VerificationFailed", CancellationToken.None);

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            store.CompleteVerifiedRestorationAsync(
                manifest.TransactionId, restoring.Sequence, restoring.EntrySha256, CancellationToken.None));
        Assert.Equal("Restoring", (await store.ReadJournalAsync(manifest.TransactionId, CancellationToken.None)).Last().State);
        Assert.NotNull(await store.ReadActiveAsync(CancellationToken.None));
    }

    [Fact]
    public async Task VerifiedCompletionRejectsStaleJournalTail()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardTest-" + Guid.NewGuid().ToString("N"));
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "LockdownApplying", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Locked", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "ReleaseRequested", CancellationToken.None);
        var restoring = await store.TransitionAsync(manifest.TransactionId, "Restoring", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "RecoveryRequired", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Restoring", CancellationToken.None);
        await Assert.ThrowsAsync<InvalidOperationException>(() => store.CompleteVerifiedRestorationAsync(manifest.TransactionId, restoring.Sequence, restoring.EntrySha256, CancellationToken.None));
        Assert.Equal("Restoring", (await store.ReadJournalAsync(manifest.TransactionId, CancellationToken.None)).Last().State);
        Assert.NotNull(await store.ReadActiveAsync(CancellationToken.None));
    }
    [Fact]
    public async Task RecordsHashLinkedAdapterProgressOnlyDuringRestoring()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardTest-" + Guid.NewGuid().ToString("N"));
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "LockdownApplying", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Locked", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "ReleaseRequested", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Restoring", CancellationToken.None);

        var started = await store.RecordAdapterProgressAsync(manifest.TransactionId, "KeyboardFilter", "RestoreStarted", CancellationToken.None);
        var restored = await store.RecordAdapterProgressAsync(manifest.TransactionId, "KeyboardFilter", "RestoreCompleted", CancellationToken.None);
        var verified = await store.RecordAdapterProgressAsync(manifest.TransactionId, "KeyboardFilter", "VerificationPassed", CancellationToken.None);
        Assert.Equal(new[] { 1L, 2L, 3L }, new[] { started.Sequence, restored.Sequence, verified.Sequence });
        Assert.Equal(started.EntrySha256, restored.PreviousEntrySha256);
        Assert.Equal(restored.EntrySha256, verified.PreviousEntrySha256);
        Assert.Equal("VerificationPassed", (await store.ReadAdapterProgressAsync(manifest.TransactionId, CancellationToken.None)).Last().Stage);
    }

    [Fact]
    public async Task RejectsOutOfOrderAdapterProgressAndProgressOutsideRestoring()
    {
        var store = new ProtectedRecoveryTransactionStore(_root, "Local\\ExamGuardTest-" + Guid.NewGuid().ToString("N"));
        var manifest = CreateManifest();
        await store.CreateAsync(manifest, CancellationToken.None);
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            store.RecordAdapterProgressAsync(manifest.TransactionId, "KeyboardFilter", "RestoreStarted", CancellationToken.None));
        await store.TransitionAsync(manifest.TransactionId, "LockdownApplying", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Locked", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "ReleaseRequested", CancellationToken.None);
        await store.TransitionAsync(manifest.TransactionId, "Restoring", CancellationToken.None);
        await store.RecordAdapterProgressAsync(manifest.TransactionId, "KeyboardFilter", "RestoreStarted", CancellationToken.None);
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            store.RecordAdapterProgressAsync(manifest.TransactionId, "KeyboardFilter", "VerificationPassed", CancellationToken.None));
    }

    private static async Task RecordBothAdaptersVerifiedAsync(
        IProtectedRecoveryTransactionStore store, string transactionId)
    {
        foreach (var adapter in new[] { "AssignedAccess", "KeyboardFilter" })
        {
            await store.RecordAdapterProgressAsync(transactionId, adapter, "RestoreStarted", CancellationToken.None);
            await store.RecordAdapterProgressAsync(transactionId, adapter, "RestoreCompleted", CancellationToken.None);
            await store.RecordAdapterProgressAsync(transactionId, adapter, "VerificationPassed", CancellationToken.None);
        }
    }

    private static RecoveryTransactionManifest CreateManifest()
    {
        const string snapshot = "{\"schemaVersion\":1,\"adapters\":[]}";
        return new RecoveryTransactionManifest(1, Guid.NewGuid().ToString(), "device-123",
            Guid.NewGuid().ToString(), DateTimeOffset.UtcNow.ToString("O"),
            snapshot, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(snapshot))).ToLowerInvariant());
    }

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }
}
