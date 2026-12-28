namespace ExamGuard.RecoveryService;

public enum RecoveryLeaseDeadlineStatus
{
    Active,
    Expired,
    RevalidationRequired,
    ClockDiscontinuity,
    InvalidEvidence
}

public sealed record RecoveryLeaseDeadlineEvidence(
    DateTimeOffset AcceptedAtUtc,
    DateTimeOffset AcceptedBootTimeUtc,
    long AcceptedMonotonicTimestamp,
    DateTimeOffset CurrentBootTimeUtc,
    long CurrentMonotonicTimestamp,
    long MonotonicFrequency,
    DateTimeOffset CurrentUtc,
    DateTimeOffset DeadlineUtc);

public sealed record RecoveryLeaseDeadlineAssessment(
    RecoveryLeaseDeadlineStatus Status,
    TimeSpan? Remaining,
    string Reason);

/// <summary>
/// Pure, fail-closed deadline evaluator. Within one boot it measures elapsed time
/// using a monotonic counter and uses UTC only as a tamper/discontinuity cross-check.
/// Across boots it refuses to infer expiry from the mutable wall clock and requires
/// a fresh server-signed lease. This class deliberately performs no process or
/// Windows-policy action.
/// </summary>
public static class RecoveryLeaseDeadlineAssessmentService
{
    private static readonly TimeSpan BootIdentityTolerance = TimeSpan.FromSeconds(2);
    private static readonly TimeSpan ClockDiscontinuityTolerance = TimeSpan.FromSeconds(90);

    public static RecoveryLeaseDeadlineAssessment Assess(RecoveryLeaseDeadlineEvidence evidence)
    {
        ArgumentNullException.ThrowIfNull(evidence);

        var acceptedAt = evidence.AcceptedAtUtc.ToUniversalTime();
        var acceptedBoot = evidence.AcceptedBootTimeUtc.ToUniversalTime();
        var currentBoot = evidence.CurrentBootTimeUtc.ToUniversalTime();
        var currentUtc = evidence.CurrentUtc.ToUniversalTime();
        var deadline = evidence.DeadlineUtc.ToUniversalTime();

        if (evidence.MonotonicFrequency <= 0 ||
            evidence.AcceptedMonotonicTimestamp < 0 ||
            evidence.CurrentMonotonicTimestamp < 0 ||
            deadline <= acceptedAt ||
            acceptedAt < acceptedBoot - BootIdentityTolerance ||
            currentBoot > currentUtc + BootIdentityTolerance)
        {
            return Invalid("Clock or monotonic evidence is outside the valid range.");
        }

        if ((currentBoot - acceptedBoot).Duration() > BootIdentityTolerance)
        {
            return new RecoveryLeaseDeadlineAssessment(
                RecoveryLeaseDeadlineStatus.RevalidationRequired,
                null,
                "The operating-system boot identity changed; obtain a fresh signed lease before enforcement.");
        }

        if (evidence.CurrentMonotonicTimestamp < evidence.AcceptedMonotonicTimestamp)
        {
            return Invalid("The monotonic counter moved backwards within the same boot.");
        }

        var elapsedTicks = evidence.CurrentMonotonicTimestamp - evidence.AcceptedMonotonicTimestamp;
        var elapsedSeconds = elapsedTicks / (double)evidence.MonotonicFrequency;
        if (!double.IsFinite(elapsedSeconds) || elapsedSeconds < 0 ||
            elapsedSeconds > TimeSpan.MaxValue.TotalSeconds)
        {
            return Invalid("The monotonic elapsed-time sample is invalid.");
        }

        var expectedUtc = acceptedAt + TimeSpan.FromSeconds(elapsedSeconds);
        var wallClockDrift = (currentUtc - expectedUtc).Duration();
        if (wallClockDrift > ClockDiscontinuityTolerance)
        {
            return new RecoveryLeaseDeadlineAssessment(
                RecoveryLeaseDeadlineStatus.ClockDiscontinuity,
                null,
                "The system UTC clock differs materially from monotonic elapsed time; do not enforce until trusted time is re-established.");
        }

        var remaining = deadline - expectedUtc;
        return remaining <= TimeSpan.Zero
            ? new RecoveryLeaseDeadlineAssessment(
                RecoveryLeaseDeadlineStatus.Expired, TimeSpan.Zero,
                "The signed session deadline elapsed according to the same-boot monotonic clock.")
            : new RecoveryLeaseDeadlineAssessment(
                RecoveryLeaseDeadlineStatus.Active, remaining,
                "The signed session deadline remains active according to the same-boot monotonic clock.");
    }

    private static RecoveryLeaseDeadlineAssessment Invalid(string reason) =>
        new(RecoveryLeaseDeadlineStatus.InvalidEvidence, null, reason);
}
