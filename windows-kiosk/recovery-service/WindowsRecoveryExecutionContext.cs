using System.Security.Principal;

namespace ExamGuard.RecoveryService;

/// <summary>
/// Supplies the operating-system and service-identity facts required before
/// any recovery policy command is allowed to run.
/// </summary>
public interface IWindowsRecoveryExecutionContext
{
    void EnsureLocalSystem();
}

/// <summary>
/// Production execution guard. Recovery policy adapters are restricted to a
/// Windows process running as the LocalSystem service identity.
/// </summary>
public sealed class WindowsRecoveryExecutionContext : IWindowsRecoveryExecutionContext
{
    public void EnsureLocalSystem()
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Windows recovery policy operations are Windows-only.");

        using var identity = WindowsIdentity.GetCurrent();
        if (!identity.IsSystem)
            throw new UnauthorizedAccessException(
                "Windows recovery policy operations require the LocalSystem service identity.");
    }
}
