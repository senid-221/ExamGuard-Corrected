using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class ManagedEdgeProcessBindingStoreTests : IDisposable
{
    private const string TransactionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    private const string DeviceId = "11111111-1111-4111-8111-111111111111";
    private const string SessionId = "22222222-2222-4222-8222-222222222222";
    private const string StudentSid = "S-1-5-21-100-200-300-1001";
    private const string AttemptId = "33333333-3333-4333-8333-333333333333";
    private readonly string _root = Path.Combine(Path.GetTempPath(), "ExamGuard-Edge-Bindings-" + Guid.NewGuid().ToString("N"));
    private readonly string _profiles;
    private readonly string _mutex = "ExamGuardEdgeBindingStoreTest-" + Guid.NewGuid().ToString("N");
    private static readonly DateTimeOffset Created = new(2026, 12, 25, 18, 30, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset Accepted = new(2026, 12, 25, 18, 30, 2, TimeSpan.Zero);

    public ManagedEdgeProcessBindingStoreTests()
    {
        _profiles = Path.Combine(_root, "EdgeProfiles");
    }

    private ManagedEdgeProcessBindingStore NewStore() => new(_root, _profiles, _mutex);

    private ManagedEdgeProcessBindingRecord Record(
        string? transaction = null,
        string? session = null,
        int pid = 4820,
        string? profile = null) =>
        new(1, transaction ?? TransactionId, DeviceId, session ?? SessionId, AttemptId,
            new string('a', 64),
            new ManagedEdgeProcessBinding(pid, Created, 3,
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                profile ?? Path.Combine(_profiles, session ?? SessionId)) { OwnerSid = StudentSid },
            Accepted);

    [Fact]
    public async Task PersistsAndReloadsExactVerifiedBinding()
    {
        var record = Record();
        var accepted = await NewStore().AcceptVerifiedAsync(record, CancellationToken.None);

        Assert.False(accepted.AlreadyAccepted);
        Assert.Equal(record, await NewStore().ReadAsync(CancellationToken.None));
    }

    [Fact]
    public async Task ExactRetryIsIdempotentAcrossStoreInstances()
    {
        var record = Record();
        await NewStore().AcceptVerifiedAsync(record, CancellationToken.None);

        var retry = await NewStore().AcceptVerifiedAsync(record, CancellationToken.None);

        Assert.True(retry.AlreadyAccepted);
        Assert.Equal(record, retry.Record);
    }

    [Fact]
    public async Task RejectsProcessIdentityMutationWithinTransaction()
    {
        await NewStore().AcceptVerifiedAsync(Record(), CancellationToken.None);

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            NewStore().AcceptVerifiedAsync(Record(pid: 4821), CancellationToken.None));
    }

    [Fact]
    public async Task RejectsRecoveryBindingMutationWithinTransaction()
    {
        await NewStore().AcceptVerifiedAsync(Record(), CancellationToken.None);
        var changed = Record() with { AttemptId = "99999999-9999-4999-8999-999999999999" };

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            NewStore().AcceptVerifiedAsync(changed, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsProfileOutsideExactSessionDirectory()
    {
        var changed = Record(profile: Path.Combine(_profiles, SessionId + "-other"));

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            NewStore().AcceptVerifiedAsync(changed, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsBindingWithoutVerifiedOwnerSid()
    {
        var changed = Record() with
        {
            Binding = Record().Binding with { OwnerSid = "" }
        };

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            NewStore().AcceptVerifiedAsync(changed, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsNonEdgeExecutable()
    {
        var changed = Record() with
        {
            Binding = Record().Binding with { ExecutablePath = @"C:\Windows\System32\notepad.exe" }
        };

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            NewStore().AcceptVerifiedAsync(changed, CancellationToken.None));
    }

    [Fact]
    public async Task AllowsNewVerifiedTransactionToReplacePreviousBinding()
    {
        await NewStore().AcceptVerifiedAsync(Record(), CancellationToken.None);
        var nextSession = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
        var next = Record(
            transaction: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            session: nextSession,
            profile: Path.Combine(_profiles, nextSession));

        var result = await NewStore().AcceptVerifiedAsync(next, CancellationToken.None);

        Assert.False(result.AlreadyAccepted);
        Assert.Equal(next.TransactionId, (await NewStore().ReadAsync(CancellationToken.None))!.TransactionId);
    }

    [Fact]
    public async Task RejectsCorruptOrOversizedStoredRecord()
    {
        Directory.CreateDirectory(_root);
        File.WriteAllText(Path.Combine(_root, "active-edge-process-binding.json"), new string('x', 17 * 1024));

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            NewStore().ReadAsync(CancellationToken.None));
    }

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }
}
