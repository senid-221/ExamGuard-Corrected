using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class ManagedEdgeProcessBindingAcceptanceServiceTests
{
    private const string TransactionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    private const string DeviceId = "11111111-1111-4111-8111-111111111111";
    private const string SessionId = "22222222-2222-4222-8222-222222222222";
    private const string AttemptId = "33333333-3333-4333-8333-333333333333";
    private const string StudentSid = "S-1-5-21-100-200-300-1001";
    private const string EdgePath = @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe";
    private static readonly DateTimeOffset Now = new(2026, 12, 25, 18, 30, 2, TimeSpan.Zero);
    private static readonly DateTimeOffset Created = Now.AddSeconds(-2);

    private readonly string _profilesRoot = Path.Combine(Path.GetTempPath(), "ExamGuard-Binding-Service-" + Guid.NewGuid().ToString("N"));

    private RecoveryTransactionManifest Manifest() =>
        new(2, TransactionId, DeviceId, SessionId, Now.ToString("O"), "{}", new string('a', 64), AttemptId);

    private RecoverySessionLeaseAcceptanceRecord Lease() =>
        new(1, TransactionId, DeviceId, SessionId, AttemptId,
            "44444444-4444-4444-8444-444444444444", "55555555-5555-4555-8555-555555555555",
            new string('a', 64), new string('b', 64), Now.AddSeconds(-1), Now.AddMinutes(30), Now);

    private ManagedEdgeProcessSnapshot EdgeSnapshot(string? owner = null, int session = 7) =>
        new(4820, Created, session, EdgePath,
            string.Concat("\"", EdgePath, "\" --user-data-dir=\"",
                Path.Combine(_profilesRoot, SessionId), "\" --kiosk https://examguard.example"))
        { OwnerSid = owner ?? StudentSid };

    private ManagedEdgeProcessSnapshot ClientSnapshot(int session = 7) =>
        new(900, Created, session, @"C:\ExamGuard\ExamGuard-Kiosk-Agent.exe",
            @"C:\ExamGuard\ExamGuard-Kiosk-Agent.exe --register")
        { OwnerSid = StudentSid };

    private (ManagedEdgeProcessBindingAcceptanceService Service, FakeBindingStore Bindings) Create(
        ManagedEdgeProcessSnapshot? edge = null)
    {
        var transactions = new FakeTransactionStore(Manifest());
        var leases = new FakeLeaseStore(Lease());
        var bindings = new FakeBindingStore();
        var processes = new FakeProcessController(edge ?? EdgeSnapshot());
        var service = new ManagedEdgeProcessBindingAcceptanceService(
            transactions, leases, bindings, processes, StudentSid, DeviceId,
            _profilesRoot, new[] { EdgePath });
        return (service, bindings);
    }

    [Fact]
    public async Task AcceptsAndPersistsBindingOnlyAfterIndependentVerification()
    {
        var (service, bindings) = Create();

        var result = await service.AcceptAsync(4820, ClientSnapshot(), Now, CancellationToken.None);

        Assert.False(result.AlreadyAccepted);
        Assert.Equal(4820, result.Record.Binding.ProcessId);
        Assert.NotNull(await bindings.ReadAsync(CancellationToken.None));
    }

    [Fact]
    public async Task RejectsPipeClientFromDifferentWindowsSession()
    {
        var (service, bindings) = Create();

        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            service.AcceptAsync(4820, ClientSnapshot(session: 8), Now, CancellationToken.None));

        Assert.Null(await bindings.ReadAsync(CancellationToken.None));
    }

    [Fact]
    public async Task RejectsEdgeOwnedByDifferentStudent()
    {
        var (service, bindings) = Create(EdgeSnapshot("S-1-5-21-100-200-300-1002"));

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            service.AcceptAsync(4820, ClientSnapshot(), Now, CancellationToken.None));

        Assert.Null(await bindings.ReadAsync(CancellationToken.None));
    }

    [Fact]
    public async Task RejectsExpiredPersistedLease()
    {
        var transactions = new FakeTransactionStore(Manifest());
        var leases = new FakeLeaseStore(Lease() with { DeadlineUtc = Now });
        var bindings = new FakeBindingStore();
        var service = new ManagedEdgeProcessBindingAcceptanceService(
            transactions, leases, bindings, new FakeProcessController(EdgeSnapshot()),
            StudentSid, DeviceId, _profilesRoot, new[] { EdgePath });

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            service.AcceptAsync(4820, ClientSnapshot(), Now, CancellationToken.None));

        Assert.Null(await bindings.ReadAsync(CancellationToken.None));
    }

    [Fact]
    public async Task RejectsWrongRequestedProcessId()
    {
        var (service, bindings) = Create();

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            service.AcceptAsync(4821, ClientSnapshot(), Now, CancellationToken.None));

        Assert.Null(await bindings.ReadAsync(CancellationToken.None));
    }

    [Fact]
    public async Task RejectsClientWithWrongOwnerSid()
    {
        var (service, bindings) = Create();
        var client = ClientSnapshot() with { OwnerSid = "S-1-5-21-100-200-300-1002" };

        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            service.AcceptAsync(4820, client, Now, CancellationToken.None));

        Assert.Null(await bindings.ReadAsync(CancellationToken.None));
    }

    private sealed class FakeTransactionStore(RecoveryTransactionManifest manifest) : IProtectedRecoveryTransactionStore
    {
        public Task CreateAsync(RecoveryTransactionManifest value, CancellationToken token) => throw new NotSupportedException();
        public Task<RecoveryTransactionManifest?> ReadActiveAsync(CancellationToken token) => Task.FromResult<RecoveryTransactionManifest?>(manifest);
        public Task<IReadOnlyList<RecoveryTransactionJournalEntry>> ReadJournalAsync(string id, CancellationToken token) => throw new NotSupportedException();
        public Task<RecoveryAdapterProgressEntry> RecordAdapterProgressAsync(string id, string adapter, string stage, CancellationToken token) => throw new NotSupportedException();
        public Task<IReadOnlyList<RecoveryAdapterProgressEntry>> ReadAdapterProgressAsync(string id, CancellationToken token) => throw new NotSupportedException();
        public Task<RecoveryTransactionJournalEntry> TransitionAsync(string id, string state, CancellationToken token) => throw new NotSupportedException();
        public Task<RecoveryTransactionJournalEntry> CompleteVerifiedRestorationAsync(string id, long sequence, string hash, CancellationToken token) => throw new NotSupportedException();
    }

    private sealed class FakeLeaseStore(RecoverySessionLeaseAcceptanceRecord record) : IRecoverySessionLeaseAcceptanceStore
    {
        public Task<RecoverySessionLeaseAcceptanceResult> AcceptAsync(RecoverySessionLeaseAcceptanceRecord value, CancellationToken token) => throw new NotSupportedException();
        public Task<RecoverySessionLeaseAcceptanceRecord?> ReadAsync(CancellationToken token) => Task.FromResult<RecoverySessionLeaseAcceptanceRecord?>(record);
    }

    private sealed class FakeBindingStore : IManagedEdgeProcessBindingStore
    {
        private ManagedEdgeProcessBindingRecord? _record;
        public Task<ManagedEdgeProcessBindingAcceptanceResult> AcceptVerifiedAsync(ManagedEdgeProcessBindingRecord record, CancellationToken token)
        {
            _record = record;
            return Task.FromResult(new ManagedEdgeProcessBindingAcceptanceResult(record, false));
        }
        public Task<ManagedEdgeProcessBindingRecord?> ReadAsync(CancellationToken token) => Task.FromResult(_record);
    }

    private sealed class FakeProcessController(ManagedEdgeProcessSnapshot? edge) : IManagedEdgeProcessController
    {
        public Task<ManagedEdgeProcessSnapshot?> GetSnapshotAsync(int processId, CancellationToken token) =>
            Task.FromResult(edge is not null && edge.ProcessId == processId ? edge : null);
        public Task<bool> TryTerminateExactProcessAsync(ManagedEdgeProcessBinding binding, CancellationToken token) =>
            Task.FromResult(false);
    }
}
