using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class WindowsPowerShellCommandRunnerTests
{
    [Fact]
    public async Task RejectsOutputThatExceedsTheConfiguredLimit()
    {
        var reader = new StringReader("123456789");
        var limitTriggered = false;

        var error = await Assert.ThrowsAsync<InvalidDataException>(() =>
            WindowsPowerShellCommandRunner.ReadBoundedAsync(
                reader, 8, CancellationToken.None, () => limitTriggered = true));

        Assert.Contains("safety limit", error.Message, StringComparison.OrdinalIgnoreCase);
        Assert.True(limitTriggered);
    }

    [Fact]
    public async Task AcceptsOutputAtTheConfiguredLimit()
    {
        var reader = new StringReader("12345678");

        var result = await WindowsPowerShellCommandRunner.ReadBoundedAsync(
            reader, 8, CancellationToken.None);

        Assert.Equal("12345678", result);
    }

    [Fact]
    public async Task PropagatesCancellationWhileReadingOutput()
    {
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        var reader = new StringReader("output");

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            WindowsPowerShellCommandRunner.ReadBoundedAsync(
                reader, 100, cancellation.Token));
    }

    [Fact]
    public async Task RejectsAnyExecutableOtherThanWindowsPowerShell()
    {
        if (!OperatingSystem.IsWindows()) return;
        var runner = new WindowsPowerShellCommandRunner();

        await Assert.ThrowsAsync<ArgumentException>(() =>
            runner.RunAsync("cmd.exe", "/c exit 0", CancellationToken.None));
    }
}
