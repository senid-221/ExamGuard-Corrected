using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using Microsoft.Win32.SafeHandles;

namespace ExamGuard.RecoveryService;

public enum ManagedEdgeProcessReleaseStatus
{
    ReleaseNotAuthorized,
    ProcessNotFound,
    IdentityMismatch,
    TerminationRejected,
    Terminated
}

public sealed record ManagedEdgeProcessReleaseResult(
    ManagedEdgeProcessReleaseStatus Status,
    string Reason);

public interface IManagedEdgeReleaseGate
{
    Task<bool> IsReleaseAuthorizedAsync(
        ManagedEdgeProcessBinding binding, CancellationToken cancellationToken);
}

/// <summary>
/// Safe default until the signed server-release protocol is wired and accepted.
/// No caller can terminate an Edge process through this gate by default.
/// </summary>
public sealed class DenyAllManagedEdgeReleaseGate : IManagedEdgeReleaseGate
{
    public Task<bool> IsReleaseAuthorizedAsync(
        ManagedEdgeProcessBinding binding, CancellationToken cancellationToken) =>
        Task.FromResult(false);
}

public interface IManagedEdgeProcessController
{
    Task<ManagedEdgeProcessSnapshot?> GetSnapshotAsync(
        int processId, CancellationToken cancellationToken);

    /// <summary>
    /// Must open and retain a process handle, then re-check all identity fields
    /// against that same handle immediately before termination.
    /// </summary>
    Task<bool> TryTerminateExactProcessAsync(
        ManagedEdgeProcessBinding binding, CancellationToken cancellationToken);
}

/// <summary>
/// Coordinates release only after an explicit authorization gate and a complete
/// fresh identity match. Any missing or mismatched evidence fails closed.
/// </summary>
public sealed class ManagedEdgeProcessReleaseCoordinator
{
    private readonly IManagedEdgeProcessController _controller;
    private readonly IManagedEdgeReleaseGate _releaseGate;

    public ManagedEdgeProcessReleaseCoordinator(
        IManagedEdgeProcessController controller,
        IManagedEdgeReleaseGate releaseGate)
    {
        _controller = controller ?? throw new ArgumentNullException(nameof(controller));
        _releaseGate = releaseGate ?? throw new ArgumentNullException(nameof(releaseGate));
    }

    public async Task<ManagedEdgeProcessReleaseResult> CloseAsync(
        ManagedEdgeProcessBinding binding, CancellationToken cancellationToken)
    {
        if (binding is null || binding.ProcessId <= 0 ||
            binding.WindowsSessionId < 0 ||
            binding.ProcessCreatedAtUtc.Offset != TimeSpan.Zero ||
            string.IsNullOrWhiteSpace(binding.ExecutablePath) ||
            string.IsNullOrWhiteSpace(binding.IsolatedProfilePath))
        {
            return new(ManagedEdgeProcessReleaseStatus.IdentityMismatch,
                "The persisted process binding is incomplete or invalid.");
        }

        if (!await _releaseGate.IsReleaseAuthorizedAsync(binding, cancellationToken))
        {
            return new(ManagedEdgeProcessReleaseStatus.ReleaseNotAuthorized,
                "No independently verified release authorization is available.");
        }

        var snapshot = await _controller.GetSnapshotAsync(binding.ProcessId, cancellationToken);
        if (snapshot is null)
        {
            return new(ManagedEdgeProcessReleaseStatus.ProcessNotFound,
                "The bound process no longer exists.");
        }

        if (!ManagedEdgeProcessIdentityMatcher.Matches(binding, snapshot))
        {
            return new(ManagedEdgeProcessReleaseStatus.IdentityMismatch,
                "The live process does not match the complete ExamGuard Edge binding.");
        }

        if (!await _controller.TryTerminateExactProcessAsync(binding, cancellationToken))
        {
            return new(ManagedEdgeProcessReleaseStatus.TerminationRejected,
                "The process identity changed or Windows rejected termination.");
        }

        return new(ManagedEdgeProcessReleaseStatus.Terminated,
            "Only the process matching the complete ExamGuard Edge binding was terminated.");
    }
}

/// <summary>
/// Windows-only process controller. It reads command-line metadata from Win32_Process,
/// then opens a native process handle and revalidates PID, creation time, session ID,
/// and executable path against that stable handle before calling TerminateProcess.
/// It never enumerates or kills all msedge.exe processes.
/// </summary>
public sealed class WindowsManagedEdgeProcessController : IManagedEdgeProcessController
{
    private const uint ProcessTerminate = 0x0001;
    private const uint ProcessQueryLimitedInformation = 0x1000;
    private const uint Synchronize = 0x00100000;
    private const uint WaitTimeout = 0x00000102;
    private readonly IReadOnlyCommandRunner _runner;

    public WindowsManagedEdgeProcessController(IReadOnlyCommandRunner runner) =>
        _runner = runner ?? throw new ArgumentNullException(nameof(runner));

    public async Task<ManagedEdgeProcessSnapshot?> GetSnapshotAsync(
        int processId, CancellationToken cancellationToken)
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Managed Edge process inspection is available only on Windows.");
        if (processId <= 0)
            return null;

        var script = $$"""
            $ErrorActionPreference = 'Stop'
            $targetProcessId = {{processId}}
            $item = Get-CimInstance -ClassName Win32_Process -Filter ("ProcessId = " + $targetProcessId) -ErrorAction Stop
            if ($null -eq $item) { Write-Output '{}'; exit 0 }
            [ordered]@{
              processId = [int]$item.ProcessId
              createdAtUtc = $item.CreationDate.ToUniversalTime().ToString('O')
              windowsSessionId = [int]$item.SessionId
              executablePath = [string]$item.ExecutablePath
              commandLine = [string]$item.CommandLine
              ownerSid = [string](Invoke-CimMethod -InputObject $item -MethodName GetOwnerSid -ErrorAction Stop).Sid
            } | ConvertTo-Json -Compress
            """;
        var encoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(script));
        var result = await _runner.RunAsync("powershell.exe",
            "-NoLogo -NoProfile -NonInteractive -EncodedCommand " + encoded,
            cancellationToken);
        if (result.ExitCode != 0)
            throw new InvalidOperationException("Windows process metadata query failed.");
        if (string.IsNullOrWhiteSpace(result.StandardOutput) ||
            result.StandardOutput.Length > 40 * 1024)
            throw new InvalidDataException("Windows process metadata response is empty or oversized.");

        using var document = JsonDocument.Parse(result.StandardOutput.Trim());
        var root = document.RootElement;
        if (root.ValueKind != JsonValueKind.Object ||
            !root.TryGetProperty("processId", out var pidElement))
            return null;

        var pid = pidElement.GetInt32();
        var createdText = root.GetProperty("createdAtUtc").GetString();
        if (!DateTimeOffset.TryParse(createdText,
                System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.AssumeUniversal |
                System.Globalization.DateTimeStyles.AdjustToUniversal,
                out var createdAtUtc))
            throw new InvalidDataException("Windows process creation time is invalid.");

        var sessionId = root.GetProperty("windowsSessionId").GetInt32();
        var executablePath = root.GetProperty("executablePath").GetString() ?? "";
        var commandLine = root.GetProperty("commandLine").GetString() ?? "";
        var ownerSid = root.GetProperty("ownerSid").GetString() ?? "";
        if (pid != processId || sessionId < 0 || executablePath.Length == 0 ||
            commandLine.Length == 0 || commandLine.Length > 32 * 1024 ||
            !System.Text.RegularExpressions.Regex.IsMatch(ownerSid, @"^S-1-5-21-(?:[0-9]+-){3}[0-9]+$"))
            throw new InvalidDataException("Windows process metadata is incomplete.");

        return new ManagedEdgeProcessSnapshot(
            pid, createdAtUtc, sessionId, executablePath, commandLine) { OwnerSid = ownerSid };
    }

    public async Task<bool> TryTerminateExactProcessAsync(
        ManagedEdgeProcessBinding binding, CancellationToken cancellationToken)
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Managed Edge process termination is available only on Windows.");
        ArgumentNullException.ThrowIfNull(binding);

        using var processHandle = OpenProcess(
            ProcessTerminate | ProcessQueryLimitedInformation | Synchronize,
            false, binding.ProcessId);
        if (processHandle.IsInvalid)
            return false;

        if (!TryReadHandleIdentity(processHandle, binding.ProcessId, out var createdAt, out var sessionId, out var imagePath) ||
            createdAt != binding.ProcessCreatedAtUtc.ToUniversalTime() ||
            sessionId != binding.WindowsSessionId ||
            !PathsEqual(imagePath, binding.ExecutablePath))
            return false;

        // Query command-line/profile while the process handle is held. A process
        // that exits or changes identity at this point is rejected.
        var snapshot = await GetSnapshotAsync(binding.ProcessId, cancellationToken);
        if (!ManagedEdgeProcessIdentityMatcher.Matches(binding, snapshot))
            return false;

        if (WaitForSingleObject(processHandle, 0) != WaitTimeout)
            return false;

        // Re-read immutable identity from the same native handle immediately before
        // termination. The handle cannot silently retarget a reused PID.
        if (!TryReadHandleIdentity(processHandle, binding.ProcessId, out var finalCreatedAt,
                out var finalSessionId, out var finalImagePath) ||
            finalCreatedAt != binding.ProcessCreatedAtUtc.ToUniversalTime() ||
            finalSessionId != binding.WindowsSessionId ||
            !PathsEqual(finalImagePath, binding.ExecutablePath))
            return false;

        return TerminateProcess(processHandle, 0);
    }

    private static bool TryReadHandleIdentity(
        SafeProcessHandle handle,
        int processId,
        out DateTimeOffset createdAtUtc,
        out int sessionId,
        out string imagePath)
    {
        createdAtUtc = default;
        sessionId = -1;
        imagePath = "";
        if (!GetProcessTimes(handle, out var creation, out _, out _, out _))
            return false;
        var fileTime = ((long)creation.High << 32) | creation.Low;
        try { createdAtUtc = DateTimeOffset.FromFileTime(fileTime).ToUniversalTime(); }
        catch (ArgumentOutOfRangeException) { return false; }

        if (!GetProcessIdSession(processId, out var actualSessionId))
            return false;
        sessionId = checked((int)actualSessionId);

        var capacity = 32768u;
        var buffer = new StringBuilder((int)capacity);
        if (!QueryFullProcessImageName(handle, 0, buffer, ref capacity) || capacity == 0)
            return false;
        imagePath = buffer.ToString();
        return imagePath.Length > 0;
    }

    private static bool PathsEqual(string left, string right)
    {
        try
        {
            return string.Equals(Path.GetFullPath(left), Path.GetFullPath(right),
                StringComparison.OrdinalIgnoreCase);
        }
        catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException)
        {
            return false;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeFileTime
    {
        public uint Low;
        public uint High;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern SafeProcessHandle OpenProcess(
        uint desiredAccess, [MarshalAs(UnmanagedType.Bool)] bool inheritHandle, int processId);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetProcessTimes(
        SafeProcessHandle process, out NativeFileTime creationTime,
        out NativeFileTime exitTime, out NativeFileTime kernelTime, out NativeFileTime userTime);

    [DllImport("kernel32.dll", EntryPoint = "ProcessIdToSessionId", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetProcessIdSession(int processId, out uint sessionId);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "QueryFullProcessImageNameW")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool QueryFullProcessImageName(
        SafeProcessHandle process, uint flags, StringBuilder imageName, ref uint size);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool TerminateProcess(SafeProcessHandle process, uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(SafeProcessHandle handle, uint milliseconds);
}
