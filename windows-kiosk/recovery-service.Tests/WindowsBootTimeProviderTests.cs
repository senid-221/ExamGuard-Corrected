using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class WindowsBootTimeProviderTests
{
    [Fact]
    public async Task ParsesUtcBootTimeFromFixedReadOnlyQuery()
    {
        var runner = new FakeRunner(new CommandResult(0, "2026-12-21T08:00:00.0000000Z\n", ""));
        var provider = new WindowsBootTimeProvider(runner);

        // The provider intentionally rejects non-Windows hosts before invoking PowerShell.
        if (!OperatingSystem.IsWindows())
        {
            await Assert.ThrowsAsync<PlatformNotSupportedException>(() =>
                provider.GetBootTimeUtcAsync(CancellationToken.None));
            Assert.Null(runner.Arguments);
            return;
        }

        var value = await provider.GetBootTimeUtcAsync(CancellationToken.None);
        Assert.Equal(TimeSpan.Zero, value.Offset);
        Assert.Contains("-EncodedCommand", runner.Arguments, StringComparison.Ordinal);
    }

    [Fact]
    public async Task RejectsNonZeroProcessExit()
    {
        var provider = new WindowsBootTimeProvider(new FakeRunner(new CommandResult(1, "", "failure")));
        if (!OperatingSystem.IsWindows())
            await Assert.ThrowsAsync<PlatformNotSupportedException>(() => provider.GetBootTimeUtcAsync(CancellationToken.None));
        else
            await Assert.ThrowsAsync<InvalidOperationException>(() => provider.GetBootTimeUtcAsync(CancellationToken.None));
    }

    private sealed class FakeRunner(CommandResult result) : IReadOnlyCommandRunner
    {
        public string? Arguments { get; private set; }
        public Task<CommandResult> RunAsync(string fileName, string arguments, CancellationToken cancellationToken)
        {
            Assert.Equal("powershell.exe", fileName);
            Arguments = arguments;
            return Task.FromResult(result);
        }
    }
}
