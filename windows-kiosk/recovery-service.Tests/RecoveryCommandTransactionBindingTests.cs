using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryCommandTransactionBindingTests
{
    private static RecoveryTransactionManifest Manifest() => new(
        1,
        "11111111-1111-4111-8111-111111111111",
        "device-01",
        "22222222-2222-4222-8222-222222222222",
        DateTimeOffset.UtcNow.ToString("O"),
        "{}",
        new string('a', 64));

    private static RecoveryCommandPayload Payload(string command = "GetStatus") => new(
        1,
        "33333333-3333-4333-8333-333333333333",
        "device-01",
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
        command,
        DateTimeOffset.UtcNow.ToString("O"),
        DateTimeOffset.UtcNow.AddMinutes(1).ToString("O"),
        new string('n', 32),
        command == "EmergencyRelease" ? "Administrator emergency recovery" : null);

    private static IReadOnlyList<RecoveryTransactionJournalEntry> Journal(string state) =>
    [
        new RecoveryTransactionJournalEntry(
            1,
            "11111111-1111-4111-8111-111111111111",
            state,
            DateTimeOffset.UtcNow.ToString("O"),
            new string('0', 64),
            new string('b', 64))
    ];

    [Fact]
    public void GetStatus_ReturnsVerifiedJournalTailState()
    {
        var state = RecoveryCommandTransactionBinding.Validate(Payload(), Manifest(), Journal("Locked"));
        Assert.Equal("Locked", state);
    }

    [Fact]
    public void Rejects_DeviceMismatch()
    {
        var payload = Payload() with { DeviceId = "another-device" };
        Assert.Throws<InvalidDataException>(() =>
            RecoveryCommandTransactionBinding.Validate(payload, Manifest(), Journal("Locked")));
    }

    [Fact]
    public void Rejects_TransactionOrSessionMismatch()
    {
        var payload = Payload() with { SessionId = "33333333-3333-4333-8333-333333333333" };
        Assert.Throws<InvalidDataException>(() =>
            RecoveryCommandTransactionBinding.Validate(payload, Manifest(), Journal("Locked")));
    }

    [Fact]
    public void ReleaseExam_IsRejectedBeforeDeviceIsLocked()
    {
        Assert.Throws<InvalidDataException>(() =>
            RecoveryCommandTransactionBinding.Validate(Payload("ReleaseExam"), Manifest(), Journal("Captured")));
    }

    [Theory]
    [InlineData("RecoveryRequired")]
    [InlineData("Locked")]
    [InlineData("EmergencyReleaseRequested")]
    [InlineData("ReleaseRequested")]
    [InlineData("Restoring")]
    public void EmergencyRelease_IsAllowedForDispatchToApplyFailClosedStateRules(string currentState)
    {
        var state = RecoveryCommandTransactionBinding.Validate(
            Payload("EmergencyRelease"), Manifest(), Journal(currentState));
        Assert.Equal(currentState, state);
    }

    [Theory]
    [InlineData("Captured")]
    [InlineData("LockdownApplying")]
    public void EmergencyRelease_IsRejectedBeforeARecoverableLockedState(string currentState)
    {
        Assert.Throws<InvalidDataException>(() =>
            RecoveryCommandTransactionBinding.Validate(Payload("EmergencyRelease"), Manifest(), Journal(currentState)));
    }

    [Fact]
    public void ReleaseExam_IsAllowedThroughBindingToRejectConflictingEmergencyIntent()
    {
        var state = RecoveryCommandTransactionBinding.Validate(
            Payload("ReleaseExam"), Manifest(), Journal("EmergencyReleaseRequested"));
        Assert.Equal("EmergencyReleaseRequested", state);
    }

    [Fact]
    public void ReleaseExam_CanBeRetriedWhileRestorationIsAlreadyInProgress()
    {
        var state = RecoveryCommandTransactionBinding.Validate(Payload("ReleaseExam"), Manifest(), Journal("Restoring"));
        Assert.Equal("Restoring", state);
    }

    [Fact]
    public void Rejects_TerminalOrForeignJournalTail()
    {
        Assert.Throws<InvalidDataException>(() =>
            RecoveryCommandTransactionBinding.Validate(Payload(), Manifest(), Journal("Restored")));
        var foreign = Journal("Locked").Select(x => x with { TransactionId = "foreign" }).ToArray();
        Assert.Throws<InvalidDataException>(() =>
            RecoveryCommandTransactionBinding.Validate(Payload(), Manifest(), foreign));
    }
}
