using System.Security.Cryptography;
using System.Text;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryReleaseOrchestrationCoordinatorTests
{
    private readonly RecoveryReleaseOrchestrationCoordinator _coordinator = new();

    [Fact]
    public void ReleaseRequestedProducesAcceptanceWaitPlanWithoutExecutingAnything()
    {
        var manifest = Manifest();
        var plan = _coordinator.CreatePlan(manifest, Journal(manifest, "ReleaseRequested"), Array.Empty<RecoveryAdapterProgressEntry>());

        Assert.Equal("AwaitWindowsAcceptanceEvidence", plan.NextSafeStep);
        Assert.False(plan.RestoreExecutionEnabled);
        Assert.False(plan.RebootRequested);
        Assert.False(plan.TerminalCompletionAllowed);
        Assert.Empty(plan.AdapterProgress);
    }

    [Fact]
    public void EmergencyReleaseIntentHasSeparateReadOnlyAuditPlan()
    {
        var manifest = Manifest();
        var plan = _coordinator.CreatePlan(manifest,
            JournalChain(manifest, "Captured", "LockdownApplying", "Locked", "EmergencyReleaseRequested"),
            Array.Empty<RecoveryAdapterProgressEntry>());

        Assert.Equal("EmergencyReleaseRequested", plan.ObservedState);
        Assert.Equal("AwaitWindowsAcceptanceEvidence", plan.NextSafeStep);
        Assert.Contains(plan.BlockingReasons, reason => reason.Contains("Platform Admin emergency intent", StringComparison.Ordinal));
        Assert.False(plan.RestoreExecutionEnabled);
        Assert.False(plan.RebootRequested);
        Assert.False(plan.TerminalCompletionAllowed);
    }

    [Fact]
    public void EmergencyReleaseRestoringStateStillKeepsExecutionAndRebootDisabled()
    {
        var manifest = Manifest();
        var journal = JournalChain(manifest, "Captured", "LockdownApplying", "Locked",
            "EmergencyReleaseRequested", "Restoring");

        var plan = _coordinator.CreatePlan(manifest, journal, Array.Empty<RecoveryAdapterProgressEntry>());

        Assert.Equal("Restoring", plan.ObservedState);
        Assert.Equal("ResumeFromDurableAdapterProgressAfterAcceptance", plan.NextSafeStep);
        Assert.Equal("NotStarted", plan.AdapterProgress["AssignedAccess"]);
        Assert.Equal("NotStarted", plan.AdapterProgress["KeyboardFilter"]);
        Assert.False(plan.RestoreExecutionEnabled);
        Assert.False(plan.RebootRequested);
        Assert.False(plan.TerminalCompletionAllowed);
    }

    [Fact]
    public void RestoringPlanIdentifiesDurableProgressNeededAfterCrash()
    {
        var manifest = Manifest();
        var progress = ProgressChain(manifest, ("KeyboardFilter", "RestoreStarted"), ("KeyboardFilter", "RestoreCompleted"));

        var plan = _coordinator.CreatePlan(manifest, Journal(manifest, "Restoring"), progress);

        Assert.Equal("ResumeFromDurableAdapterProgressAfterAcceptance", plan.NextSafeStep);
        Assert.Equal("RestoreCompleted", plan.AdapterProgress["KeyboardFilter"]);
        Assert.False(plan.RestoreExecutionEnabled);
        Assert.False(plan.RebootRequested);
    }

    [Fact]
    public void FailedAdapterRequiresPlatformAdminReview()
    {
        var manifest = Manifest();
        var progress = ProgressChain(manifest, ("AssignedAccess", "RestoreStarted"), ("AssignedAccess", "RestoreFailed"));

        var plan = _coordinator.CreatePlan(manifest, Journal(manifest, "Restoring"), progress);

        Assert.Equal("PlatformAdminReviewRequired", plan.NextSafeStep);
        Assert.Contains(plan.BlockingReasons, reason => reason.Contains("terminal failure", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("AssignedAccess", "KeyboardFilter")]
    [InlineData("KeyboardFilter", "AssignedAccess")]
    public void RestoringPlanShowsMissingAdapterExplicitly(string startedAdapter, string missingAdapter)
    {
        var manifest = Manifest();
        var progress = ProgressChain(manifest, (startedAdapter, "RestoreStarted"));

        var plan = _coordinator.CreatePlan(manifest, Journal(manifest, "Restoring"), progress);

        Assert.Equal("RestoreStarted", plan.AdapterProgress[startedAdapter]);
        Assert.Equal("NotStarted", plan.AdapterProgress[missingAdapter]);
        Assert.Contains(plan.BlockingReasons, reason => reason.Contains(missingAdapter, StringComparison.Ordinal));
        Assert.Equal("ResumeFromDurableAdapterProgressAfterAcceptance", plan.NextSafeStep);
        Assert.False(plan.RestoreExecutionEnabled);
        Assert.False(plan.RebootRequested);
        Assert.False(plan.TerminalCompletionAllowed);
    }

    [Theory]
    [InlineData("AssignedAccess", "RestoreFailed")]
    [InlineData("KeyboardFilter", "VerificationFailed")]
    public void FailedAdapterIsNamedForPlatformAdminReview(string adapter, string failedStage)
    {
        var manifest = Manifest();
        var progress = failedStage == "RestoreFailed"
            ? ProgressChain(manifest, (adapter, "RestoreStarted"), (adapter, failedStage))
            : ProgressChain(manifest, (adapter, "RestoreStarted"), (adapter, "RestoreCompleted"), (adapter, failedStage));

        var plan = _coordinator.CreatePlan(manifest, Journal(manifest, "Restoring"), progress);

        Assert.Equal(failedStage, plan.AdapterProgress[adapter]);
        Assert.Equal("NotStarted", plan.AdapterProgress[adapter == "AssignedAccess" ? "KeyboardFilter" : "AssignedAccess"]);
        Assert.Contains(plan.BlockingReasons, reason => reason.Contains(adapter, StringComparison.Ordinal));
        Assert.Equal("PlatformAdminReviewRequired", plan.NextSafeStep);
        Assert.False(plan.RestoreExecutionEnabled);
        Assert.False(plan.RebootRequested);
        Assert.False(plan.TerminalCompletionAllowed);
    }

    [Fact]
    public void RecoveryRequiredNeverAutomaticallyResumes()
    {
        var manifest = Manifest();
        var plan = _coordinator.CreatePlan(manifest, Journal(manifest, "RecoveryRequired"), Array.Empty<RecoveryAdapterProgressEntry>());

        Assert.Equal("PlatformAdminReviewRequired", plan.NextSafeStep);
        Assert.False(plan.RestoreExecutionEnabled);
        Assert.False(plan.TerminalCompletionAllowed);
    }

    [Fact]
    public void RejectsProgressBeforeRestoringState()
    {
        var manifest = Manifest();
        var progress = ProgressChain(manifest, ("AssignedAccess", "RestoreStarted"));

        Assert.Throws<InvalidDataException>(() =>
            _coordinator.CreatePlan(manifest, Journal(manifest, "ReleaseRequested"), progress));
    }

    [Fact]
    public void RejectsUnknownAdapterAndInvalidSequence()
    {
        var manifest = Manifest();
        var unknown = ProgressChain(manifest, ("UnknownAdapter", "RestoreStarted"))[0];
        Assert.Throws<InvalidDataException>(() =>
            _coordinator.CreatePlan(manifest, Journal(manifest, "Restoring"), new[] { unknown }));

        var skippedSequence = ProgressChain(manifest, ("AssignedAccess", "RestoreStarted"))[0] with { Sequence = 2 };
        Assert.Throws<InvalidDataException>(() =>
            _coordinator.CreatePlan(manifest, Journal(manifest, "Restoring"), new[] { skippedSequence }));
    }

    [Theory]
    [InlineData("schema")]
    [InlineData("device")]
    [InlineData("created")]
    [InlineData("baseline-hash")]
    [InlineData("baseline-content")]
    public void RejectsInvalidManifestOrBaseline(string invalidField)
    {
        var manifest = Manifest();
        manifest = invalidField switch
        {
            "schema" => manifest with { SchemaVersion = 2 },
            "device" => manifest with { DeviceId = " " },
            "created" => manifest with { CreatedAtUtc = "not-a-timestamp" },
            "baseline-hash" => manifest with { BaselineSha256 = new string('0', 64) },
            "baseline-content" => manifest with { BaselineSnapshotJson = "{\"changed\":true}" },
            _ => throw new ArgumentOutOfRangeException(nameof(invalidField))
        };

        Assert.Throws<InvalidDataException>(() =>
            _coordinator.CreatePlan(manifest, Journal(Manifest(), "ReleaseRequested"),
                Array.Empty<RecoveryAdapterProgressEntry>()));
    }

    [Fact]
    public void RejectsTamperedEarlierJournalEntryEvenWhenLatestEntryLooksValid()
    {
        var manifest = Manifest();
        var journal = Journal(manifest, "Restoring").ToArray();
        journal[1] = journal[1] with { EntrySha256 = new string('b', 64) };

        Assert.Throws<InvalidDataException>(() =>
            _coordinator.CreatePlan(manifest, journal, Array.Empty<RecoveryAdapterProgressEntry>()));
    }

    [Fact]
    public void RejectsJournalWithIllegalButCorrectlyHashedStateTransition()
    {
        var manifest = Manifest();
        var journal = JournalChain(manifest, "Captured", "Locked");

        Assert.Throws<InvalidDataException>(() =>
            _coordinator.CreatePlan(manifest, journal, Array.Empty<RecoveryAdapterProgressEntry>()));
    }

    [Fact]
    public void RejectsJournalThatDoesNotBeginAtSequenceOne()
    {
        var manifest = Manifest();
        var journal = Journal(manifest, "Restoring").Skip(1).ToArray();

        Assert.Throws<InvalidDataException>(() =>
            _coordinator.CreatePlan(manifest, journal, Array.Empty<RecoveryAdapterProgressEntry>()));
    }

    private static RecoveryTransactionManifest Manifest()
    {
        const string snapshot = "{}";
        return new RecoveryTransactionManifest(1,
            "11111111-1111-4111-8111-111111111111", "device-01",
            "22222222-2222-4222-8222-222222222222", DateTimeOffset.UtcNow.ToString("O"),
            snapshot, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(snapshot))).ToLowerInvariant());
    }

    private static IReadOnlyList<RecoveryTransactionJournalEntry> Journal(
        RecoveryTransactionManifest manifest, string state) => state switch
        {
            "ReleaseRequested" => JournalChain(manifest, "Captured", "LockdownApplying", "Locked", "ReleaseRequested"),
            "EmergencyReleaseRequested" => JournalChain(manifest, "Captured", "LockdownApplying", "Locked", "EmergencyReleaseRequested"),
            "Restoring" => JournalChain(manifest, "Captured", "LockdownApplying", "Locked", "ReleaseRequested", "Restoring"),
            "RecoveryRequired" => JournalChain(manifest, "Captured", "RecoveryRequired"),
            _ => throw new ArgumentOutOfRangeException(nameof(state))
        };

    private static IReadOnlyList<RecoveryTransactionJournalEntry> JournalChain(
        RecoveryTransactionManifest manifest, params string[] states)
    {
        var entries = new List<RecoveryTransactionJournalEntry>(states.Length);
        var previousHash = new string('0', 64);
        for (var index = 0; index < states.Length; index++)
        {
            var sequence = index + 1L;
            var timestamp = DateTimeOffset.UtcNow.ToString("O");
            var state = states[index];
            var input = $"{sequence}\n{manifest.TransactionId}\n{state}\n{timestamp}\n{previousHash}";
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input))).ToLowerInvariant();
            entries.Add(new RecoveryTransactionJournalEntry(sequence, manifest.TransactionId, state,
                timestamp, previousHash, hash));
            previousHash = hash;
        }
        return entries;
    }

    private static RecoveryAdapterProgressEntry[] ProgressChain(
        RecoveryTransactionManifest manifest, params (string Adapter, string Stage)[] stages)
    {
        var entries = new List<RecoveryAdapterProgressEntry>(stages.Length);
        var previousHash = new string('0', 64);
        for (var index = 0; index < stages.Length; index++)
        {
            var sequence = index + 1L;
            var timestamp = DateTimeOffset.UtcNow.ToString("O");
            var (adapter, stage) = stages[index];
            var input = $"{sequence}\n{manifest.TransactionId}\n{adapter}\n{stage}\n{timestamp}\n{previousHash}";
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input))).ToLowerInvariant();
            entries.Add(new RecoveryAdapterProgressEntry(sequence, manifest.TransactionId, adapter, stage,
                timestamp, previousHash, hash));
            previousHash = hash;
        }
        return entries.ToArray();
    }
}
