using System.Text.RegularExpressions;

namespace ExamGuard.RecoveryService;

/// <summary>
/// Immutable identity captured when ExamGuard launches its isolated Edge kiosk.
/// Creation time is mandatory because Windows may reuse a PID after a process exits.
/// </summary>
public sealed record ManagedEdgeProcessBinding(
    int ProcessId,
    DateTimeOffset ProcessCreatedAtUtc,
    int WindowsSessionId,
    string ExecutablePath,
    string IsolatedProfilePath)
{
    public string OwnerSid { get; init; } = "";
}

/// <summary>
/// Fresh process metadata collected by the privileged recovery service.
/// CommandLine is inspected only to recover the exact --user-data-dir argument.
/// </summary>
public sealed record ManagedEdgeProcessSnapshot(
    int ProcessId,
    DateTimeOffset ProcessCreatedAtUtc,
    int WindowsSessionId,
    string ExecutablePath,
    string CommandLine)
{
    public string OwnerSid { get; init; } = "";
}

/// <summary>
/// Fail-closed identity matcher. A match requires PID, process creation time,
/// Windows session, canonical msedge.exe path, and the exact isolated profile.
/// It intentionally does not open or terminate processes.
/// </summary>
public static class ManagedEdgeProcessIdentityMatcher
{
    private static readonly Regex UserDataDirectoryArgument = new(
        @"(?:^|\s)--user-data-dir=(?:""(?<quoted>[^""]+)""|(?<plain>[^\s]+))(?=\s|$)",
        RegexOptions.Compiled | RegexOptions.CultureInvariant | RegexOptions.IgnoreCase,
        TimeSpan.FromMilliseconds(100));

    public static bool Matches(
        ManagedEdgeProcessBinding? binding,
        ManagedEdgeProcessSnapshot? process)
    {
        if (!IsValidBinding(binding) || !IsValidSnapshot(process))
            return false;

        if (binding!.ProcessId != process!.ProcessId ||
            binding.WindowsSessionId != process.WindowsSessionId ||
            binding.ProcessCreatedAtUtc.ToUniversalTime() != process.ProcessCreatedAtUtc.ToUniversalTime() ||
            !string.Equals(binding.OwnerSid, process.OwnerSid, StringComparison.Ordinal))
            return false;

        if (!TryNormalizeAbsolutePath(binding.ExecutablePath, out var expectedExecutable) ||
            !TryNormalizeAbsolutePath(process.ExecutablePath, out var actualExecutable) ||
            !string.Equals(expectedExecutable, actualExecutable, StringComparison.OrdinalIgnoreCase) ||
            !string.Equals(Path.GetFileName(actualExecutable), "msedge.exe", StringComparison.OrdinalIgnoreCase))
            return false;

        if (!TryNormalizeAbsolutePath(binding.IsolatedProfilePath, out var expectedProfile) ||
            !TryGetSingleUserDataDirectory(process.CommandLine, out var commandLineProfile) ||
            !TryNormalizeAbsolutePath(commandLineProfile, out var actualProfile))
            return false;

        return string.Equals(expectedProfile, actualProfile, StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsValidBinding(ManagedEdgeProcessBinding? binding) =>
        binding is not null &&
        binding.ProcessId > 0 &&
        binding.WindowsSessionId >= 0 &&
        binding.ProcessCreatedAtUtc.Offset == TimeSpan.Zero &&
        IsValidSid(binding.OwnerSid) &&
        !string.IsNullOrWhiteSpace(binding.ExecutablePath) &&
        !string.IsNullOrWhiteSpace(binding.IsolatedProfilePath);

    private static bool IsValidSnapshot(ManagedEdgeProcessSnapshot? process) =>
        process is not null &&
        process.ProcessId > 0 &&
        process.WindowsSessionId >= 0 &&
        process.ProcessCreatedAtUtc.Offset == TimeSpan.Zero &&
        IsValidSid(process.OwnerSid) &&
        !string.IsNullOrWhiteSpace(process.ExecutablePath) &&
        !string.IsNullOrWhiteSpace(process.CommandLine) &&
        process.CommandLine.Length <= 32 * 1024;

    private static bool IsValidSid(string value) =>
        !string.IsNullOrWhiteSpace(value) &&
        Regex.IsMatch(value, @"^S-1-5-21-(?:[0-9]+-){3}[0-9]+$",
            RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);

    private static bool TryGetSingleUserDataDirectory(string commandLine, out string path)
    {
        path = string.Empty;
        try
        {
            var matches = UserDataDirectoryArgument.Matches(commandLine);
            if (matches.Count != 1)
                return false;

            var match = matches[0];
            path = match.Groups["quoted"].Success
                ? match.Groups["quoted"].Value
                : match.Groups["plain"].Value;
            return !string.IsNullOrWhiteSpace(path);
        }
        catch (RegexMatchTimeoutException)
        {
            return false;
        }
    }

    private static bool TryNormalizeAbsolutePath(string value, out string normalized)
    {
        normalized = string.Empty;
        if (string.IsNullOrWhiteSpace(value))
            return false;

        try
        {
            var fullPath = Path.GetFullPath(value.Trim());
            if (!Path.IsPathFullyQualified(fullPath))
                return false;

            normalized = Path.TrimEndingDirectorySeparator(fullPath);
            return normalized.Length > 0;
        }
        catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException)
        {
            return false;
        }
    }
}
