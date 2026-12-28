namespace ExamGuard.RecoveryService;

public interface IWindowsBootTimeProvider
{
    Task<DateTimeOffset> GetBootTimeUtcAsync(CancellationToken cancellationToken);
}

/// <summary>
/// Reads the operating system's LastBootUpTime using a fixed, read-only CIM query.
/// The result is informational evidence for the post-reboot gate, not a policy change.
/// </summary>
public sealed class WindowsBootTimeProvider : IWindowsBootTimeProvider
{
    private const string Script = """
        $ErrorActionPreference = 'Stop'
        $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop
        if ($null -eq $os -or $null -eq $os.LastBootUpTime) { throw 'Windows boot time is unavailable.' }
        $os.LastBootUpTime.ToUniversalTime().ToString('O')
        """;

    private readonly IReadOnlyCommandRunner _runner;

    public WindowsBootTimeProvider(IReadOnlyCommandRunner runner) =>
        _runner = runner ?? throw new ArgumentNullException(nameof(runner));

    public async Task<DateTimeOffset> GetBootTimeUtcAsync(CancellationToken cancellationToken)
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Windows boot time is available only on Windows.");

        var encoded = Convert.ToBase64String(System.Text.Encoding.Unicode.GetBytes(Script));
        var result = await _runner.RunAsync("powershell.exe",
            "-NoLogo -NoProfile -NonInteractive -EncodedCommand " + encoded,
            cancellationToken);
        if (result.ExitCode != 0)
            throw new InvalidOperationException("Windows boot-time query failed: " +
                (string.IsNullOrWhiteSpace(result.StandardError) ? "No diagnostic output." : "PowerShell reported an error."));
        if (string.IsNullOrWhiteSpace(result.StandardOutput) || result.StandardOutput.Length > 128)
            throw new InvalidDataException("Windows boot-time query returned an invalid value.");

        var value = result.StandardOutput.Trim();
        if (!DateTimeOffset.TryParse(value, System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.AssumeUniversal, out var bootTime))
            throw new InvalidDataException("Windows boot-time value could not be parsed.");
        return bootTime.ToUniversalTime();
    }
}
