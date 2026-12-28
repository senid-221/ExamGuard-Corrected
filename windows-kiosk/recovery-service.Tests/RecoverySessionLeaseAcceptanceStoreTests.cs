using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoverySessionLeaseAcceptanceStoreTests : IDisposable
{
    private const string TransactionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    private const string DeviceId = "11111111-1111-4111-8111-111111111111";
    private const string SessionId = "22222222-2222-4222-8222-222222222222";
    private const string AttemptId = "33333333-3333-4333-8333-333333333333";
    private const string InstitutionId = "44444444-4444-4444-8444-444444444444";
    private const string ExamId = "55555555-5555-4555-8555-555555555555";
    private readonly string _root = Path.Combine(Path.GetTempPath(), "ExamGuard-Accepted-Lease-" + Guid.NewGuid().ToString("N"));
    private readonly string _mutex = "ExamGuardLeaseAcceptanceStoreTest-" + Guid.NewGuid().ToString("N");
    private static readonly DateTimeOffset Issued = new(2026, 12, 25, 20, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset Deadline = new(2026, 12, 25, 21, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset Accepted = new(2026, 12, 25, 20, 0, 1, TimeSpan.Zero);

    [Fact]
    public async Task PersistsAndReloadsAcceptanceWithoutStoringBearerLease()
    {
        var store = NewStore();
        var record = Record();
        var result = await store.AcceptAsync(record, CancellationToken.None);

        Assert.False(result.AlreadyAccepted);
        Assert.Equal(record, await NewStore().ReadAsync(CancellationToken.None));
        var json = File.ReadAllText(Path.Combine(_root, "active-session-lease.json"));
        Assert.DoesNotContain("bearer-secret", json);
        Assert.Contains(record.LeaseSha256, json);
    }

    [Fact]
    public async Task ExactReplayIsIdempotentAcrossStoreInstances()
    {
        var record = Record();
        await NewStore().AcceptAsync(record, CancellationToken.None);

        var replay = await NewStore().AcceptAsync(record, CancellationToken.None);

        Assert.True(replay.AlreadyAccepted);
        Assert.Equal(record, replay.Record);
    }

    [Fact]
    public async Task RejectsOlderLeaseReplay()
    {
        await NewStore().AcceptAsync(Record(), CancellationToken.None);
        var replay = Record(leaseHash: new string('b', 64), issued: Issued.AddSeconds(-1));

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            NewStore().AcceptAsync(replay, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsDeadlineExtensionEvenForNewerSignedLease()
    {
        await NewStore().AcceptAsync(Record(), CancellationToken.None);
        var extended = Record(leaseHash: new string('b', 64), issued: Issued.AddSeconds(1),
            deadline: Deadline.AddMinutes(1));

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            NewStore().AcceptAsync(extended, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsIdentityMutationWithinSameTransaction()
    {
        await NewStore().AcceptAsync(Record(), CancellationToken.None);
        var changed = Record(attempt: "99999999-9999-4999-8999-999999999999",
            leaseHash: new string('b', 64), issued: Issued.AddSeconds(1));

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            NewStore().AcceptAsync(changed, CancellationToken.None));
    }

    [Fact]
    public async Task AllowsNewVerifiedTransactionToReplacePreviousRecord()
    {
        await NewStore().AcceptAsync(Record(), CancellationToken.None);
        var next = Record(transaction: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");

        var result = await NewStore().AcceptAsync(next, CancellationToken.None);

        Assert.False(result.AlreadyAccepted);
        Assert.Equal(next.TransactionId, (await NewStore().ReadAsync(CancellationToken.None))!.TransactionId);
    }

    [Fact]
    public async Task RejectsCorruptOrOversizedAcceptanceRecord()
    {
        Directory.CreateDirectory(_root);
        File.WriteAllText(Path.Combine(_root, "active-session-lease.json"), new string('x', 17 * 1024));

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            NewStore().ReadAsync(CancellationToken.None));
    }

    private RecoverySessionLeaseAcceptanceStore NewStore() => new(_root, _mutex);

    private static RecoverySessionLeaseAcceptanceRecord Record(
        string? transaction = null,
        string? attempt = null,
        string? leaseHash = null,
        DateTimeOffset? issued = null,
        DateTimeOffset? deadline = null) =>
        new(
            1,
            transaction ?? TransactionId,
            DeviceId,
            SessionId,
            attempt ?? AttemptId,
            InstitutionId,
            ExamId,
            new string('a', 64),
            leaseHash ?? new string('c', 64),
            issued ?? Issued,
            deadline ?? Deadline,
            Accepted);

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }
}
