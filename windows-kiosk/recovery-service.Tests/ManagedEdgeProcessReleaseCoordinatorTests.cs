using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class ManagedEdgeProcessReleaseCoordinatorTests
{
    private static readonly DateTimeOffset Created =
        new(2026, 12, 25, 18, 30, 0, TimeSpan.Zero);
    private const int Pid = 4820;
    private const int SessionId = 3;
    private const string EdgePath = @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe";
    private const string StudentSid = "S-1-5-21-100-200-300-1001";
    private const string ProfilePath = @"C:\ProgramData\ExamGuard\EdgeProfile\Session-abc";

    private static ManagedEdgeProcessBinding Binding() =>
        new(Pid, Created, SessionId, EdgePath, ProfilePath) { OwnerSid = StudentSid };

    private static ManagedEdgeProcessSnapshot Snapshot() =>
        new(Pid, Created, SessionId, EdgePath,
            $"\"{EdgePath}\" --user-data-dir=\"{ProfilePath}\" --kiosk https://examguard.example")
        { OwnerSid = StudentSid };

    [Fact]
    public async Task DeniesTerminationWhenReleaseIsNotAuthorized()
    {
        var controller = new FakeController(Snapshot());
        var coordinator = new ManagedEdgeProcessReleaseCoordinator(controller, new FakeReleaseGate(false));

        var result = await coordinator.CloseAsync(Binding(), CancellationToken.None);

        Assert.Equal(ManagedEdgeProcessReleaseStatus.ReleaseNotAuthorized, result.Status);
        Assert.Equal(0, controller.SnapshotCalls);
        Assert.Equal(0, controller.TerminationCalls);
    }

    [Fact]
    public async Task DoesNotTerminateWhenProcessIdentityDoesNotMatch()
    {
        var changed = Snapshot() with { WindowsSessionId = SessionId + 1 };
        var controller = new FakeController(changed);
        var coordinator = new ManagedEdgeProcessReleaseCoordinator(controller, new FakeReleaseGate(true));

        var result = await coordinator.CloseAsync(Binding(), CancellationToken.None);

        Assert.Equal(ManagedEdgeProcessReleaseStatus.IdentityMismatch, result.Status);
        Assert.Equal(0, controller.TerminationCalls);
    }

    [Fact]
    public async Task DoesNotTerminateWhenProcessDoesNotExist()
    {
        var controller = new FakeController(null);
        var coordinator = new ManagedEdgeProcessReleaseCoordinator(controller, new FakeReleaseGate(true));

        var result = await coordinator.CloseAsync(Binding(), CancellationToken.None);

        Assert.Equal(ManagedEdgeProcessReleaseStatus.ProcessNotFound, result.Status);
        Assert.Equal(0, controller.TerminationCalls);
    }

    [Fact]
    public async Task RequestsExactHandleTerminationOnlyAfterAuthorizationAndIdentityMatch()
    {
        var controller = new FakeController(Snapshot());
        var coordinator = new ManagedEdgeProcessReleaseCoordinator(controller, new FakeReleaseGate(true));

        var result = await coordinator.CloseAsync(Binding(), CancellationToken.None);

        Assert.Equal(ManagedEdgeProcessReleaseStatus.Terminated, result.Status);
        Assert.Equal(1, controller.SnapshotCalls);
        Assert.Equal(1, controller.TerminationCalls);
        Assert.Equal(Binding(), controller.LastTerminationBinding);
    }

    [Fact]
    public async Task ReportsTerminationRejectedWhenProcessChangesBeforeHandleCheck()
    {
        var controller = new FakeController(Snapshot(), terminationResult: false);
        var coordinator = new ManagedEdgeProcessReleaseCoordinator(controller, new FakeReleaseGate(true));

        var result = await coordinator.CloseAsync(Binding(), CancellationToken.None);

        Assert.Equal(ManagedEdgeProcessReleaseStatus.TerminationRejected, result.Status);
        Assert.Equal(1, controller.TerminationCalls);
    }

    [Fact]
    public async Task RejectsInvalidBindingBeforeQueryingProcess()
    {
        var controller = new FakeController(Snapshot());
        var coordinator = new ManagedEdgeProcessReleaseCoordinator(controller, new FakeReleaseGate(true));

        var result = await coordinator.CloseAsync(Binding() with { ProcessId = 0 }, CancellationToken.None);

        Assert.Equal(ManagedEdgeProcessReleaseStatus.IdentityMismatch, result.Status);
        Assert.Equal(0, controller.SnapshotCalls);
        Assert.Equal(0, controller.TerminationCalls);
    }

    private sealed class FakeReleaseGate(bool authorized) : IManagedEdgeReleaseGate
    {
        public Task<bool> IsReleaseAuthorizedAsync(
            ManagedEdgeProcessBinding binding, CancellationToken cancellationToken) =>
            Task.FromResult(authorized);
    }

    private sealed class FakeController(
        ManagedEdgeProcessSnapshot? snapshot,
        bool terminationResult = true) : IManagedEdgeProcessController
    {
        public int SnapshotCalls { get; private set; }
        public int TerminationCalls { get; private set; }
        public ManagedEdgeProcessBinding? LastTerminationBinding { get; private set; }

        public Task<ManagedEdgeProcessSnapshot?> GetSnapshotAsync(
            int processId, CancellationToken cancellationToken)
        {
            SnapshotCalls++;
            return Task.FromResult(snapshot);
        }

        public Task<bool> TryTerminateExactProcessAsync(
            ManagedEdgeProcessBinding binding, CancellationToken cancellationToken)
        {
            TerminationCalls++;
            LastTerminationBinding = binding;
            return Task.FromResult(terminationResult);
        }
    }
}
