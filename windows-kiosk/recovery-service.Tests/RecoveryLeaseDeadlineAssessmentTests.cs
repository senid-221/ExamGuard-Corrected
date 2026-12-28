using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryLeaseDeadlineAssessmentTests
{
    private static readonly DateTimeOffset Boot = new(2026, 12, 25, 19, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset Accepted = new(2026, 12, 25, 20, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset Deadline = Accepted.AddMinutes(60);

    [Fact]
    public void UsesMonotonicElapsedTimeForActiveDeadline()
    {
        var result = Assess(elapsed: TimeSpan.FromMinutes(10), wallClock: Accepted.AddMinutes(10));

        Assert.Equal(RecoveryLeaseDeadlineStatus.Active, result.Status);
        Assert.Equal(TimeSpan.FromMinutes(50), result.Remaining);
    }

    [Fact]
    public void MarksDeadlineExpiredUsingMonotonicElapsedTime()
    {
        var result = Assess(elapsed: TimeSpan.FromMinutes(61), wallClock: Accepted.AddMinutes(61));

        Assert.Equal(RecoveryLeaseDeadlineStatus.Expired, result.Status);
        Assert.Equal(TimeSpan.Zero, result.Remaining);
    }

    [Fact]
    public void DetectsWallClockRollback()
    {
        var result = Assess(elapsed: TimeSpan.FromMinutes(10), wallClock: Accepted.AddMinutes(5));

        Assert.Equal(RecoveryLeaseDeadlineStatus.ClockDiscontinuity, result.Status);
        Assert.Null(result.Remaining);
    }

    [Fact]
    public void DetectsWallClockJumpForward()
    {
        var result = Assess(elapsed: TimeSpan.FromMinutes(10), wallClock: Accepted.AddMinutes(20));

        Assert.Equal(RecoveryLeaseDeadlineStatus.ClockDiscontinuity, result.Status);
        Assert.Null(result.Remaining);
    }

    [Fact]
    public void RequiresFreshSignedLeaseAfterReboot()
    {
        var result = Assess(
            elapsed: TimeSpan.FromMinutes(10),
            wallClock: Accepted.AddMinutes(10),
            currentBoot: Boot.AddHours(1));

        Assert.Equal(RecoveryLeaseDeadlineStatus.RevalidationRequired, result.Status);
        Assert.Null(result.Remaining);
    }

    [Fact]
    public void RejectsMonotonicCounterRollback()
    {
        var evidence = Evidence(TimeSpan.FromMinutes(10), Accepted.AddMinutes(10)) with
        {
            CurrentMonotonicTimestamp = 1
        };

        var result = RecoveryLeaseDeadlineAssessmentService.Assess(evidence);

        Assert.Equal(RecoveryLeaseDeadlineStatus.InvalidEvidence, result.Status);
    }

    [Fact]
    public void RejectsInvalidFrequency()
    {
        var evidence = Evidence(TimeSpan.FromMinutes(10), Accepted.AddMinutes(10)) with
        {
            MonotonicFrequency = 0
        };

        var result = RecoveryLeaseDeadlineAssessmentService.Assess(evidence);

        Assert.Equal(RecoveryLeaseDeadlineStatus.InvalidEvidence, result.Status);
    }

    private static RecoveryLeaseDeadlineAssessment Assess(
        TimeSpan elapsed,
        DateTimeOffset wallClock,
        DateTimeOffset? currentBoot = null) =>
        RecoveryLeaseDeadlineAssessmentService.Assess(Evidence(elapsed, wallClock, currentBoot));

    private static RecoveryLeaseDeadlineEvidence Evidence(
        TimeSpan elapsed,
        DateTimeOffset wallClock,
        DateTimeOffset? currentBoot = null)
    {
        const long frequency = 10_000_000;
        return new RecoveryLeaseDeadlineEvidence(
            Accepted,
            Boot,
            100 * frequency,
            currentBoot ?? Boot,
            100 * frequency + (long)(elapsed.TotalSeconds * frequency),
            frequency,
            wallClock,
            Deadline);
    }
}
