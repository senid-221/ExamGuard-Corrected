namespace ExamGuard.RecoveryService;

public sealed record RecoveryReadinessFacts(
    bool IsWindowsClient,
    int BuildNumber,
    string EditionId,
    bool IsAdministrator,
    bool AssignedAccessProviderAvailable,
    bool KeyboardFilterProviderAvailable,
    bool BaselineVerified,
    bool? Windows10SecurityUpdatesConfirmed);

public sealed record RecoveryReadinessAssessment(
    bool CanBeginLockdown,
    IReadOnlyList<string> BlockingReasons,
    IReadOnlyList<string> Warnings);

/// <summary>
/// Pure, fail-closed readiness decision. It evaluates supplied evidence only:
/// it does not query Windows, capture a baseline, persist a transaction, or
/// change any device policy. A positive result is not authorization to lock
/// the device; callers must still require a separately approved exam session.
/// </summary>
public static class RecoveryReadinessPreflight
{
    private static readonly HashSet<string> KeyboardFilterEditions =
        new(StringComparer.OrdinalIgnoreCase)
        {
            "Enterprise",
            "Education",
            "IoTEnterprise"
        };

    public static RecoveryReadinessAssessment Evaluate(RecoveryReadinessFacts facts)
    {
        ArgumentNullException.ThrowIfNull(facts);

        var blockers = new List<string>();
        var warnings = new List<string>();

        if (!facts.IsWindowsClient)
            blockers.Add("The device is not positively identified as a supported Windows client.");
        if (facts.BuildNumber < 19045)
            blockers.Add("Windows build is older than the minimum supported client baseline (19045).");
        if (string.IsNullOrWhiteSpace(facts.EditionId))
            blockers.Add("Windows edition could not be identified.");
        else if (!KeyboardFilterEditions.Contains(facts.EditionId))
            blockers.Add("This Windows edition is not in the verified Keyboard Filter support allowlist (Enterprise, Education, IoTEnterprise).");

        if (!facts.IsAdministrator)
            blockers.Add("The current installer/operator context does not have local administrator rights.");
        if (!facts.AssignedAccessProviderAvailable)
            blockers.Add("Assigned Access configuration provider is unavailable or was not verified.");
        if (!facts.KeyboardFilterProviderAvailable)
            blockers.Add("Keyboard Filter provider is unavailable or was not verified.");
        if (!facts.BaselineVerified)
            blockers.Add("A complete, identity-bound, hash-verified Captured recovery baseline is not available.");

        // Windows 10 22H2 is build 19045. Do not assume ESU or LTSC coverage.
        if (facts.BuildNumber == 19045 && facts.Windows10SecurityUpdatesConfirmed != true)
            blockers.Add("Windows 10 22H2 security-update coverage (ESU or applicable LTSC servicing) has not been confirmed.");
        else if (facts.BuildNumber > 19045 && facts.BuildNumber < 22000)
            warnings.Add("Confirm this Windows 10 installation remains within its applicable servicing lifecycle before deployment.");

        return new RecoveryReadinessAssessment(
            blockers.Count == 0,
            blockers.AsReadOnly(),
            warnings.AsReadOnly());
    }
}
