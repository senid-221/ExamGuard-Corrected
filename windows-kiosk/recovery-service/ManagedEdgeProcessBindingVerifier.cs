namespace ExamGuard.RecoveryService;

/// <summary>
/// Creates a durable binding only after LocalSystem has independently checked
/// the active transaction, accepted server lease, process owner SID, trusted
/// Edge installation path, Windows session, and exact per-session profile.
/// Student-supplied metadata is never accepted as authoritative.
/// </summary>
public static class ManagedEdgeProcessBindingVerifier
{
    public static ManagedEdgeProcessBindingRecord Verify(
        RecoveryTransactionManifest manifest,
        RecoverySessionLeaseAcceptanceRecord acceptedLease,
        ManagedEdgeProcessSnapshot process,
        string expectedStudentSid,
        string expectedDeviceId,
        string profilesRoot,
        IReadOnlyCollection<string> trustedEdgeExecutablePaths,
        DateTimeOffset acceptedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(manifest);
        ArgumentNullException.ThrowIfNull(acceptedLease);
        ArgumentNullException.ThrowIfNull(process);
        ArgumentNullException.ThrowIfNull(trustedEdgeExecutablePaths);

        if (!IsSid(expectedStudentSid) ||
            !Guid.TryParseExact(expectedDeviceId, "D", out _) ||
            acceptedAtUtc.Offset != TimeSpan.Zero)
            throw new InvalidDataException("Configured student, device, or acceptance time is invalid.");

        if (manifest.SchemaVersion != 2 ||
            !Guid.TryParseExact(manifest.TransactionId, "D", out _) ||
            !Guid.TryParseExact(manifest.SessionId, "D", out _) ||
            string.IsNullOrWhiteSpace(manifest.AttemptId) ||
            !Guid.TryParseExact(manifest.AttemptId, "D", out _) ||
            !string.Equals(manifest.DeviceId, expectedDeviceId, StringComparison.Ordinal))
            throw new InvalidDataException("An active attempt-bound transaction for this enrolled device is required.");

        if (acceptedLease.TransactionId != manifest.TransactionId ||
            acceptedLease.DeviceId != manifest.DeviceId ||
            acceptedLease.SessionId != manifest.SessionId ||
            acceptedLease.AttemptId != manifest.AttemptId ||
            acceptedLease.BaselineSha256 != manifest.BaselineSha256 ||
            acceptedLease.DeadlineUtc <= acceptedAtUtc)
            throw new InvalidDataException("The accepted server lease does not authorize this active session.");

        if (!string.Equals(process.OwnerSid, expectedStudentSid, StringComparison.Ordinal) ||
            process.WindowsSessionId < 0 ||
            process.ProcessCreatedAtUtc.Offset != TimeSpan.Zero ||
            process.ProcessCreatedAtUtc > acceptedAtUtc.AddSeconds(5))
            throw new InvalidDataException("The live process owner or Windows session is not the enrolled student.");

        var expectedProfile = Path.GetFullPath(Path.Combine(profilesRoot, manifest.SessionId));
        var binding = new ManagedEdgeProcessBinding(
            process.ProcessId,
            process.ProcessCreatedAtUtc,
            process.WindowsSessionId,
            process.ExecutablePath,
            expectedProfile) { OwnerSid = process.OwnerSid };

        if (!ManagedEdgeProcessIdentityMatcher.Matches(binding, process))
            throw new InvalidDataException("The live process does not match the exact session-isolated ExamGuard Edge profile.");

        var executable = Path.GetFullPath(process.ExecutablePath);
        var trusted = trustedEdgeExecutablePaths.Any(path =>
        {
            try
            {
                return string.Equals(Path.GetFullPath(path), executable,
                    StringComparison.OrdinalIgnoreCase);
            }
            catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException)
            {
                return false;
            }
        });
        if (!trusted)
            throw new InvalidDataException("The process executable is not at an approved Microsoft Edge installation path.");

        return new ManagedEdgeProcessBindingRecord(
            1,
            manifest.TransactionId,
            manifest.DeviceId,
            manifest.SessionId,
            manifest.AttemptId,
            manifest.BaselineSha256,
            binding,
            acceptedAtUtc);
    }

    private static bool IsSid(string value) =>
        !string.IsNullOrWhiteSpace(value) &&
        System.Text.RegularExpressions.Regex.IsMatch(
            value, @"^S-1-5-21-(?:[0-9]+-){3}[0-9]+$",
            System.Text.RegularExpressions.RegexOptions.CultureInvariant |
            System.Text.RegularExpressions.RegexOptions.IgnoreCase);
}
