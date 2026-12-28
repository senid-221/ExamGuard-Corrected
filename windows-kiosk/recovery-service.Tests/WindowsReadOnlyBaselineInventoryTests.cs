using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class WindowsReadOnlyBaselineInventoryTests
{
    [Fact]
    public void RequiresCommandRunner() =>
        Assert.Throws<ArgumentNullException>(() => new WindowsReadOnlyBaselineInventory(null!));

    [Fact]
    public async Task RefusesToRunOutsideWindows()
    {
        if (OperatingSystem.IsWindows()) return;
        var inventory = new WindowsReadOnlyBaselineInventory(new FakeRunner());
        await Assert.ThrowsAsync<PlatformNotSupportedException>(() => inventory.CaptureAsync(CancellationToken.None));
    }

    private sealed class FakeRunner : IReadOnlyCommandRunner
    {
        public Task<CommandResult> RunAsync(string fileName, string arguments, CancellationToken cancellationToken) =>
            Task.FromResult(new CommandResult(0, "{}", string.Empty));
    }
}
