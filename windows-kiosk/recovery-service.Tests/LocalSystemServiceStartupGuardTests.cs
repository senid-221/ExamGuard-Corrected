using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class LocalSystemServiceStartupGuardTests
{
    [Fact]
    public async Task StartupRequiresLocalSystemIdentity()
    {
        var context = new FakeExecutionContext();
        var guard = new LocalSystemServiceStartupGuard(context);

        await guard.StartAsync(CancellationToken.None);

        Assert.Equal(1, context.Calls);
    }

    [Fact]
    public async Task StartupFailsClosedWhenIdentityIsNotLocalSystem()
    {
        var context = new FakeExecutionContext(
            new UnauthorizedAccessException("LocalSystem required."));
        var guard = new LocalSystemServiceStartupGuard(context);

        await Assert.ThrowsAsync<UnauthorizedAccessException>(
            () => guard.StartAsync(CancellationToken.None));

        Assert.Equal(1, context.Calls);
    }

    [Fact]
    public async Task StartupHonorsCancellationBeforeIdentityCheck()
    {
        var context = new FakeExecutionContext();
        var guard = new LocalSystemServiceStartupGuard(context);
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => guard.StartAsync(cancellation.Token));

        Assert.Equal(0, context.Calls);
    }

    private sealed class FakeExecutionContext(Exception? failure = null)
        : IWindowsRecoveryExecutionContext
    {
        public int Calls { get; private set; }

        public void EnsureLocalSystem()
        {
            Calls++;
            if (failure is not null) throw failure;
        }
    }
}
