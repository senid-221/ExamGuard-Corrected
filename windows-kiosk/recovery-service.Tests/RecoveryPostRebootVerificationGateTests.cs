using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryPostRebootVerificationGateTests
{
    private static readonly DateTimeOffset RestoreRequested =
        DateTimeOffset.Parse("2026-12-21T08:00:00Z");
    private static readonly RecoveryTransactionManifest Manifest = new(
        1,
        "7c1c4a78-0c8b-4bb6-8f3d-7a0f66a76e71",
        "device-123",
        "b3e8a6b0-4c8e-4e85-9a6d-6d5e4a9a1234",
        "2026-12-21T07:00:00Z",
        "{}",
        new string('a', 64));

    [Fact]
    public void AllowsEffectiveStateVerificationOnlyAfterLaterBoot()
    {
        var result = RecoveryPostRebootVerificationGate.Evaluate(
            Manifest, Journal("Restoring", RestoreRequested), RestoreRequested.AddMinutes(2));

        Assert.Equal("ReadyForEffectiveStateVerification", result.Status);
        Assert.Contains("must still be independently read back", result.Detail, StringComparison.Ordinal);
    }

    [Fact]
    public void DoesNotTreatSameBootAsPostReboot()
    {
        var result = RecoveryPostRebootVerificationGate.Evaluate(
            Manifest, Journal("Restoring", RestoreRequested), RestoreRequested);

        Assert.Equal("RebootNotObserved", result.Status);
    }

    [Fact]
    public void DoesNotTreatEarlierBootAsPostReboot()
    {
        var result = RecoveryPostRebootVerificationGate.Evaluate(
            Manifest, Journal("Restoring", RestoreRequested), RestoreRequested.AddMinutes(-1));

        Assert.Equal("RebootNotObserved", result.Status);
    }

    [Theory]
    [InlineData("Captured")]
    [InlineData("Locked")]
    [InlineData("Restored")]
    [InlineData("RecoveryRequired")]
    public void RequiresLatestJournalStateToBeRestoring(string state)
    {
        var result = RecoveryPostRebootVerificationGate.Evaluate(
            Manifest, Journal(state, RestoreRequested), RestoreRequested.AddMinutes(2));

        Assert.Equal("NotAwaitingPostRebootVerification", result.Status);
    }

    [Fact]
    public void RejectsEmptyJournal()
    {
        Assert.Throws<InvalidDataException>(() =>
            RecoveryPostRebootVerificationGate.Evaluate(
                Manifest, Array.Empty<RecoveryTransactionJournalEntry>(), RestoreRequested.AddMinutes(2)));
    }

    [Fact]
    public void RejectsJournalFromAnotherTransaction()
    {
        var entry = new RecoveryTransactionJournalEntry(
            1, Guid.NewGuid().ToString(), "Restoring", RestoreRequested.ToString("O"),
            new string('0', 64), new string('b', 64));

        Assert.Throws<InvalidDataException>(() =>
            RecoveryPostRebootVerificationGate.Evaluate(
                Manifest, new[] { entry }, RestoreRequested.AddMinutes(2)));
    }

    [Fact]
    public void RejectsNonUtcBootTimestamp()
    {
        Assert.Throws<InvalidDataException>(() =>
            RecoveryPostRebootVerificationGate.Evaluate(
                Manifest, Journal("Restoring", RestoreRequested),
                new DateTimeOffset(2026, 12, 21, 10, 2, 0, TimeSpan.FromHours(2))));
    }

    private static IReadOnlyList<RecoveryTransactionJournalEntry> Journal(
        string state, DateTimeOffset recordedAt) =>
        new[]
        {
            new RecoveryTransactionJournalEntry(
                1, Manifest.TransactionId, state, recordedAt.ToString("O"),
                new string('0', 64), new string('c', 64))
        };
}
