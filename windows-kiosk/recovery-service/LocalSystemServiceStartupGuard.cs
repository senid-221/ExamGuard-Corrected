namespace ExamGuard.RecoveryService;

/// <summary>
/// Fails service startup unless the process is running as LocalSystem.
/// Register this hosted service before workers and pipe listeners so no
/// recovery endpoint becomes available under an unexpected service identity.
/// </summary>
public sealed class LocalSystemServiceStartupGuard : IHostedService
{
    private readonly IWindowsRecoveryExecutionContext _executionContext;

    public LocalSystemServiceStartupGuard(IWindowsRecoveryExecutionContext executionContext)
    {
        _executionContext = executionContext ?? throw new ArgumentNullException(nameof(executionContext));
    }

    public Task StartAsync(CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        _executionContext.EnsureLocalSystem();
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
